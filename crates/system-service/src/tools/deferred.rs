use super::{
    events::{append_tool_event_tx, ToolEventIdentity},
    repository::{get_tool_attempt_tx, get_tool_execution_tx},
    validation::{tool_result_content_digest, validate_tool_settlement_tx},
};
use crate::{
    event_store::append_event_tx, DeferToolExecution, DeferToolExecutionReceipt,
    DeferredToolOperation, EventScope, Result, SystemService, SystemServiceError,
    ToolExecutionAttemptRecord, ToolExecutionRecord, ToolResultContentPart,
};
use rusqlite::params;
use uuid::Uuid;

pub(crate) struct DeferredToolOwner {
    pub(crate) turn: crate::SessionTurnRecord,
    pub(crate) session_attempt: crate::SessionAttemptRecord,
    pub(crate) session_job: crate::SchedulerJobRecord,
    pub(crate) tool_execution: ToolExecutionRecord,
    pub(crate) tool_attempt: ToolExecutionAttemptRecord,
}

pub(crate) fn validate_deferred_tool_owner_tx(
    tx: &rusqlite::Transaction<'_>,
    request: &DeferToolExecution,
    now: i64,
) -> Result<DeferredToolOwner> {
    let lease = crate::turns::TurnAttemptLeaseIdentity {
        session_id: &request.session_id,
        turn_id: &request.turn_id,
        attempt_id: &request.session_attempt_id,
        input_id: &request.input_id,
        job_id: &request.session_job_id,
        worker_id: &request.worker_id,
        lease_token: &request.lease_token,
    };
    if crate::turns::validate_turn_attempt_lease_tx(tx, &lease, now)?.is_none() {
        return Err(SystemServiceError::Invariant(
            "deferred tool handoff does not own the active turn lease".to_string(),
        ));
    }

    let owner = DeferredToolOwner {
        turn: crate::sessions::get_turn_tx(tx, &request.turn_id)?,
        session_attempt: crate::turns::get_attempt_tx(tx, &request.session_attempt_id)?,
        session_job: crate::scheduler::get_job_tx(tx, &request.session_job_id)?,
        tool_execution: get_tool_execution_tx(tx, &request.tool_execution_id)?,
        tool_attempt: get_tool_attempt_tx(tx, &request.tool_invocation_attempt_id)?,
    };
    if owner.turn.session_id != request.session_id
        || owner.turn.primary_input_id != request.input_id
        || owner.turn.job_id != request.session_job_id
        || owner.turn.state != "running"
        || owner.turn.current_attempt_id.as_deref() != Some(request.session_attempt_id.as_str())
    {
        return Err(SystemServiceError::Invariant(
            "deferred tool handoff turn identity is not active".to_string(),
        ));
    }
    if owner.session_attempt.session_id != request.session_id
        || owner.session_attempt.turn_id != request.turn_id
        || owner.session_attempt.input_id != request.input_id
        || owner.session_attempt.job_id != request.session_job_id
        || owner.session_attempt.worker_id != request.worker_id
        || owner.session_attempt.lease_token != request.lease_token
        || owner.session_attempt.state != "running"
    {
        return Err(SystemServiceError::Invariant(
            "deferred tool handoff session attempt does not match".to_string(),
        ));
    }
    if owner.session_job.id != request.session_job_id
        || owner.session_job.kind != "session.turn"
        || owner.session_job.state != "running"
        || owner.session_job.principal_id != owner.tool_execution.principal_id
        || owner.session_job.lease_owner.as_deref() != Some(request.worker_id.as_str())
        || owner.session_job.lease_token.as_deref() != Some(request.lease_token.as_str())
    {
        return Err(SystemServiceError::Invariant(
            "deferred tool handoff session job does not match".to_string(),
        ));
    }
    if owner.tool_execution.id != request.tool_execution_id
        || owner.tool_execution.session_id != request.session_id
        || owner.tool_execution.turn_id != request.turn_id
        || owner.tool_execution.input_id != request.input_id
        || owner.tool_execution.source_message_id != request.source_message_id
        || owner.tool_execution.tool_call_id != request.tool_call_id
        || owner.tool_execution.state != "running"
        || owner
            .tool_execution
            .current_invocation_attempt_id
            .as_deref()
            != Some(request.tool_invocation_attempt_id.as_str())
    {
        return Err(SystemServiceError::Invariant(
            "deferred tool handoff execution does not match".to_string(),
        ));
    }
    if owner.tool_attempt.id != request.tool_invocation_attempt_id
        || owner.tool_attempt.execution_id != request.tool_execution_id
        || owner.tool_attempt.session_attempt_id != request.session_attempt_id
        || owner.tool_attempt.job_id != request.session_job_id
        || owner.tool_attempt.worker_id != request.worker_id
        || owner.tool_attempt.state != "running"
    {
        return Err(SystemServiceError::Invariant(
            "deferred tool handoff invocation attempt does not match".to_string(),
        ));
    }
    if owner
        .tool_execution
        .permission
        .get("status")
        .and_then(serde_json::Value::as_str)
        != Some("allow")
    {
        return Err(SystemServiceError::Invariant(
            "deferred tool handoff requires an allowed execution".to_string(),
        ));
    }
    if owner
        .tool_execution
        .descriptor
        .get("resultMode")
        .and_then(serde_json::Value::as_str)
        != Some("deferred")
        || owner
            .tool_execution
            .descriptor
            .get("concurrency")
            .and_then(serde_json::Value::as_str)
            != Some("exclusive")
        || owner
            .tool_execution
            .descriptor
            .get("idempotent")
            .and_then(serde_json::Value::as_bool)
            != Some(true)
    {
        return Err(SystemServiceError::Invariant(
            "deferred tool handoff requires a deferred, exclusive, idempotent descriptor"
                .to_string(),
        ));
    }
    Ok(owner)
}

pub(crate) fn suspend_deferred_tool_owner_tx(
    tx: &rusqlite::Transaction<'_>,
    request: &DeferToolExecution,
    operation: &serde_json::Value,
    scheduler_reason: &str,
    now: i64,
) -> Result<()> {
    let suspended_tool_attempt = tx.execute(
        "UPDATE tool_execution_attempt
         SET state = 'suspended', updated_at = ?, finished_at = ?
         WHERE id = ? AND execution_id = ? AND session_attempt_id = ?
           AND job_id = ? AND worker_id = ? AND lease_token = ? AND state = 'running'",
        params![
            now,
            now,
            request.tool_invocation_attempt_id,
            request.tool_execution_id,
            request.session_attempt_id,
            request.session_job_id,
            request.worker_id,
            request.lease_token
        ],
    )?;
    let waiting_tool = tx.execute(
        "UPDATE tool_execution SET state = 'waiting', updated_at = ?
         WHERE id = ? AND state = 'running' AND current_invocation_attempt_id = ?",
        params![
            now,
            request.tool_execution_id,
            request.tool_invocation_attempt_id
        ],
    )?;
    let suspended_attempt = tx.execute(
        "UPDATE session_attempt
         SET state = 'suspended', updated_at = ?, finished_at = ?
         WHERE id = ? AND turn_id = ? AND state = 'running'",
        params![now, now, request.session_attempt_id, request.turn_id],
    )?;
    let waiting_turn = tx.execute(
        "UPDATE session_turn
         SET state = 'waiting', current_attempt_id = NULL, updated_at = ?
         WHERE id = ? AND state = 'running' AND current_attempt_id = ?",
        params![now, request.turn_id, request.session_attempt_id],
    )?;
    let waiting_job = tx.execute(
        "UPDATE scheduler_job
         SET state = 'waiting', not_before = NULL, lease_owner = NULL,
             lease_token = NULL, lease_expires_at = NULL, updated_at = ?
         WHERE id = ? AND kind = 'session.turn' AND state = 'running'
           AND lease_owner = ? AND lease_token = ?",
        params![
            now,
            request.session_job_id,
            request.worker_id,
            request.lease_token
        ],
    )?;
    if suspended_tool_attempt != 1
        || waiting_tool != 1
        || suspended_attempt != 1
        || waiting_turn != 1
        || waiting_job != 1
    {
        return Err(SystemServiceError::Invariant(
            "deferred tool handoff lost an active owner".to_string(),
        ));
    }
    tx.execute(
        "UPDATE session_turn_control SET status = 'cancelled', updated_at = ?
         WHERE turn_id = ? AND attempt_id = ? AND kind = 'interrupt' AND status = 'pending'",
        params![now, request.turn_id, request.session_attempt_id],
    )?;
    let evidence = serde_json::json!({
        "toolExecutionId": request.tool_execution_id,
        "toolCallId": request.tool_call_id,
        "operation": operation
    });
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        "tool.execution.deferred",
        &EventScope {
            session_id: Some(request.session_id.clone()),
            turn_id: Some(request.turn_id.clone()),
            attempt_id: Some(request.session_attempt_id.clone()),
            input_id: Some(request.input_id.clone()),
            message_id: Some(request.source_message_id.clone()),
            ..EventScope::default()
        },
        &evidence,
        now,
    )?;
    crate::scheduler::append_scheduler_event_tx(
        tx,
        "scheduler.job.waiting",
        &request.session_job_id,
        &serde_json::json!({
            "turnId": request.turn_id,
            "reason": scheduler_reason,
            "operation": operation
        }),
        now,
    )
}

pub(crate) fn settle_waiting_tool_execution_tx(
    tx: &rusqlite::Transaction<'_>,
    execution_id: &str,
    state: &str,
    content: &[ToolResultContentPart],
    error: Option<&serde_json::Value>,
    now: i64,
) -> Result<ToolExecutionRecord> {
    if !matches!(state, "succeeded" | "failed") {
        return Err(SystemServiceError::Invariant(
            "deferred tool settlement must succeed or fail".to_string(),
        ));
    }
    let execution = get_tool_execution_tx(tx, execution_id)?;
    let content_digest = tool_result_content_digest(content);
    validate_tool_settlement_tx(
        tx,
        state,
        Some(content),
        Some(&content_digest),
        Some(state == "failed"),
        error,
    )?;
    if matches!(execution.state.as_str(), "succeeded" | "failed") {
        if execution.state != state
            || execution.content.as_deref() != Some(content)
            || execution.content_digest.as_deref() != Some(content_digest.as_str())
            || execution.error.as_ref() != error
        {
            return Err(SystemServiceError::Invariant(
                "conflicting repeated deferred tool settlement".to_string(),
            ));
        }
        return Ok(execution);
    }
    if execution.state != "waiting" {
        return Err(SystemServiceError::Invariant(format!(
            "deferred tool settlement requires waiting state: {}",
            execution.state
        )));
    }
    let invocation_attempt_id = execution
        .current_invocation_attempt_id
        .as_deref()
        .ok_or_else(|| {
            SystemServiceError::Invariant(
                "waiting tool execution has no suspended invocation attempt".to_string(),
            )
        })?;
    let invocation_attempt = get_tool_attempt_tx(tx, invocation_attempt_id)?;
    if invocation_attempt.state != "suspended" {
        return Err(SystemServiceError::Invariant(
            "waiting tool execution attempt is not suspended".to_string(),
        ));
    }
    let updated = tx.execute(
        "UPDATE tool_execution
         SET state = ?, content_json = ?, content_digest = ?, is_error = ?,
             error_json = ?, updated_at = ?, finished_at = ?
         WHERE id = ? AND state = 'waiting'",
        params![
            state,
            serde_json::to_string(content)?,
            content_digest,
            state == "failed",
            error.map(serde_json::to_string).transpose()?,
            now,
            now,
            execution.id
        ],
    )?;
    if updated != 1 {
        return Err(SystemServiceError::Invariant(
            "deferred tool settlement lost waiting execution".to_string(),
        ));
    }
    append_tool_event_tx(
        tx,
        &format!("tool.execution.{state}"),
        ToolEventIdentity {
            execution_id: &execution.id,
            session_id: &execution.session_id,
            turn_id: &execution.turn_id,
            session_attempt_id: &invocation_attempt.session_attempt_id,
            input_id: &execution.input_id,
            source_message_id: &execution.source_message_id,
        },
        &serde_json::json!({
            "toolCallId": execution.tool_call_id,
            "toolName": execution.tool_name,
            "state": state,
            "delivery": "deferred"
        }),
        now,
    )?;
    get_tool_execution_tx(tx, execution_id)
}

pub(crate) fn wake_waiting_tool_parent_tx(
    tx: &rusqlite::Transaction<'_>,
    execution: &ToolExecutionRecord,
    deferred_kind: &str,
    operation_id: &str,
    operation_state: &str,
    now: i64,
) -> Result<()> {
    let execution = get_tool_execution_tx(tx, &execution.id)?;
    if !matches!(execution.state.as_str(), "succeeded" | "failed") {
        return Err(SystemServiceError::Invariant(
            "deferred parent wake requires a terminal Tool execution".to_string(),
        ));
    }
    let turn = crate::sessions::get_turn_tx(tx, &execution.turn_id)?;
    if turn.session_id != execution.session_id
        || turn.primary_input_id != execution.input_id
        || turn.current_attempt_id.is_some()
        || !matches!(turn.state.as_str(), "waiting" | "cancel_requested")
    {
        return Err(SystemServiceError::Invariant(
            "deferred Tool settlement cannot wake its logical turn".to_string(),
        ));
    }
    let updated_turn = tx.execute(
        "UPDATE session_turn
         SET state = CASE WHEN state = 'waiting' THEN 'queued' ELSE 'cancel_requested' END,
             updated_at = ?, finished_at = NULL
         WHERE id = ? AND current_attempt_id IS NULL
           AND state IN ('waiting', 'cancel_requested')",
        params![now, turn.id],
    )?;
    let updated_job = tx.execute(
        "UPDATE scheduler_job
         SET state = 'ready', not_before = NULL, lease_owner = NULL,
             lease_token = NULL, lease_expires_at = NULL, result_json = NULL,
             last_error_json = NULL, updated_at = ?, finished_at = NULL
         WHERE id = ? AND kind = 'session.turn' AND state = 'waiting'",
        params![now, turn.job_id],
    )?;
    if updated_turn != 1 || updated_job != 1 {
        return Err(SystemServiceError::Invariant(
            "deferred Tool settlement lost its waiting session job".to_string(),
        ));
    }
    let evidence = serde_json::json!({
        "turnId": turn.id,
        "jobId": turn.job_id,
        "toolExecutionId": execution.id,
        "deferredKind": deferred_kind,
        "operationId": operation_id,
        "operationState": operation_state
    });
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        "session.turn.woken",
        &EventScope {
            session_id: Some(turn.session_id.clone()),
            turn_id: Some(turn.id.clone()),
            input_id: Some(turn.primary_input_id.clone()),
            message_id: Some(execution.source_message_id.clone()),
            ..EventScope::default()
        },
        &evidence,
        now,
    )?;
    crate::scheduler::append_scheduler_event_tx(
        tx,
        "scheduler.job.woken",
        &turn.job_id,
        &evidence,
        now,
    )
}

pub(crate) fn require_waiting_tool_recovery_tx(
    tx: &rusqlite::Transaction<'_>,
    execution_id: &str,
    error: &serde_json::Value,
    now: i64,
) -> Result<ToolExecutionRecord> {
    let execution = get_tool_execution_tx(tx, execution_id)?;
    if execution.state == "recovery_required" {
        return Ok(execution);
    }
    if execution.state != "waiting" {
        return Err(SystemServiceError::Invariant(
            "deferred tool recovery requires waiting state".to_string(),
        ));
    }
    let updated = tx.execute(
        "UPDATE tool_execution
         SET state = 'recovery_required', recovery_revision = recovery_revision + 1,
             recovery_json = ?, error_json = ?, updated_at = ?, finished_at = ?
         WHERE id = ? AND state = 'waiting'",
        params![
            serde_json::to_string(error)?,
            serde_json::to_string(error)?,
            now,
            now,
            execution.id
        ],
    )?;
    if updated != 1 {
        return Err(SystemServiceError::Invariant(
            "deferred tool recovery lost waiting execution".to_string(),
        ));
    }
    get_tool_execution_tx(tx, execution_id)
}

impl SystemService {
    pub fn defer_tool_execution(
        &self,
        request: &DeferToolExecution,
    ) -> Result<DeferToolExecutionReceipt> {
        match &request.operation {
            DeferredToolOperation::UserInput {} => self.defer_tool_execution_to_user_input(request),
            DeferredToolOperation::MediaGeneration { binding, priority } => {
                self.defer_tool_execution_to_media_generation(request, binding, *priority)
            }
            DeferredToolOperation::TeamDelegation { .. } => {
                self.defer_tool_execution_to_team_delegation(request)
            }
            DeferredToolOperation::AgentTasks { graph_id, tasks } => {
                self.defer_tool_execution_to_agent_tasks(request, graph_id, tasks)
            }
        }
    }
}
