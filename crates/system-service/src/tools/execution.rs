use super::{
    approval::{permission_reason, persist_denied_tool_result_tx, suspend_for_tool_approval_tx},
    events::{append_tool_event_tx, ToolEventIdentity},
    identity::{
        begin_identity, ensure_attempt_owner, ensure_finish_identity, ensure_same_begin,
        finish_identity, validate_source_message_tx, validate_turn_lease,
    },
    repository::{
        find_by_idempotency_tx, find_by_source_call_tx, get_optional_tool_execution_tx,
        get_tool_attempt_tx, get_tool_execution_tx,
    },
    validation::{validate_begin, validate_finish, validate_tool_settlement_tx},
};
use crate::{
    BeginToolExecution, BeginToolExecutionReceipt, FinishToolExecution, Result, SystemService,
    SystemServiceError, ToolExecutionAttemptRecord, ToolExecutionRecord,
};
use rusqlite::params;
use uuid::Uuid;

fn begin_existing_execution_tx(
    tx: &rusqlite::Transaction<'_>,
    existing: ToolExecutionRecord,
    request: &BeginToolExecution,
    now: i64,
) -> Result<BeginToolExecutionReceipt> {
    if matches!(existing.state.as_str(), "retry_ready" | "approved") {
        if (existing.state == "retry_ready" && request.state != "running")
            || (existing.state == "approved" && request.state != "approval_required")
        {
            return Err(SystemServiceError::Invariant(
                "ready tool execution has a conflicting resumed admission".to_string(),
            ));
        }
        let attempt_number = existing.attempt_count + 1;
        let invocation_attempt =
            create_tool_attempt_tx(tx, &existing.id, request, attempt_number, now)?;
        let execution = get_tool_execution_tx(tx, &existing.id)?;
        return Ok(BeginToolExecutionReceipt {
            execution,
            invocation_attempt: Some(invocation_attempt),
            approval_suspension: None,
            created: false,
        });
    }

    let invocation_attempt = if existing.state == "running" {
        existing
            .current_invocation_attempt_id
            .as_deref()
            .map(|attempt_id| get_tool_attempt_tx(tx, attempt_id))
            .transpose()?
    } else {
        None
    };
    Ok(BeginToolExecutionReceipt {
        execution: existing,
        invocation_attempt,
        approval_suspension: None,
        created: false,
    })
}

fn create_tool_attempt_tx(
    tx: &rusqlite::Transaction<'_>,
    execution_id: &str,
    request: &BeginToolExecution,
    attempt_number: i64,
    now: i64,
) -> Result<ToolExecutionAttemptRecord> {
    let attempt_id = format!("toolattempt_{}", Uuid::now_v7());
    tx.execute(
        "INSERT INTO tool_execution_attempt (
            id, execution_id, session_attempt_id, job_id, worker_id,
            lease_token, attempt_number, state, error_json, started_at,
            updated_at, finished_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'running', NULL, ?, ?, NULL)",
        params![
            attempt_id,
            execution_id,
            request.attempt_id,
            request.job_id,
            request.worker_id,
            request.lease_token,
            attempt_number,
            now,
            now
        ],
    )?;
    tx.execute(
        "UPDATE tool_execution
         SET state = 'running', current_invocation_attempt_id = ?,
             attempt_count = ?, content_json = NULL, content_digest = NULL,
             is_error = NULL,
             error_json = NULL, finished_at = NULL, updated_at = ?
         WHERE id = ? AND state IN ('running', 'retry_ready', 'approved')",
        params![attempt_id, attempt_number, now, execution_id],
    )?;
    get_tool_attempt_tx(tx, &attempt_id)
}

impl SystemService {
    pub fn begin_tool_execution(
        &self,
        request: &BeginToolExecution,
    ) -> Result<BeginToolExecutionReceipt> {
        validate_begin(request)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        if validate_turn_lease(&tx, begin_identity(request), now)?.is_none() {
            return Err(SystemServiceError::Invariant(
                "tool execution does not own the active turn lease".to_string(),
            ));
        }
        validate_source_message_tx(&tx, request)?;

        if let Some(existing) =
            find_by_source_call_tx(&tx, &request.source_message_id, &request.tool_call_id)?
        {
            ensure_same_begin(&existing, request)?;
            let receipt = begin_existing_execution_tx(&tx, existing, request, now)?;
            tx.commit()?;
            return Ok(receipt);
        }
        if let Some(existing) = find_by_idempotency_tx(&tx, &request.idempotency_key)? {
            ensure_same_begin(&existing, request)?;
            let receipt = begin_existing_execution_tx(&tx, existing, request, now)?;
            tx.commit()?;
            return Ok(receipt);
        }

        let execution_id = format!("toolx_{}", Uuid::now_v7());
        let running = request.state == "running";
        let finished_at = (request.state == "denied").then_some(now);
        tx.execute(
            "INSERT INTO tool_execution (
                id, session_id, turn_id, input_id, source_message_id,
                principal_id, tool_call_id, tool_name, input_json,
                descriptor_json, permission_json, state,
                current_invocation_attempt_id, attempt_count, idempotency_key,
                approval_revision, recovery_revision, recovery_json, content_json, content_digest,
                is_error, error_json, created_at, finished_at,
                updated_at, activity_json
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?,
                       0, 0, NULL, NULL, NULL, NULL, NULL, ?, ?, ?, ?)",
            params![
                execution_id,
                request.session_id,
                request.turn_id,
                request.input_id,
                request.source_message_id,
                request.principal_id,
                request.tool_call_id,
                request.tool_name,
                serde_json::to_string(&request.input)?,
                serde_json::to_string(&request.descriptor)?,
                serde_json::to_string(&request.permission)?,
                request.state,
                request.idempotency_key,
                now,
                finished_at,
                now,
                request
                    .call_presentation
                    .as_ref()
                    .map(|call| serde_json::to_string(&crate::ToolActivityEvidence {
                        call: call.clone(),
                        result: None,
                    }))
                    .transpose()?
            ],
        )?;
        if request.state == "denied" {
            persist_denied_tool_result_tx(
                &tx,
                &execution_id,
                &request.tool_name,
                permission_reason(&request.permission),
                if permission_reason(&request.permission) == "invalid_tool_input"
                    || permission_reason(&request.permission).starts_with("invalid_tool_input:")
                {
                    "invalid_tool_input"
                } else {
                    "permission_denied"
                },
                now,
            )?;
        }
        let invocation_attempt = if running {
            Some(create_tool_attempt_tx(&tx, &execution_id, request, 1, now)?)
        } else {
            None
        };
        append_tool_event_tx(
            &tx,
            match request.state.as_str() {
                "running" => "tool.execution.started",
                "denied" => "tool.execution.denied",
                _ => "tool.execution.approval_required",
            },
            ToolEventIdentity {
                execution_id: &execution_id,
                session_id: &request.session_id,
                turn_id: &request.turn_id,
                session_attempt_id: &request.attempt_id,
                input_id: &request.input_id,
                source_message_id: &request.source_message_id,
            },
            &serde_json::json!({
                "toolCallId": request.tool_call_id,
                "toolName": request.tool_name,
                "state": request.state,
                "invocationAttemptId": invocation_attempt.as_ref().map(|attempt| &attempt.id)
            }),
            now,
        )?;
        let execution = get_tool_execution_tx(&tx, &execution_id)?;
        let approval_suspension = if request.state == "approval_required" {
            Some(suspend_for_tool_approval_tx(&tx, &execution, request, now)?)
        } else {
            None
        };
        let execution = get_tool_execution_tx(&tx, &execution_id)?;
        tx.commit()?;
        Ok(BeginToolExecutionReceipt {
            execution,
            invocation_attempt,
            approval_suspension,
            created: true,
        })
    }

    pub fn finish_tool_execution(
        &self,
        request: &FinishToolExecution,
    ) -> Result<Option<ToolExecutionRecord>> {
        validate_finish(request)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        if validate_turn_lease(&tx, finish_identity(request), now)?.is_none() {
            tx.commit()?;
            return Ok(None);
        }
        let Some(existing) = get_optional_tool_execution_tx(&tx, &request.execution_id)? else {
            tx.commit()?;
            return Ok(None);
        };
        ensure_finish_identity(&existing, request)?;
        if request.result_presentation.is_some() && existing.activity.is_none() {
            return Err(SystemServiceError::Invariant(
                "tool result presentation requires a persisted call presentation".to_string(),
            ));
        }
        let next_activity = existing.activity.clone().map(|mut activity| {
            activity.result = request.result_presentation.clone();
            activity
        });
        let attempt = get_tool_attempt_tx(&tx, &request.invocation_attempt_id)?;
        ensure_attempt_owner(&attempt, request)?;
        validate_tool_settlement_tx(
            &tx,
            &request.state,
            request.content.as_deref(),
            request.content_digest.as_deref(),
            request.is_error,
            request.error.as_ref(),
        )?;

        if attempt.state != "running" || existing.state != "running" {
            if attempt.state != request.state
                || existing.state != request.state
                || existing.content != request.content
                || existing.content_digest != request.content_digest
                || existing.is_error != request.is_error
                || existing
                    .activity
                    .as_ref()
                    .and_then(|activity| activity.result.as_ref())
                    != request.result_presentation.as_ref()
                || existing.error != request.error
            {
                return Err(SystemServiceError::Invariant(
                    "conflicting repeated tool execution settlement".to_string(),
                ));
            }
            tx.commit()?;
            return Ok(Some(existing));
        }
        if existing.current_invocation_attempt_id.as_deref()
            != Some(request.invocation_attempt_id.as_str())
        {
            tx.commit()?;
            return Ok(None);
        }

        tx.execute(
            "UPDATE tool_execution_attempt
             SET state = ?, error_json = ?, finished_at = ?, updated_at = ?
             WHERE id = ? AND state = 'running'",
            params![
                request.state,
                request
                    .error
                    .as_ref()
                    .map(serde_json::to_string)
                    .transpose()?,
                now,
                now,
                request.invocation_attempt_id
            ],
        )?;
        tx.execute(
            "UPDATE tool_execution
             SET state = ?, content_json = ?, content_digest = ?,
                 is_error = ?, error_json = ?,
                 finished_at = ?, updated_at = ?, activity_json = ?
             WHERE id = ? AND state = 'running'
               AND current_invocation_attempt_id = ?",
            params![
                request.state,
                request
                    .content
                    .as_ref()
                    .map(serde_json::to_string)
                    .transpose()?,
                request.content_digest,
                request.is_error,
                request
                    .error
                    .as_ref()
                    .map(serde_json::to_string)
                    .transpose()?,
                now,
                now,
                next_activity
                    .as_ref()
                    .map(serde_json::to_string)
                    .transpose()?,
                request.execution_id,
                request.invocation_attempt_id
            ],
        )?;
        append_tool_event_tx(
            &tx,
            &format!("tool.execution.{}", request.state),
            ToolEventIdentity {
                execution_id: &existing.id,
                session_id: &existing.session_id,
                turn_id: &existing.turn_id,
                session_attempt_id: &request.session_attempt_id,
                input_id: &existing.input_id,
                source_message_id: &existing.source_message_id,
            },
            &serde_json::json!({
                "toolCallId": existing.tool_call_id,
                "toolName": existing.tool_name,
                "state": request.state,
                "invocationAttemptId": request.invocation_attempt_id
            }),
            now,
        )?;
        let execution = get_tool_execution_tx(&tx, &request.execution_id)?;
        tx.commit()?;
        Ok(Some(execution))
    }
}
