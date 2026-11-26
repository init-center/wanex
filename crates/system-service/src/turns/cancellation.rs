use super::validation::{ensure_exact_turn_identity, is_terminal_turn_state};
use crate::{
    event_store::append_event_tx,
    sessions::{get_optional_turn_tx, get_turn_tx},
    EventScope, RequestSessionTurnCancel, RequestSessionTurnCancelReceipt, Result,
    SessionTurnRecord, SystemService, SystemServiceError,
};
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

pub(crate) fn request_session_turn_cancel_tx(
    tx: &rusqlite::Transaction<'_>,
    request: &RequestSessionTurnCancel,
    now: i64,
) -> Result<RequestSessionTurnCancelReceipt> {
    let Some(turn) = get_optional_turn_tx(tx, &request.turn_id)? else {
        return Ok(RequestSessionTurnCancelReceipt {
            status: "missing".to_string(),
            turn: None,
            job: None,
            cascade_job_ids: Vec::new(),
        });
    };
    ensure_exact_turn_identity(
        &turn,
        &request.session_id,
        &request.input_id,
        &request.job_id,
    )?;
    if turn.state == "recovery_required"
        && turn
            .error
            .as_ref()
            .is_some_and(|error| error["name"] == "ProviderStreamError")
    {
        abandon_provider_response_tx(tx, &turn, &request.reason, now)?;
        return Ok(RequestSessionTurnCancelReceipt {
            status: "cancelled".to_string(),
            job: Some(crate::scheduler::get_job_tx(tx, &request.job_id)?),
            turn: Some(get_turn_tx(tx, &request.turn_id)?),
            cascade_job_ids: Vec::new(),
        });
    }
    if is_terminal_turn_state(&turn.state) {
        return Ok(RequestSessionTurnCancelReceipt {
            status: "already_terminal".to_string(),
            job: Some(crate::scheduler::get_job_tx(tx, &request.job_id)?),
            turn: Some(turn),
            cascade_job_ids: Vec::new(),
        });
    }

    if turn.state == "waiting" {
        let approval_execution_id = pending_tool_approval_identity_tx(tx, &turn.id)?;
        let linked_media = linked_media_identity_tx(tx, &turn.id)?;
        let linked_team = crate::team::find_waiting_team_delegation_operation_tx(tx, &turn.id)?;
        let linked_tasks = crate::agent_tasks::waiting_graph_tx(tx, &turn.id)?;
        let linked_question = crate::tools::user_input::waiting_tx(tx, &turn.id)?;
        let owner_count = usize::from(approval_execution_id.is_some())
            + usize::from(linked_media.is_some())
            + usize::from(linked_team.is_some())
            + usize::from(linked_tasks.is_some());
        let owner_count = owner_count + usize::from(linked_question.is_some());
        if owner_count != 1 {
            return Err(SystemServiceError::Invariant(format!(
                "waiting session turn must have exactly one durable suspension owner, found {owner_count}"
            )));
        }
        let updated_turn = tx.execute(
            "UPDATE session_turn
             SET state = 'cancel_requested', cancel_requested_at = COALESCE(cancel_requested_at, ?),
                 cancel_reason = COALESCE(cancel_reason, ?), updated_at = ?
             WHERE id = ? AND state = 'waiting' AND current_attempt_id IS NULL",
            params![now, request.reason, now, request.turn_id],
        )?;
        if updated_turn != 1 {
            return Err(SystemServiceError::Invariant(
                "waiting session turn lost its cancellation claim".to_string(),
            ));
        }
        let cancel_requested_turn = get_turn_tx(tx, &request.turn_id)?;
        let cascade_job_ids = if let Some(execution_id) = approval_execution_id {
            request_pending_tool_approval_cancel_tx(
                tx,
                &turn,
                &execution_id,
                &request.reason,
                now,
            )?;
            Vec::new()
        } else if let Some(execution_id) = linked_question {
            crate::tools::user_input::cancel_tx(tx, &execution_id, now)?;
            Vec::new()
        } else if linked_media.is_some() {
            let (_operation_id, job_id) =
                request_linked_media_cancel_tx(tx, &turn, &request.reason, now)?;
            vec![job_id]
        } else if linked_tasks.is_some() {
            crate::agent_tasks::cancel_tx(tx, &cancel_requested_turn, &request.reason, now)?
        } else {
            crate::team::request_team_delegation_cancel_tx(
                tx,
                &cancel_requested_turn,
                &request.reason,
                now,
            )?
            .ok_or_else(|| {
                SystemServiceError::Invariant(
                    "waiting session turn lost its Team delegation owner".to_string(),
                )
            })?
        };
        append_cancel_event_tx(tx, request, "cancel_requested", now)?;
        return Ok(RequestSessionTurnCancelReceipt {
            status: "cancel_requested".to_string(),
            turn: Some(get_turn_tx(tx, &request.turn_id)?),
            job: Some(crate::scheduler::get_job_tx(tx, &request.job_id)?),
            cascade_job_ids,
        });
    }

    if turn.state == "queued" {
        let active_attempt_exists: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM session_attempt WHERE turn_id = ? AND state = 'running')",
            params![request.turn_id],
            |row| row.get(0),
        )?;
        if turn.current_attempt_id.is_some() || active_attempt_exists {
            return Err(SystemServiceError::Invariant(
                "queued turn unexpectedly has an active physical attempt".to_string(),
            ));
        }
        tx.execute(
            "UPDATE session_turn
             SET state = 'cancelled', cancel_requested_at = ?, cancel_reason = ?,
                 updated_at = ?, finished_at = ?
             WHERE id = ? AND state = 'queued'",
            params![now, request.reason, now, now, request.turn_id],
        )?;
        tx.execute(
            "UPDATE session_input SET status = 'cancelled', updated_at = ?
             WHERE id = ? AND status = 'admitted'",
            params![now, request.input_id],
        )?;
        let job =
            crate::scheduler::cancel_unstarted_job_tx(tx, &request.job_id, &request.reason, now)?;
        cancel_pending_turn_controls_tx(tx, &request.turn_id, None, "cancelled", now)?;
        append_cancel_event_tx(tx, request, "cancelled", now)?;
        return Ok(RequestSessionTurnCancelReceipt {
            status: "cancelled".to_string(),
            turn: Some(get_turn_tx(tx, &request.turn_id)?),
            job: Some(job),
            cascade_job_ids: Vec::new(),
        });
    }
    if turn.state == "cancel_requested" {
        let linked = linked_media_identity_tx(tx, &turn.id)?;
        let linked_team = crate::team::find_waiting_team_delegation_operation_tx(tx, &turn.id)?;
        let linked_tasks = crate::agent_tasks::waiting_graph_tx(tx, &turn.id)?;
        if usize::from(linked.is_some())
            + usize::from(linked_team.is_some())
            + usize::from(linked_tasks.is_some())
            > 1
        {
            return Err(SystemServiceError::Invariant(
                "cancel-requested Turn has multiple deferred owners".to_string(),
            ));
        }
        let cascade_job_ids = if linked.is_some() {
            let (_operation_id, job_id) =
                request_linked_media_cancel_tx(tx, &turn, &request.reason, now)?;
            vec![job_id]
        } else if linked_team.is_some() {
            crate::team::request_team_delegation_cancel_tx(tx, &turn, &request.reason, now)?
                .unwrap_or_default()
        } else if linked_tasks.is_some() {
            crate::agent_tasks::cancel_tx(tx, &turn, &request.reason, now)?
        } else {
            Vec::new()
        };
        return Ok(RequestSessionTurnCancelReceipt {
            status: "cancel_requested".to_string(),
            job: Some(crate::scheduler::get_job_tx(tx, &request.job_id)?),
            turn: Some(turn),
            cascade_job_ids,
        });
    }

    if turn.state != "running" {
        return Err(SystemServiceError::Invariant(format!(
            "turn cannot accept cancellation in state {}",
            turn.state
        )));
    }
    tx.execute(
        "UPDATE session_turn
         SET state = 'cancel_requested', cancel_requested_at = COALESCE(cancel_requested_at, ?),
             cancel_reason = COALESCE(cancel_reason, ?), updated_at = ?
         WHERE id = ? AND state = 'running'",
        params![now, request.reason, now, request.turn_id],
    )?;
    append_cancel_event_tx(tx, request, "cancel_requested", now)?;
    Ok(RequestSessionTurnCancelReceipt {
        status: "cancel_requested".to_string(),
        turn: Some(get_turn_tx(tx, &request.turn_id)?),
        job: Some(crate::scheduler::get_job_tx(tx, &request.job_id)?),
        cascade_job_ids: Vec::new(),
    })
}

fn pending_tool_approval_identity_tx(
    tx: &rusqlite::Transaction<'_>,
    turn_id: &str,
) -> Result<Option<String>> {
    let mut stmt = tx.prepare(
        "SELECT id FROM tool_execution
         WHERE turn_id = ? AND state = 'approval_required'
         ORDER BY created_at ASC, id ASC LIMIT 2",
    )?;
    let rows = stmt.query_map(params![turn_id], |row| row.get::<_, String>(0))?;
    let executions = rows.collect::<rusqlite::Result<Vec<_>>>()?;
    if executions.len() > 1 {
        return Err(SystemServiceError::Invariant(
            "waiting session turn has multiple pending Tool approvals".to_string(),
        ));
    }
    Ok(executions.into_iter().next())
}

fn request_pending_tool_approval_cancel_tx(
    tx: &rusqlite::Transaction<'_>,
    turn: &SessionTurnRecord,
    execution_id: &str,
    reason: &str,
    now: i64,
) -> Result<()> {
    let error = serde_json::json!({
        "reason": "turn_cancelled_while_awaiting_approval",
        "message": reason
    });
    let updated_tool = tx.execute(
        "UPDATE tool_execution
         SET state = 'cancelled', approval_revision = approval_revision + 1,
             error_json = ?, updated_at = ?, finished_at = ?
         WHERE id = ? AND turn_id = ? AND state = 'approval_required'
           AND current_invocation_attempt_id IS NULL",
        params![
            serde_json::to_string(&error)?,
            now,
            now,
            execution_id,
            turn.id
        ],
    )?;
    let updated_job = tx.execute(
        "UPDATE scheduler_job
         SET state = 'ready', not_before = NULL, lease_owner = NULL,
             lease_token = NULL, lease_expires_at = NULL, updated_at = ?,
             finished_at = NULL
         WHERE id = ? AND kind = 'session.turn' AND state = 'waiting'
           AND lease_owner IS NULL AND lease_token IS NULL",
        params![now, turn.job_id],
    )?;
    if updated_tool != 1 || updated_job != 1 {
        return Err(SystemServiceError::Invariant(
            "Tool approval cancellation lost its waiting execution or Job".to_string(),
        ));
    }
    let scope = EventScope {
        session_id: Some(turn.session_id.clone()),
        turn_id: Some(turn.id.clone()),
        input_id: Some(turn.primary_input_id.clone()),
        ..EventScope::default()
    };
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        "tool.execution.cancelled",
        &scope,
        &serde_json::json!({
            "executionId": execution_id,
            "jobId": turn.job_id,
            "reason": "turn_cancelled_while_awaiting_approval"
        }),
        now,
    )?;
    crate::scheduler::append_scheduler_event_tx(
        tx,
        "scheduler.job.woken",
        &turn.job_id,
        &serde_json::json!({
            "turnId": turn.id,
            "executionId": execution_id,
            "reason": "tool_approval_cancelled"
        }),
        now,
    )
}

fn linked_media_identity_tx(
    tx: &rusqlite::Transaction<'_>,
    turn_id: &str,
) -> Result<Option<(String, String)>> {
    tx.query_row(
        "SELECT id, job_id FROM media_generation_operation
         WHERE turn_id = ?
           AND state NOT IN ('succeeded', 'failed', 'cancelled', 'recovery_required')",
        params![turn_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .optional()
    .map_err(Into::into)
}

fn request_linked_media_cancel_tx(
    tx: &rusqlite::Transaction<'_>,
    turn: &SessionTurnRecord,
    reason: &str,
    now: i64,
) -> Result<(String, String)> {
    let (operation_id, job_id, operation_state): (String, String, String) = tx
        .query_row(
            "SELECT id, job_id, state FROM media_generation_operation WHERE turn_id = ?",
            params![turn.id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?
        .ok_or_else(|| {
            SystemServiceError::Invariant(
                "waiting session turn has no linked media operation".to_string(),
            )
        })?;
    if matches!(
        operation_state.as_str(),
        "succeeded" | "failed" | "cancelled" | "recovery_required"
    ) {
        return Err(SystemServiceError::Invariant(
            "waiting session turn points to terminal media generation".to_string(),
        ));
    }
    let updated = tx.execute(
        "UPDATE media_generation_operation
         SET state = 'cancel_requested', cancel_requested_at = COALESCE(cancel_requested_at, ?),
             cancel_reason = COALESCE(cancel_reason, ?), next_poll_at = NULL, updated_at = ?
         WHERE id = ? AND state NOT IN ('succeeded', 'failed', 'cancelled', 'recovery_required')",
        params![now, reason, now, operation_id],
    )?;
    if updated != 1 {
        return Err(SystemServiceError::Invariant(
            "waiting session cancellation lost its media operation".to_string(),
        ));
    }
    tx.execute(
        "UPDATE scheduler_job SET state = 'ready', not_before = NULL, updated_at = ?
         WHERE id = ? AND kind = 'media.generate'
           AND state IN ('pending', 'ready', 'retry_scheduled')",
        params![now, job_id],
    )?;
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        "media_generation.cancel_requested",
        &EventScope {
            session_id: Some(turn.session_id.clone()),
            turn_id: Some(turn.id.clone()),
            input_id: Some(turn.primary_input_id.clone()),
            ..EventScope::default()
        },
        &serde_json::json!({
            "operationId": operation_id,
            "jobId": job_id,
            "reason": reason,
            "source": "session_turn_cancel"
        }),
        now,
    )?;
    Ok((operation_id, job_id))
}

fn append_cancel_event_tx(
    tx: &rusqlite::Transaction<'_>,
    request: &RequestSessionTurnCancel,
    status: &str,
    now: i64,
) -> Result<()> {
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        if status == "cancelled" {
            "session.turn.cancelled"
        } else {
            "session.turn.cancel_requested"
        },
        &EventScope {
            session_id: Some(request.session_id.clone()),
            turn_id: Some(request.turn_id.clone()),
            input_id: Some(request.input_id.clone()),
            ..EventScope::default()
        },
        &serde_json::json!({
            "turnId": request.turn_id,
            "jobId": request.job_id,
            "status": status,
            "reason": request.reason
        }),
        now,
    )
}

pub(super) fn cancel_pending_turn_controls_tx(
    tx: &rusqlite::Transaction<'_>,
    turn_id: &str,
    attempt_id: Option<&str>,
    input_status: &str,
    now: i64,
) -> Result<()> {
    tx.execute(
        "UPDATE session_input SET status=?,updated_at=? WHERE status='control_pending' AND id IN (
        SELECT input_id FROM session_turn_control WHERE turn_id=? AND (? IS NULL OR attempt_id=?)
            AND kind='steer' AND status='pending')",
        params![input_status, now, turn_id, attempt_id, attempt_id],
    )?;
    tx.execute(
        "UPDATE session_turn_control SET status='cancelled',updated_at=?
        WHERE turn_id=? AND (? IS NULL OR attempt_id=?) AND status='pending'",
        params![now, turn_id, attempt_id, attempt_id],
    )?;
    Ok(())
}

fn validate_cancel_request(request: &RequestSessionTurnCancel) -> Result<()> {
    if request.session_id.is_empty()
        || request.turn_id.is_empty()
        || request.input_id.is_empty()
        || request.job_id.is_empty()
        || request.reason.is_empty()
    {
        return Err(SystemServiceError::InvalidInput(
            "session turn cancel identity and reason must not be empty".to_string(),
        ));
    }
    Ok(())
}

impl SystemService {
    pub fn request_session_turn_cancel(
        &self,
        request: &RequestSessionTurnCancel,
    ) -> Result<RequestSessionTurnCancelReceipt> {
        validate_cancel_request(request)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let receipt = request_session_turn_cancel_tx(&tx, request, now)?;
        tx.commit()?;
        Ok(receipt)
    }
}

/// Explicitly discard a missing text Provider response, never an unresolved tool effect.
/// Used only by user cancellation/resume, not by startup reconciliation.
pub(super) fn can_abandon_provider_response_tx(
    tx: &rusqlite::Transaction<'_>,
    turn: &SessionTurnRecord,
) -> Result<bool> {
    let Some(attempt_id) = turn.current_attempt_id.as_deref() else {
        return Ok(false);
    };
    if turn.state != "recovery_required"
        || !turn.execution_binding["modelEndpoint"]["model"]["outputModalities"]
            .as_array()
            .is_some_and(|values| values.len() == 1 && values[0] == "text")
    {
        return Ok(false);
    }
    Ok(tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM provider_invocation p
         JOIN session_attempt a ON a.id=p.attempt_id
         JOIN scheduler_job j ON j.id=p.job_id
         WHERE p.turn_id=? AND p.attempt_id=? AND p.state='ambiguous'
           AND p.response_checkpoint_json IS NULL AND a.state='recovery_required'
           AND j.state='failed' AND j.lease_owner IS NULL AND j.lease_token IS NULL
           AND p.job_id=?)
         AND NOT EXISTS(SELECT 1 FROM tool_execution WHERE turn_id=?
           AND state NOT IN ('succeeded','failed','denied','cancelled'))
         AND NOT EXISTS(SELECT 1 FROM media_generation_operation WHERE turn_id=?)
         AND NOT EXISTS(SELECT 1 FROM session_message m, json_each(m.content_json) c
           WHERE m.turn_id=? AND m.role='assistant' AND json_extract(c.value,'$.type')='tool_call'
           AND NOT EXISTS(SELECT 1 FROM tool_execution e WHERE e.turn_id=m.turn_id AND e.source_message_id=m.id
             AND e.tool_call_id=json_extract(c.value,'$.toolCallId') AND e.tool_name=json_extract(c.value,'$.toolName')
             AND e.state IN ('succeeded','failed','denied','cancelled') AND e.content_digest IS NOT NULL))",
        params![turn.id, attempt_id, turn.job_id, turn.id, turn.id, turn.id],
        |row| row.get(0),
    )?)
}

pub(crate) fn abandon_provider_response_tx(
    tx: &rusqlite::Transaction<'_>,
    turn: &SessionTurnRecord,
    reason: &str,
    now: i64,
) -> Result<()> {
    if !turn
        .error
        .as_ref()
        .is_some_and(|error| error["name"] == "ProviderStreamError")
        || !can_abandon_provider_response_tx(tx, turn)?
    {
        return Err(SystemServiceError::Conflict(
            "resolve uncertain tool or media effects before continuing".into(),
        ));
    }
    settle_abandoned_provider_response_tx(tx, turn, reason, now)
}

pub(super) fn settle_abandoned_provider_response_tx(
    tx: &rusqlite::Transaction<'_>,
    turn: &SessionTurnRecord,
    reason: &str,
    now: i64,
) -> Result<()> {
    let attempt_id = turn.current_attempt_id.as_deref().ok_or_else(|| {
        SystemServiceError::Invariant("Provider recovery has no exact attempt".into())
    })?;
    // Preserve the ambiguous invocation and original cause for diagnostics. No fake Provider result.
    let error = serde_json::json!({ "code": "provider_response_abandoned", "reason": reason, "cause": turn.error });
    let error_json = serde_json::to_string(&error)?;
    let attempts = tx.execute("UPDATE session_attempt SET state='failed', error_json=?, updated_at=?, finished_at=? WHERE id=? AND state='recovery_required'",
        params![error_json, now, now, attempt_id])?;
    let turns = tx.execute("UPDATE session_turn SET state='failed', error_json=?, updated_at=?, finished_at=? WHERE id=? AND state='recovery_required'",
        params![error_json, now, now, turn.id])?;
    if attempts != 1 || turns != 1 {
        return Err(SystemServiceError::Conflict(
            "Provider recovery changed before acknowledgement".into(),
        ));
    }
    let job = crate::scheduler::get_job_tx(tx, &turn.job_id)?;
    if let Some(grant_id) = &job.budget_grant_id {
        crate::scheduler::commit_job_budget_tx(tx, grant_id, now)?;
    }
    crate::team::enqueue_team_delivery_outcome_tx(tx, &job, now)?;
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        "session.turn.provider_response_abandoned",
        &EventScope {
            session_id: Some(turn.session_id.clone()),
            turn_id: Some(turn.id.clone()),
            attempt_id: Some(attempt_id.to_string()),
            input_id: Some(turn.primary_input_id.clone()),
            ..EventScope::default()
        },
        &error,
        now,
    )?;
    Ok(())
}
