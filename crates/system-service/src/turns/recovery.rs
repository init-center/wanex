use super::{
    cancellation::cancel_pending_turn_controls_tx, repository::get_attempt_tx,
    validation::is_terminal_turn_state,
};
use crate::{
    event_store::append_event_tx, rows::row_to_session_turn, sessions::SESSION_TURN_SELECT,
    EventScope, FailJob, Result, SchedulerJobRecord, SessionAttemptRecord, SessionTurnRecord,
    SystemServiceError,
};
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

pub(crate) fn fail_session_turn_job_tx(
    tx: &rusqlite::Transaction<'_>,
    request: &FailJob,
    now: i64,
) -> Result<Option<SchedulerJobRecord>> {
    let turn = tx
        .query_row(
            &format!("{SESSION_TURN_SELECT} WHERE job_id = ?"),
            params![request.job_id],
            row_to_session_turn,
        )
        .optional()?
        .ok_or_else(|| {
            SystemServiceError::Invariant("session turn job has no durable turn".to_string())
        })?;

    if matches!(turn.state.as_str(), "running" | "cancel_requested") {
        let attempt_id = turn.current_attempt_id.as_deref().ok_or_else(|| {
            SystemServiceError::Invariant(
                "promoted session turn has no current attempt".to_string(),
            )
        })?;
        let attempt = get_attempt_tx(tx, attempt_id)?;
        if attempt.worker_id != request.worker_id || attempt.lease_token != request.lease_token {
            return Err(SystemServiceError::Invariant(
                "session turn worker failure does not own its active attempt".to_string(),
            ));
        }
        let job = crate::scheduler::get_job_tx(tx, &request.job_id)?;
        require_session_turn_recovery_tx(
            tx,
            &job,
            &turn,
            &attempt,
            SessionTurnRecoveryRequirement {
                reason: "worker_reported_failure_after_promotion",
                cause: Some(&request.error),
                retain_budget: false,
            },
            now,
        )?;
        return Ok(Some(crate::scheduler::get_job_tx(tx, &request.job_id)?));
    }

    let (turn_state, event_type, error) = match turn.state.as_str() {
        "queued" => {
            let attempt_exists: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM session_attempt WHERE turn_id = ?)",
                params![turn.id],
                |row| row.get(0),
            )?;
            if attempt_exists || turn.current_attempt_id.is_some() {
                return Err(SystemServiceError::Invariant(
                    "queued session turn unexpectedly has an attempt".to_string(),
                ));
            }
            (
                "failed",
                "session.turn.failed",
                serde_json::json!({
                    "type": "worker_failure_before_attempt",
                    "error": request.error
                }),
            )
        }
        state if is_terminal_turn_state(state) => {
            return Err(SystemServiceError::Invariant(
                "terminal session turn still owns a running scheduler job".to_string(),
            ));
        }
        state => {
            return Err(SystemServiceError::Invariant(format!(
                "session turn job cannot fail from state {state}"
            )));
        }
    };
    let error_json = serde_json::to_string(&error)?;

    let updated_turn = tx.execute(
        "UPDATE session_turn
         SET state = ?, error_json = ?, updated_at = ?, finished_at = ?
         WHERE id = ? AND state = ?",
        params![turn_state, error_json, now, now, turn.id, turn.state],
    )?;
    let updated_input = tx.execute(
        "UPDATE session_input SET status = 'failed', updated_at = ?
         WHERE id = ? AND status = ?",
        params![now, turn.primary_input_id, "admitted"],
    )?;
    if updated_turn != 1 || updated_input != 1 {
        return Err(SystemServiceError::Invariant(
            "session turn worker failure lost its durable state".to_string(),
        ));
    }
    tx.execute(
        "UPDATE session SET updated_at = ? WHERE id = ?",
        params![now, turn.session_id],
    )?;
    let job = crate::scheduler::settle_job_without_retry_tx(
        tx,
        crate::scheduler::SessionTurnJobSettlement {
            job_id: &request.job_id,
            worker_id: &request.worker_id,
            lease_token: &request.lease_token,
            state: "failed",
            result: None,
            error: Some(&error),
        },
        now,
    )?;
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        event_type,
        &EventScope {
            session_id: Some(turn.session_id.clone()),
            turn_id: Some(turn.id.clone()),
            attempt_id: turn.current_attempt_id.clone(),
            input_id: Some(turn.primary_input_id.clone()),
            ..EventScope::default()
        },
        &serde_json::json!({
            "turnId": turn.id,
            "jobId": request.job_id,
            "state": turn_state,
            "error": error
        }),
        now,
    )?;
    Ok(Some(job))
}

pub(crate) fn reconcile_expired_session_turn_job_tx(
    tx: &rusqlite::Transaction<'_>,
    job: &SchedulerJobRecord,
    now: i64,
) -> Result<()> {
    let turn = tx
        .query_row(
            &format!("{SESSION_TURN_SELECT} WHERE job_id = ?"),
            params![job.id],
            row_to_session_turn,
        )
        .optional()?
        .ok_or_else(|| {
            SystemServiceError::Invariant("session turn job has no durable turn".to_string())
        })?;
    let attempt_id = turn.current_attempt_id.as_deref().ok_or_else(|| {
        SystemServiceError::Invariant("promoted session turn has no current attempt".to_string())
    })?;
    let attempt = get_attempt_tx(tx, attempt_id)?;
    if attempt.state != "running"
        || attempt.job_id != job.id
        || job.lease_owner.as_deref() != Some(attempt.worker_id.as_str())
        || job.lease_token.as_deref() != Some(attempt.lease_token.as_str())
    {
        return Err(SystemServiceError::Invariant(
            "expired session turn lease does not match its active attempt".to_string(),
        ));
    }

    let classification = classify_recovery_tx(tx, &turn)?;
    match classification {
        RecoveryClassification::Safe { retry_tool_ids } => {
            requeue_session_turn_tx(tx, job, &turn, &attempt, &retry_tool_ids, now)
        }
        RecoveryClassification::Required { reason } => require_session_turn_recovery_tx(
            tx,
            job,
            &turn,
            &attempt,
            SessionTurnRecoveryRequirement {
                reason: &reason,
                cause: None,
                retain_budget: false,
            },
            now,
        ),
    }
}

enum RecoveryClassification {
    Safe { retry_tool_ids: Vec<String> },
    Required { reason: String },
}

fn classify_recovery_tx(
    tx: &rusqlite::Transaction<'_>,
    turn: &SessionTurnRecord,
) -> Result<RecoveryClassification> {
    if crate::agent_tasks::has_workspace_execution_tx(tx, &turn.job_id)? {
        return Ok(recovery_required("isolated_workspace_owner_lost"));
    }
    if turn.state == "cancel_requested" {
        return Ok(recovery_required("cancel_requested_owner_lost"));
    }
    if turn.state != "running" {
        return Err(SystemServiceError::Invariant(format!(
            "cannot classify recovery for turn state {}",
            turn.state
        )));
    }
    let (_, idempotent_tool_max_attempts) = recovery_bounds(&turn.execution_binding)?;

    let provider_problem: Option<String> = {
        let mut stmt = tx.prepare(
            "SELECT state, output_observed, invocation_number, assistant_message_id,
                    error_json, response_checkpoint_json, response_digest
             FROM provider_invocation WHERE turn_id = ?
             ORDER BY step ASC, invocation_number ASC, id ASC",
        )?;
        let rows = stmt.query_map(params![turn.id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, bool>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, Option<String>>(5)?,
                row.get::<_, Option<String>>(6)?,
            ))
        })?;
        let mut problem = None;
        for row in rows {
            let (
                state,
                output_observed,
                _invocation_number,
                assistant_message_id,
                error_json,
                checkpoint,
                digest,
            ) = row?;
            let retryable = error_json
                .as_deref()
                .map(serde_json::from_str::<serde_json::Value>)
                .transpose()?
                .as_ref()
                .and_then(|error| error.get("retryable"))
                .and_then(serde_json::Value::as_bool)
                == Some(true);
            let reason = match state.as_str() {
                "output_ready" => {
                    let checkpoint = checkpoint
                        .as_deref()
                        .map(serde_json::from_str::<serde_json::Value>)
                        .transpose()?;
                    if output_observed
                        && checkpoint.as_ref().is_some_and(|value| {
                            digest.as_deref() == Some(crate::util::digest_json(value).as_str())
                        })
                    {
                        None
                    } else {
                        Some("provider_ready_evidence_incomplete")
                    }
                }
                "dispatched" | "output_observed" | "ambiguous" => {
                    Some("provider_invocation_ambiguous")
                }
                "failed_before_output" if output_observed => {
                    Some("provider_failure_has_output_evidence")
                }
                "failed_before_output" if !retryable => Some("provider_failure_is_not_retryable"),
                "failed_before_output" | "interrupted" => None,
                "succeeded" if !output_observed || assistant_message_id.is_none() => {
                    Some("provider_success_evidence_incomplete")
                }
                "succeeded" => None,
                _ => Some("provider_invocation_state_unknown"),
            };
            if let Some(reason) = reason {
                problem = Some(reason.to_string());
                break;
            }
        }
        problem
    };
    if let Some(reason) = provider_problem {
        return Ok(recovery_required(&reason));
    }

    let mut retry_tool_ids = Vec::new();
    let mut stmt = tx.prepare(
        "SELECT id, state, attempt_count, descriptor_json,
                current_invocation_attempt_id
         FROM tool_execution WHERE turn_id = ? ORDER BY created_at ASC, id ASC",
    )?;
    let rows = stmt.query_map(params![turn.id], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, i64>(2)?,
            row.get::<_, String>(3)?,
            row.get::<_, Option<String>>(4)?,
        ))
    })?;
    for row in rows {
        let (execution_id, state, attempt_count, descriptor_json, attempt_id) = row?;
        match state.as_str() {
            "running" => {
                let descriptor: serde_json::Value = serde_json::from_str(&descriptor_json)?;
                let idempotent = descriptor
                    .get("idempotent")
                    .and_then(serde_json::Value::as_bool)
                    .unwrap_or(false);
                if !idempotent {
                    return Ok(recovery_required("non_idempotent_tool_owner_lost"));
                }
                if attempt_count >= idempotent_tool_max_attempts {
                    return Ok(recovery_required("idempotent_tool_attempt_bound_exhausted"));
                }
                if attempt_id.is_none() {
                    return Ok(recovery_required("running_tool_attempt_missing"));
                }
                retry_tool_ids.push(execution_id);
            }
            "recovery_required" => {
                return Ok(recovery_required("tool_recovery_already_required"));
            }
            "retry_ready" | "denied" | "approval_required" | "succeeded" | "failed"
            | "cancelled" => {}
            _ => return Ok(recovery_required("tool_execution_state_unknown")),
        }
    }
    Ok(RecoveryClassification::Safe { retry_tool_ids })
}

fn recovery_required(reason: &str) -> RecoveryClassification {
    RecoveryClassification::Required {
        reason: reason.to_string(),
    }
}

pub(crate) fn recovery_bounds(binding: &serde_json::Value) -> Result<(i64, i64)> {
    let recovery = binding
        .get("recovery")
        .and_then(serde_json::Value::as_object);
    let value = |key: &str| {
        recovery
            .and_then(|object| object.get(key))
            .and_then(serde_json::Value::as_i64)
            .filter(|value| *value > 0)
            .ok_or_else(|| {
                SystemServiceError::Invariant(format!(
                    "turn recovery binding is missing positive {key}"
                ))
            })
    };
    Ok((
        value("providerMaxAttempts")?,
        value("idempotentToolMaxAttempts")?,
    ))
}

fn requeue_session_turn_tx(
    tx: &rusqlite::Transaction<'_>,
    job: &SchedulerJobRecord,
    turn: &SessionTurnRecord,
    attempt: &SessionAttemptRecord,
    retry_tool_ids: &[String],
    now: i64,
) -> Result<()> {
    let evidence = serde_json::json!({
        "type": "safe_recovery_requeue",
        "jobId": job.id,
        "attemptId": attempt.id,
        "retryToolExecutionIds": retry_tool_ids
    });
    let evidence_json = serde_json::to_string(&evidence)?;
    for execution_id in retry_tool_ids {
        let invocation_attempt_id: String = tx.query_row(
            "SELECT current_invocation_attempt_id FROM tool_execution
             WHERE id = ? AND state = 'running'",
            params![execution_id],
            |row| row.get(0),
        )?;
        let updated_attempt = tx.execute(
            "UPDATE tool_execution_attempt
             SET state = 'interrupted', error_json = ?, updated_at = ?, finished_at = ?
             WHERE id = ? AND execution_id = ? AND state = 'running'",
            params![evidence_json, now, now, invocation_attempt_id, execution_id],
        )?;
        let updated_execution = tx.execute(
            "UPDATE tool_execution
             SET state = 'retry_ready', error_json = ?, updated_at = ?
             WHERE id = ? AND state = 'running'
               AND current_invocation_attempt_id = ?",
            params![evidence_json, now, execution_id, invocation_attempt_id],
        )?;
        if updated_attempt != 1 || updated_execution != 1 {
            return Err(SystemServiceError::Invariant(
                "safe tool recovery lost its running physical attempt".to_string(),
            ));
        }
    }
    let updated_attempt = tx.execute(
        "UPDATE session_attempt
         SET state = 'interrupted', error_json = ?, updated_at = ?, finished_at = ?
         WHERE id = ? AND state = 'running'",
        params![evidence_json, now, now, attempt.id],
    )?;
    let updated_turn = tx.execute(
        "UPDATE session_turn
         SET state = 'queued', current_attempt_id = NULL, error_json = NULL,
             updated_at = ?, finished_at = NULL
         WHERE id = ? AND current_attempt_id = ?
           AND state IN ('running', 'cancel_requested')",
        params![now, turn.id, attempt.id],
    )?;
    let updated_job = tx.execute(
        "UPDATE scheduler_job
         SET state = 'ready', lease_owner = NULL, lease_token = NULL,
             lease_expires_at = NULL, last_error_json = ?, updated_at = ?,
             finished_at = NULL
         WHERE id = ? AND state = 'running' AND lease_owner = ? AND lease_token = ?",
        params![
            evidence_json,
            now,
            job.id,
            attempt.worker_id,
            attempt.lease_token
        ],
    )?;
    if updated_attempt != 1 || updated_turn != 1 || updated_job != 1 {
        return Err(SystemServiceError::Invariant(
            "safe session turn recovery lost its active owner".to_string(),
        ));
    }
    tx.execute(
        "UPDATE session_turn_control SET status = 'cancelled', updated_at = ?
         WHERE turn_id = ? AND attempt_id = ? AND kind = 'interrupt'
           AND status = 'pending'",
        params![now, turn.id, attempt.id],
    )?;
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        "session.turn.requeued_after_recovery",
        &EventScope {
            session_id: Some(turn.session_id.clone()),
            turn_id: Some(turn.id.clone()),
            attempt_id: Some(attempt.id.clone()),
            input_id: Some(turn.primary_input_id.clone()),
            ..EventScope::default()
        },
        &evidence,
        now,
    )?;
    crate::scheduler::append_scheduler_event_tx(
        tx,
        "scheduler.job.requeued_after_recovery",
        &job.id,
        &evidence,
        now,
    )
}

pub(crate) struct SessionTurnRecoveryRequirement<'a> {
    pub(crate) reason: &'a str,
    pub(crate) cause: Option<&'a serde_json::Value>,
    pub(crate) retain_budget: bool,
}

pub(crate) fn require_session_turn_recovery_tx(
    tx: &rusqlite::Transaction<'_>,
    job: &SchedulerJobRecord,
    turn: &SessionTurnRecord,
    attempt: &SessionAttemptRecord,
    requirement: SessionTurnRecoveryRequirement<'_>,
    now: i64,
) -> Result<()> {
    let mut error = serde_json::json!({
        "type": "session_turn_recovery_required",
        "reason": requirement.reason,
        "jobId": job.id,
        "attemptId": attempt.id
    });
    if let Some(cause) = requirement.cause {
        error["cause"] = cause.clone();
    }
    let error_json = serde_json::to_string(&error)?;
    crate::provider_invocations::ambiguate_open_provider_invocations_tx(
        tx,
        &attempt.id,
        &error,
        now,
    )?;
    tx.execute(
        "UPDATE tool_execution_attempt
         SET state = 'recovery_required', error_json = ?, updated_at = ?, finished_at = ?
         WHERE session_attempt_id = ? AND state = 'running'",
        params![error_json, now, now, attempt.id],
    )?;
    tx.execute(
        "UPDATE tool_execution
         SET state = 'recovery_required', error_json = ?, updated_at = ?, finished_at = ?
         WHERE turn_id = ? AND state = 'running'",
        params![error_json, now, now, turn.id],
    )?;
    let updated_attempt = tx.execute(
        "UPDATE session_attempt
         SET state = 'recovery_required', error_json = ?, updated_at = ?, finished_at = ?
         WHERE id = ? AND state = 'running'",
        params![error_json, now, now, attempt.id],
    )?;
    let updated_turn = tx.execute(
        "UPDATE session_turn
         SET state = 'recovery_required', error_json = ?, updated_at = ?, finished_at = ?
         WHERE id = ? AND current_attempt_id = ?
           AND state IN ('running', 'cancel_requested')",
        params![error_json, now, now, turn.id, attempt.id],
    )?;
    let updated_input = tx.execute(
        "UPDATE session_input SET status = 'failed', updated_at = ?
         WHERE id = ? AND status = 'promoted'",
        params![now, turn.primary_input_id],
    )?;
    let updated_job = tx.execute(
        "UPDATE scheduler_job
         SET state = 'failed', lease_owner = NULL, lease_token = NULL,
             lease_expires_at = NULL, last_error_json = ?, updated_at = ?, finished_at = ?
         WHERE id = ? AND state = 'running' AND lease_owner = ? AND lease_token = ?",
        params![
            error_json,
            now,
            now,
            job.id,
            attempt.worker_id,
            attempt.lease_token
        ],
    )?;
    if updated_attempt != 1 || updated_turn != 1 || updated_input != 1 || updated_job != 1 {
        return Err(SystemServiceError::Invariant(
            "session turn recovery-required transition lost its active owner".to_string(),
        ));
    }
    cancel_pending_turn_controls_tx(tx, &turn.id, None, "failed", now)?;
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        "session.turn.recovery_required",
        &EventScope {
            session_id: Some(turn.session_id.clone()),
            turn_id: Some(turn.id.clone()),
            attempt_id: Some(attempt.id.clone()),
            input_id: Some(turn.primary_input_id.clone()),
            ..EventScope::default()
        },
        &error,
        now,
    )?;
    crate::scheduler::append_scheduler_event_tx(tx, "scheduler.job.failed", &job.id, &error, now)?;
    if !requirement.retain_budget {
        if let Some(grant_id) = &job.budget_grant_id {
            crate::scheduler::commit_job_budget_tx(tx, grant_id, now)?;
        }
        let updated_turn = crate::sessions::get_turn_tx(tx, &turn.id)?;
        settle_interrupted_team_provider_tx(tx, &updated_turn, now)?;
    }
    let terminal_job = crate::scheduler::get_job_tx(tx, &job.id)?;
    crate::team::settle_team_delegation_child_tx(tx, &terminal_job, now)?;
    crate::agent_tasks::settle_child_tx(tx, &terminal_job, now)?;
    Ok(())
}

// There is no resumable response checkpoint. This closes the old member turn
// without issuing a new request or discarding its recorded execution evidence.
pub(super) fn settle_interrupted_team_provider_tx(
    tx: &rusqlite::Transaction<'_>,
    turn: &SessionTurnRecord,
    now: i64,
) -> Result<()> {
    let provider_interrupted = turn.error.as_ref().is_some_and(|error| {
        error["name"] == "ProviderStreamError"
            || error["reason"] == "provider_invocation_ambiguous"
            || (error["reason"] == "worker_reported_failure_after_promotion"
                && error["cause"]["name"] == "ProviderStreamError")
    });
    if provider_interrupted
        && crate::team::has_unsettled_delivery_for_turn_tx(tx, turn)?
        && !crate::agent_tasks::has_workspace_execution_tx(tx, &turn.job_id)?
        && super::cancellation::can_abandon_provider_response_tx(tx, turn)?
    {
        super::cancellation::settle_abandoned_provider_response_tx(
            tx,
            turn,
            "Group member response interrupted",
            now,
        )?;
    }
    Ok(())
}

impl crate::SystemService {
    pub(crate) fn reconcile_interrupted_team_responses_on_open(&self) -> Result<()> {
        let mut conn = self.connect()?;
        let candidates = {
            let mut stmt = conn.prepare(
                "SELECT t.id FROM team_delivery d JOIN session_turn t ON t.id = d.child_turn_id
                 WHERE d.state = 'dispatched' AND d.outcome_job_id IS NULL
                   AND t.state = 'recovery_required'",
            )?;
            let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
            rows.collect::<std::result::Result<Vec<_>, _>>()?
        };
        if candidates.is_empty() {
            return Ok(());
        }
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        for id in candidates {
            let turn = crate::sessions::get_turn_tx(&tx, &id)?;
            settle_interrupted_team_provider_tx(&tx, &turn, crate::util::now_ms())?;
        }
        tx.commit()?;
        Ok(())
    }
}
