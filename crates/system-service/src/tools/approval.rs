use super::{
    events::{append_tool_event_tx, ToolEventIdentity},
    repository::get_tool_execution_tx,
    validation::{
        tool_result_content_digest, validate_resolve_approval, validate_tool_result_content_tx,
    },
};
use crate::{
    event_store::append_event_tx, BeginToolExecution, EventScope, ResolveToolExecutionApproval,
    ResolveToolExecutionApprovalReceipt, Result, SystemService, SystemServiceError,
    ToolExecutionApprovalDecisionRecord, ToolExecutionApprovalSuspensionReceipt,
    ToolExecutionRecord, ToolResultContentPart,
};
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

pub(super) fn suspend_for_tool_approval_tx(
    tx: &rusqlite::Transaction<'_>,
    execution: &ToolExecutionRecord,
    request: &BeginToolExecution,
    now: i64,
) -> Result<ToolExecutionApprovalSuspensionReceipt> {
    if execution.state != "approval_required" || execution.current_invocation_attempt_id.is_some() {
        return Err(SystemServiceError::Invariant(
            "tool approval suspension requires an uninvoked pending execution".to_string(),
        ));
    }
    let suspended_attempt = tx.execute(
        "UPDATE session_attempt
         SET state = 'suspended', updated_at = ?, finished_at = ?
         WHERE id = ? AND turn_id = ? AND state = 'running'",
        params![now, now, request.attempt_id, request.turn_id],
    )?;
    let waiting_turn = tx.execute(
        "UPDATE session_turn
         SET state = 'waiting', current_attempt_id = NULL, updated_at = ?
         WHERE id = ? AND state = 'running' AND current_attempt_id = ?",
        params![now, request.turn_id, request.attempt_id],
    )?;
    let waiting_job = tx.execute(
        "UPDATE scheduler_job
         SET state = 'waiting', not_before = NULL, lease_owner = NULL,
             lease_token = NULL, lease_expires_at = NULL, updated_at = ?
         WHERE id = ? AND kind = 'session.turn' AND state = 'running'
           AND lease_owner = ? AND lease_token = ?",
        params![now, request.job_id, request.worker_id, request.lease_token],
    )?;
    if suspended_attempt != 1 || waiting_turn != 1 || waiting_job != 1 {
        return Err(SystemServiceError::Invariant(
            "tool approval suspension lost the active Turn owner".to_string(),
        ));
    }
    tx.execute(
        "UPDATE session_turn_control SET status = 'cancelled', updated_at = ?
         WHERE turn_id = ? AND attempt_id = ? AND kind = 'interrupt' AND status = 'pending'",
        params![now, request.turn_id, request.attempt_id],
    )?;
    let evidence = serde_json::json!({
        "turnId": request.turn_id,
        "jobId": request.job_id,
        "toolExecutionId": execution.id,
        "toolCallId": execution.tool_call_id
    });
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        "session.turn.suspended_for_tool_approval",
        &EventScope {
            session_id: Some(request.session_id.clone()),
            turn_id: Some(request.turn_id.clone()),
            attempt_id: Some(request.attempt_id.clone()),
            input_id: Some(request.input_id.clone()),
            message_id: Some(request.source_message_id.clone()),
            ..EventScope::default()
        },
        &evidence,
        now,
    )?;
    crate::scheduler::append_scheduler_event_tx(
        tx,
        "scheduler.job.waiting_for_tool_approval",
        &request.job_id,
        &evidence,
        now,
    )?;
    Ok(ToolExecutionApprovalSuspensionReceipt {
        execution: get_tool_execution_tx(tx, &execution.id)?,
        turn: crate::sessions::get_turn_tx(tx, &request.turn_id)?,
        attempt: crate::turns::get_attempt_tx(tx, &request.attempt_id)?,
        job: crate::scheduler::get_job_tx(tx, &request.job_id)?,
    })
}

fn insert_approval_decision_tx(
    tx: &rusqlite::Transaction<'_>,
    request: &ResolveToolExecutionApproval,
    approval_revision: i64,
    now: i64,
) -> Result<ToolExecutionApprovalDecisionRecord> {
    let id = format!("toolapproval_{}", Uuid::now_v7());
    tx.execute(
        "INSERT INTO tool_execution_approval_decision (
           id, execution_id, approval_revision, decision, principal_id,
           reason, idempotency_key, action, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'turn_requeued', ?)",
        params![
            id,
            request.execution_id,
            approval_revision,
            request.decision,
            request.principal_id,
            request.reason,
            request.idempotency_key,
            now
        ],
    )?;
    get_approval_decision_tx(tx, &id)
}

fn find_approval_decision_by_idempotency_tx(
    tx: &rusqlite::Transaction<'_>,
    idempotency_key: &str,
) -> Result<Option<ToolExecutionApprovalDecisionRecord>> {
    tx.query_row(
        "SELECT id, execution_id, approval_revision, decision, principal_id,
                reason, idempotency_key, action, created_at
         FROM tool_execution_approval_decision WHERE idempotency_key = ?",
        params![idempotency_key],
        row_to_approval_decision,
    )
    .optional()
    .map_err(Into::into)
}

fn get_approval_decision_tx(
    tx: &rusqlite::Transaction<'_>,
    id: &str,
) -> Result<ToolExecutionApprovalDecisionRecord> {
    tx.query_row(
        "SELECT id, execution_id, approval_revision, decision, principal_id,
                reason, idempotency_key, action, created_at
         FROM tool_execution_approval_decision WHERE id = ?",
        params![id],
        row_to_approval_decision,
    )
    .map_err(Into::into)
}

fn row_to_approval_decision(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ToolExecutionApprovalDecisionRecord> {
    Ok(ToolExecutionApprovalDecisionRecord {
        id: row.get(0)?,
        execution_id: row.get(1)?,
        approval_revision: row.get(2)?,
        decision: row.get(3)?,
        principal_id: row.get(4)?,
        reason: row.get(5)?,
        idempotency_key: row.get(6)?,
        action: row.get(7)?,
        created_at: row.get(8)?,
    })
}

fn ensure_same_approval_decision(
    existing: &ToolExecutionApprovalDecisionRecord,
    request: &ResolveToolExecutionApproval,
) -> Result<()> {
    if existing.execution_id != request.execution_id
        || existing.decision != request.decision
        || existing.principal_id != request.principal_id
        || existing.reason != request.reason
        || existing.approval_revision != request.expected_approval_revision + 1
    {
        return Err(SystemServiceError::Conflict(
            "conflicting repeated tool approval decision".to_string(),
        ));
    }
    Ok(())
}

fn wake_approval_turn_tx(
    tx: &rusqlite::Transaction<'_>,
    turn: &crate::SessionTurnRecord,
    now: i64,
) -> Result<()> {
    let updated_turn = tx.execute(
        "UPDATE session_turn
         SET state = 'queued', updated_at = ?, finished_at = NULL
         WHERE id = ? AND state = 'waiting' AND current_attempt_id IS NULL",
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
            "tool approval decision could not wake its waiting Turn".to_string(),
        ));
    }
    let evidence = serde_json::json!({
        "turnId": turn.id,
        "jobId": turn.job_id,
        "reason": "tool_approval_resolved"
    });
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        "session.turn.woken",
        &EventScope {
            session_id: Some(turn.session_id.clone()),
            turn_id: Some(turn.id.clone()),
            input_id: Some(turn.primary_input_id.clone()),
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

fn latest_suspended_attempt_id_tx(tx: &rusqlite::Transaction<'_>, turn_id: &str) -> Result<String> {
    tx.query_row(
        "SELECT id FROM session_attempt
         WHERE turn_id = ? AND state = 'suspended'
         ORDER BY attempt_number DESC, id DESC LIMIT 1",
        params![turn_id],
        |row| row.get(0),
    )
    .map_err(Into::into)
}

pub(super) fn persist_denied_tool_result_tx(
    tx: &rusqlite::Transaction<'_>,
    execution_id: &str,
    tool_name: &str,
    reason: &str,
    code: &str,
    now: i64,
) -> Result<()> {
    let public_error = serde_json::json!({
        "error": code,
        "toolName": tool_name,
        "reason": reason
    });
    let content = [ToolResultContentPart::Json {
        value: public_error.clone(),
    }];
    validate_tool_result_content_tx(tx, &content)?;
    let content_digest = tool_result_content_digest(&content);
    let updated = tx.execute(
        "UPDATE tool_execution
         SET state = 'denied', content_json = ?, content_digest = ?,
             is_error = 1, error_json = ?, updated_at = ?, finished_at = ?
         WHERE id = ? AND state IN ('denied', 'approval_required')",
        params![
            serde_json::to_string(&content)?,
            content_digest,
            serde_json::to_string(&public_error)?,
            now,
            now,
            execution_id
        ],
    )?;
    if updated != 1 {
        return Err(SystemServiceError::Conflict(
            "tool denial lost its pending execution".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn permission_reason(permission: &serde_json::Value) -> &str {
    permission
        .get("reason")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("permission_denied")
}

impl SystemService {
    pub fn resolve_tool_execution_approval(
        &self,
        request: &ResolveToolExecutionApproval,
    ) -> Result<ResolveToolExecutionApprovalReceipt> {
        validate_resolve_approval(request)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        if let Some(existing) =
            find_approval_decision_by_idempotency_tx(&tx, &request.idempotency_key)?
        {
            ensure_same_approval_decision(&existing, request)?;
            let execution = get_tool_execution_tx(&tx, &existing.execution_id)?;
            let turn = crate::sessions::get_turn_tx(&tx, &execution.turn_id)?;
            let job = crate::scheduler::get_job_tx(&tx, &turn.job_id)?;
            tx.commit()?;
            return Ok(ResolveToolExecutionApprovalReceipt {
                execution,
                approval_decision: existing,
                turn,
                job,
            });
        }

        let execution = get_tool_execution_tx(&tx, &request.execution_id)?;
        if execution.state != "approval_required"
            || execution.approval_revision != request.expected_approval_revision
        {
            return Err(SystemServiceError::Conflict(
                "tool approval decision is stale or the execution is not awaiting approval"
                    .to_string(),
            ));
        }
        if execution.principal_id != request.principal_id {
            return Err(SystemServiceError::Conflict(
                "tool approval reviewer does not match the execution principal".to_string(),
            ));
        }
        let turn = crate::sessions::get_turn_tx(&tx, &execution.turn_id)?;
        let job = crate::scheduler::get_job_tx(&tx, &turn.job_id)?;
        if turn.state != "waiting"
            || turn.current_attempt_id.is_some()
            || job.kind != "session.turn"
            || job.state != "waiting"
            || job.lease_owner.is_some()
            || job.lease_token.is_some()
        {
            return Err(SystemServiceError::Invariant(
                "tool approval requires a lease-free waiting Turn and Session Job".to_string(),
            ));
        }

        let next_revision = execution.approval_revision + 1;
        match request.decision.as_str() {
            "approve_once" => {
                let updated = tx.execute(
                    "UPDATE tool_execution
                     SET state = 'approved', approval_revision = ?, updated_at = ?,
                         finished_at = NULL
                     WHERE id = ? AND state = 'approval_required'
                       AND approval_revision = ?",
                    params![
                        next_revision,
                        now,
                        execution.id,
                        request.expected_approval_revision
                    ],
                )?;
                if updated != 1 {
                    return Err(SystemServiceError::Conflict(
                        "tool approval lost its pending execution".to_string(),
                    ));
                }
            }
            "deny" => {
                persist_denied_tool_result_tx(
                    &tx,
                    &execution.id,
                    &execution.tool_name,
                    &request.reason,
                    "approval_denied",
                    now,
                )?;
                let updated = tx.execute(
                    "UPDATE tool_execution
                     SET approval_revision = ?, updated_at = ?
                     WHERE id = ? AND state = 'denied' AND approval_revision = ?",
                    params![
                        next_revision,
                        now,
                        execution.id,
                        request.expected_approval_revision
                    ],
                )?;
                if updated != 1 {
                    return Err(SystemServiceError::Conflict(
                        "tool denial lost its pending execution".to_string(),
                    ));
                }
            }
            _ => unreachable!("validated tool approval decision"),
        }

        wake_approval_turn_tx(&tx, &turn, now)?;
        let decision = insert_approval_decision_tx(&tx, request, next_revision, now)?;
        let suspended_attempt_id = latest_suspended_attempt_id_tx(&tx, &turn.id)?;
        append_tool_event_tx(
            &tx,
            "tool.execution.approval_resolved",
            ToolEventIdentity {
                execution_id: &execution.id,
                session_id: &execution.session_id,
                turn_id: &execution.turn_id,
                session_attempt_id: &suspended_attempt_id,
                input_id: &execution.input_id,
                source_message_id: &execution.source_message_id,
            },
            &serde_json::json!({
                "decision": request.decision,
                "approvalRevision": next_revision,
                "principalId": request.principal_id
            }),
            now,
        )?;
        let receipt = ResolveToolExecutionApprovalReceipt {
            execution: get_tool_execution_tx(&tx, &execution.id)?,
            approval_decision: decision,
            turn: crate::sessions::get_turn_tx(&tx, &turn.id)?,
            job: crate::scheduler::get_job_tx(&tx, &turn.job_id)?,
        };
        tx.commit()?;
        Ok(receipt)
    }
}
