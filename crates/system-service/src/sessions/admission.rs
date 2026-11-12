use super::{
    binding::{execution_binding_digest, execution_binding_semantically_equal},
    repository::{
        find_input_by_idempotency_tx, get_input_by_idempotency_tx, get_input_tx,
        get_turn_by_input_tx, get_turn_tx, require_active_session_tx, touch_session_activity_tx,
    },
};
use crate::{
    event_store::append_event_tx, AdmissionReceipt, AdmitSessionInput, EnqueueJob, EventScope,
    Result, RetryPolicy, SchedulerJobKind, SchedulerJobRecord, SessionInputRecord,
    SessionTurnRecord, SubmitSessionTurn, SubmitSessionTurnReceipt, SystemService,
    SystemServiceError,
};
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

pub(crate) fn submit_session_turn_tx(
    tx: &rusqlite::Transaction<'_>,
    request: &SubmitSessionTurn,
    now: i64,
) -> Result<SubmitSessionTurnReceipt> {
    validate_submit_session_turn(request)?;
    let input_id = request
        .id
        .clone()
        .unwrap_or_else(|| format!("inp_{}", Uuid::now_v7()));
    let turn_id = request
        .turn_id
        .clone()
        .unwrap_or_else(|| format!("turn_{}", Uuid::now_v7()));
    let job_id = request
        .job_id
        .clone()
        .unwrap_or_else(|| format!("job_{}", Uuid::now_v7()));
    let input_type = request.input_type.as_deref().unwrap_or("user");
    let intent = request.intent.as_deref().unwrap_or("normal");
    let origin_json = request
        .origin
        .as_ref()
        .map(serde_json::to_string)
        .transpose()?;

    let existing_input =
        find_input_by_idempotency_tx(tx, &request.session_id, &request.idempotency_key)?;
    if let Some(existing) = existing_input.as_ref() {
        ensure_matching_submit_input(tx, existing, request, input_type, intent)?;
        if request.id.as_deref().is_some_and(|id| id != existing.id) {
            return Err(SystemServiceError::Invariant(
                "conflicting repeated session turn submission".to_string(),
            ));
        }
        if let Some(turn) = get_turn_by_input_tx(tx, &existing.id)? {
            let job = crate::scheduler::get_job_tx(tx, &turn.job_id)?;
            ensure_matching_submit_turn(existing, &turn, &job, request)?;
            super::history::verify_repeated_revision_tx(tx, request, &turn.id)?;
            return Ok(SubmitSessionTurnReceipt {
                admission: admission_receipt(existing),
                turn,
                job,
            });
        }
        if existing.status != "admitted" {
            return Err(SystemServiceError::Invariant(
                "session input without a turn must remain admitted".to_string(),
            ));
        }
    }

    require_active_session_tx(tx, &request.session_id)?;
    let history_revision = super::history::validate_revision_tx(tx, request)?;
    // Normal appends may pin a terminal head without replacing or replaying history.
    if intent == "normal" {
        if let Some(expected) = &request.expected_turn_id {
            let source = get_turn_tx(tx, expected)?;
            let successor: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM session_turn WHERE session_id=? AND rowid>(SELECT rowid FROM session_turn WHERE id=?))",
                params![request.session_id, expected], |row| row.get(0),
            )?;
            if source.session_id != request.session_id
                || successor
                || request.history_revision.is_some()
                || request.regenerates_turn_id.is_some()
                || !matches!(
                    source.state.as_str(),
                    "failed" | "succeeded" | "cancelled" | "interrupted"
                )
            {
                return Err(SystemServiceError::Conflict(
                    "append target is no longer the latest terminal turn".into(),
                ));
            }
        }
    }

    if let Some(source_id) = &request.regenerates_turn_id {
        let source = get_turn_tx(tx, source_id)?;
        let successor: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM session_turn WHERE session_id=? AND created_at>?)",
            params![request.session_id, source.created_at],
            |row| row.get(0),
        )?;
        if source.session_id != request.session_id
            || successor
            || !matches!(
                source.state.as_str(),
                "succeeded" | "failed" | "cancelled" | "interrupted"
            )
        {
            return Err(SystemServiceError::Conflict(
                "regeneration target is no longer the latest terminal turn".into(),
            ));
        }
        if super::regeneration::has_blocking_effects_tx(tx, &source)? {
            return Err(SystemServiceError::Conflict(
                "regeneration cannot replay a turn with possible side effects".into(),
            ));
        }
    }
    crate::session_admission::require_admission_conditions_tx(tx, &request.execution_binding)?;
    let recovery_blocked: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM session_turn WHERE session_id=? AND state='recovery_required')",
        params![request.session_id], |row|row.get(0),
    )?;
    if recovery_blocked {
        return Err(SystemServiceError::Conflict(
            "resolve session recovery before admitting another turn".into(),
        ));
    }
    require_follow_up_head_tx(tx, request, intent)?;
    if intent == "follow_up" && existing_input.is_none() {
        let count: i64 = tx.query_row(
            "SELECT count(*) FROM session_turn t JOIN session_input i ON i.id=t.primary_input_id
             WHERE t.session_id=? AND t.state='queued' AND i.intent='follow_up'",
            params![request.session_id],
            |row| row.get(0),
        )?;
        if count >= 32 {
            return Err(SystemServiceError::Conflict(
                "conversation queue is full".into(),
            ));
        }
    }

    // Stable FIFO must not depend on random caller IDs or equal millisecond clocks.
    let previous: Option<i64> = tx.query_row(
        "SELECT MAX(created_at) FROM session_turn WHERE session_id=?",
        params![request.session_id],
        |row| row.get(0),
    )?;
    let now = previous.map_or(now, |previous| now.max(previous.saturating_add(1)));
    let input = if let Some(existing) = existing_input {
        existing
    } else {
        tx.execute(
            "INSERT INTO session_input (
                id, session_id, principal_id, idempotency_key, input_type,
                content_json, admitted_content_digest, origin_json, intent, run_control_policy,
                expected_turn_id, status, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'admitted', ?, ?)",
            params![
                input_id,
                request.session_id,
                request.principal_id,
                request.idempotency_key,
                input_type,
                serde_json::to_string(&request.content)?,
                crate::util::digest_json(&request.content),
                origin_json,
                intent,
                request.run_control_policy.as_deref(),
                request.expected_turn_id.as_deref(),
                now,
                now
            ],
        )?;
        let input = get_input_tx(tx, &input_id)?;
        append_input_admitted_event_tx(tx, &input, now)?;
        input
    };

    let input_id = input.id.clone();

    let job_idempotency_key = request
        .job_idempotency_key
        .clone()
        .unwrap_or_else(|| format!("session.turn:{}:{}", request.session_id, input_id));
    let queue = request
        .queue
        .as_deref()
        .unwrap_or(crate::scheduler::DEFAULT_SCHEDULER_QUEUE);
    let payload = serde_json::json!({
        "sessionId": request.session_id,
        "turnId": turn_id,
        "inputId": input_id
    });
    let job = crate::scheduler::enqueue_job_tx(
        tx,
        &EnqueueJob {
            id: Some(job_id.clone()),
            kind: SchedulerJobKind::SessionTurn,
            queue: Some(queue.to_string()),
            principal_id: request.principal_id.clone(),
            payload,
            scheduled_at: request.scheduled_at,
            not_before: request.not_before,
            priority: request.priority,
            concurrency_key: Some(format!("session:{}", request.session_id)),
            max_attempts: Some(1),
            retry_policy: Some(RetryPolicy::default()),
            idempotency_key: Some(job_idempotency_key),
            budget_grant_id: request.budget_grant_id.clone(),
        },
        now,
    )?;
    if job.id != job_id || job.kind != "session.turn" {
        return Err(SystemServiceError::Invariant(
            "session turn job idempotency key resolved to a different job".to_string(),
        ));
    }

    let binding_digest = execution_binding_digest(&request.execution_binding)?;
    tx.execute(
        "INSERT INTO session_turn (
            id, session_id, primary_input_id, job_id, state,
            execution_binding_json, execution_binding_digest, max_steps,
            current_attempt_id, regenerates_turn_id,
            cancel_requested_at, cancel_reason, result_json, error_json,
            created_at, updated_at, finished_at
         ) VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, NULL, ?, NULL, NULL,
                   NULL, NULL, ?, ?, NULL)",
        params![
            turn_id,
            request.session_id,
            input_id,
            job.id,
            serde_json::to_string(&request.execution_binding)?,
            binding_digest,
            request.max_steps.unwrap_or(32),
            request.regenerates_turn_id,
            now,
            now
        ],
    )?;
    touch_session_activity_tx(tx, &request.session_id, now)?;
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        "session.turn.submitted",
        &EventScope {
            session_id: Some(request.session_id.clone()),
            turn_id: Some(turn_id.clone()),
            input_id: Some(input_id.clone()),
            ..EventScope::default()
        },
        &serde_json::json!({
            "turnId": turn_id,
            "inputId": input_id,
            "jobId": job.id,
            "executionBindingDigest": binding_digest,
            "state": "queued"
        }),
        now,
    )?;
    if let Some(revision) = history_revision {
        super::history::apply_revision_tx(tx, request, &turn_id, revision, now)?;
    }
    let turn = get_turn_tx(tx, &turn_id)?;
    Ok(SubmitSessionTurnReceipt {
        admission: admission_receipt(&input),
        turn,
        job,
    })
}

fn append_input_admitted_event_tx(
    tx: &rusqlite::Transaction<'_>,
    input: &SessionInputRecord,
    now: i64,
) -> Result<()> {
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        "session.input.admitted",
        &EventScope {
            session_id: Some(input.session_id.clone()),
            input_id: Some(input.id.clone()),
            ..EventScope::default()
        },
        &serde_json::json!({
            "inputId": input.id,
            "principalId": input.principal_id,
            "inputType": input.input_type,
            "intent": input.intent,
            "status": input.status
        }),
        now,
    )
}

fn admission_receipt(input: &SessionInputRecord) -> AdmissionReceipt {
    AdmissionReceipt {
        input_id: input.id.clone(),
        session_id: input.session_id.clone(),
        durability: "local-durable".to_string(),
        status: "admitted".to_string(),
    }
}

fn ensure_matching_input(
    tx: &rusqlite::Transaction<'_>,
    existing: &SessionInputRecord,
    request: &AdmitSessionInput,
    input_type: &str,
    intent: &str,
) -> Result<()> {
    if existing.principal_id != request.principal_id
        || existing.input_type != input_type
        || !matches_admitted_content_tx(tx, &existing.id, &request.content)?
        || existing.origin != request.origin
        || existing.intent != intent
    {
        return Err(SystemServiceError::Invariant(
            "conflicting repeated session input admission".to_string(),
        ));
    }
    Ok(())
}

fn matches_admitted_content_tx(
    tx: &rusqlite::Transaction<'_>,
    input_id: &str,
    content: &serde_json::Value,
) -> Result<bool> {
    let digest: String = tx.query_row(
        "SELECT admitted_content_digest FROM session_input WHERE id=?",
        params![input_id],
        |row| row.get(0),
    )?;
    Ok(digest == crate::util::digest_json(content))
}

fn ensure_matching_submit_input(
    tx: &rusqlite::Transaction<'_>,
    existing: &SessionInputRecord,
    request: &SubmitSessionTurn,
    input_type: &str,
    intent: &str,
) -> Result<()> {
    if existing.principal_id != request.principal_id
        || existing.input_type != input_type
        || !matches_admitted_content_tx(tx, &existing.id, &request.content)?
        || existing.origin != request.origin
        || existing.intent != intent
        || existing.run_control_policy != request.run_control_policy
        || existing.expected_turn_id != request.expected_turn_id
    {
        return Err(SystemServiceError::Invariant(
            "conflicting repeated session turn submission".to_string(),
        ));
    }
    Ok(())
}

fn ensure_matching_submit_turn(
    existing: &SessionInputRecord,
    turn: &SessionTurnRecord,
    job: &SchedulerJobRecord,
    request: &SubmitSessionTurn,
) -> Result<()> {
    if request.id.as_deref().is_some_and(|id| id != existing.id)
        || request.turn_id.as_deref().is_some_and(|id| id != turn.id)
        || request
            .job_id
            .as_deref()
            .is_some_and(|id| id != turn.job_id)
        || turn.session_id != request.session_id
        || turn.primary_input_id != existing.id
        || turn.max_steps != request.max_steps.unwrap_or(32)
        || turn.regenerates_turn_id != request.regenerates_turn_id
        || !execution_binding_semantically_equal(
            &turn.execution_binding,
            &request.execution_binding,
        )
    {
        return Err(SystemServiceError::Invariant(
            "conflicting repeated session turn submission".to_string(),
        ));
    }

    let expected_job_idempotency_key = request
        .job_idempotency_key
        .clone()
        .unwrap_or_else(|| format!("session.turn:{}:{}", request.session_id, existing.id));
    let expected_payload = serde_json::json!({
        "sessionId": request.session_id,
        "turnId": turn.id,
        "inputId": existing.id
    });
    let expected_concurrency_key = format!("session:{}", request.session_id);
    if job.kind != "session.turn"
        || job.id != turn.job_id
        || job.principal_id != request.principal_id
        || job.queue
            != request
                .queue
                .as_deref()
                .unwrap_or(crate::scheduler::DEFAULT_SCHEDULER_QUEUE)
        || job.payload != expected_payload
        || job.idempotency_key.as_deref() != Some(expected_job_idempotency_key.as_str())
        || job.not_before != request.not_before
        || job.priority != request.priority.unwrap_or(0)
        || job.concurrency_key.as_deref() != Some(expected_concurrency_key.as_str())
        || job.max_attempts != 1
        || job.retry_policy != RetryPolicy::default()
        || job.budget_grant_id != request.budget_grant_id
        || request
            .scheduled_at
            .is_some_and(|scheduled_at| job.scheduled_at != scheduled_at)
    {
        return Err(SystemServiceError::Invariant(
            "conflicting repeated session turn scheduler job".to_string(),
        ));
    }
    Ok(())
}

fn validate_submit_session_turn(request: &SubmitSessionTurn) -> Result<()> {
    validate_session_identity(
        &request.session_id,
        &request.principal_id,
        &request.idempotency_key,
    )?;
    if request.max_steps.unwrap_or(32) <= 0 {
        return Err(SystemServiceError::InvalidJobRequest(
            "max_steps must be positive".to_string(),
        ));
    }
    validate_turn_admission_policy(request)?;
    execution_binding_digest(&request.execution_binding)?;
    Ok(())
}

fn validate_turn_admission_policy(request: &SubmitSessionTurn) -> Result<()> {
    let intent = request.intent.as_deref().unwrap_or("normal");
    match (
        intent,
        request.run_control_policy.as_deref(),
        request.expected_turn_id.as_deref(),
    ) {
        ("normal", None, None) => Ok(()),
        ("normal", None, Some(expected)) if !expected.is_empty() => Ok(()),
        ("follow_up", Some("queue_after_current"), Some(expected_turn_id))
            if !expected_turn_id.is_empty() =>
        {
            Ok(())
        }
        ("follow_up", _, _) => Err(SystemServiceError::InvalidJobRequest(
            "follow_up requires queue_after_current and a non-empty expected_turn_id".to_string(),
        )),
        _ => Err(SystemServiceError::InvalidJobRequest(
            "session turn admission supports only normal or follow_up intent with matching policy"
                .to_string(),
        )),
    }
}

fn require_follow_up_head_tx(
    tx: &rusqlite::Transaction<'_>,
    request: &SubmitSessionTurn,
    intent: &str,
) -> Result<()> {
    if intent != "follow_up" {
        return Ok(());
    }
    let expected_turn_id = request.expected_turn_id.as_deref().ok_or_else(|| {
        SystemServiceError::Invariant("validated follow_up is missing expected_turn_id".to_string())
    })?;
    let head: Option<String> = tx
        .query_row(
            "SELECT id
             FROM session_turn
             WHERE session_id = ?
               AND state IN ('queued', 'running', 'cancel_requested')
             ORDER BY CASE
                        WHEN state IN ('running', 'cancel_requested') THEN 0
                        ELSE 1
                      END,
                      created_at ASC,
                      id ASC
             LIMIT 1",
            params![request.session_id],
            |row| row.get(0),
        )
        .optional()?;
    if head.as_deref() != Some(expected_turn_id) {
        return Err(SystemServiceError::Conflict(format!(
            "follow_up expected turn is not the current session head: {} expected {}",
            request.session_id, expected_turn_id
        )));
    }
    Ok(())
}

fn validate_admit_session_input(request: &AdmitSessionInput) -> Result<()> {
    validate_session_identity(
        &request.session_id,
        &request.principal_id,
        &request.idempotency_key,
    )
}

fn validate_session_identity(
    session_id: &str,
    principal_id: &str,
    idempotency_key: &str,
) -> Result<()> {
    if session_id.is_empty() || principal_id.is_empty() || idempotency_key.is_empty() {
        return Err(SystemServiceError::InvalidJobRequest(
            "session_id, principal_id, and idempotency_key must not be empty".to_string(),
        ));
    }
    Ok(())
}

impl SystemService {
    pub fn admit_session_input(&self, request: &AdmitSessionInput) -> Result<AdmissionReceipt> {
        validate_admit_session_input(request)?;
        let now = crate::util::now_ms();
        let input_id = request
            .id
            .clone()
            .unwrap_or_else(|| format!("inp_{}", Uuid::now_v7()));
        let input_type = request.input_type.as_deref().unwrap_or("user");
        let intent = request.intent.as_deref().unwrap_or("normal");
        let origin_json = request
            .origin
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        if let Some(existing) =
            find_input_by_idempotency_tx(&tx, &request.session_id, &request.idempotency_key)?
        {
            ensure_matching_input(&tx, &existing, request, input_type, intent)?;
            tx.commit()?;
            return Ok(admission_receipt(&existing));
        }
        require_active_session_tx(&tx, &request.session_id)?;
        tx.execute(
            "INSERT INTO session_input (
                id, session_id, principal_id, idempotency_key, input_type,
                content_json, admitted_content_digest, origin_json, intent, run_control_policy,
                expected_turn_id, status, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'admitted', ?, ?)",
            params![
                input_id,
                request.session_id,
                request.principal_id,
                request.idempotency_key,
                input_type,
                serde_json::to_string(&request.content)?,
                crate::util::digest_json(&request.content),
                origin_json,
                intent,
                now,
                now
            ],
        )?;
        let existing =
            get_input_by_idempotency_tx(&tx, &request.session_id, &request.idempotency_key)?;
        ensure_matching_input(&tx, &existing, request, input_type, intent)?;
        append_input_admitted_event_tx(&tx, &existing, now)?;
        touch_session_activity_tx(&tx, &request.session_id, now)?;
        tx.commit()?;
        Ok(admission_receipt(&existing))
    }

    pub fn submit_session_turn(
        &self,
        request: &SubmitSessionTurn,
    ) -> Result<SubmitSessionTurnReceipt> {
        validate_submit_session_turn(request)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        let receipt = submit_session_turn_tx(&tx, request, now)?;
        tx.commit()?;
        Ok(receipt)
    }
}
