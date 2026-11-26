use super::{
    events::{append_tool_event_tx, ToolEventIdentity},
    identity::{recovery_identity, validate_turn_lease},
    repository::{
        get_optional_tool_execution_tx, get_tool_attempt_tx, get_tool_execution_tx, json_sql_error,
        TOOL_EXECUTION_SELECT,
    },
    validation::{
        tool_result_content_digest, tool_result_content_json, validate_require_recovery,
        validate_resolve_recovery, validate_tool_settlement_tx,
    },
};
use crate::{
    event_store::append_event_tx,
    messages::{insert_session_message_tx, NewSessionMessage},
    rows::row_to_tool_execution,
    EventScope, RequireToolExecutionRecovery, RequireToolExecutionRecoveryReceipt,
    ResolveToolExecutionRecovery, ResolveToolExecutionRecoveryReceipt, Result, SystemService,
    SystemServiceError, ToolExecutionAttemptRecord, ToolExecutionRecord,
    ToolExecutionRecoveryDecisionRecord, ToolResultContentPart,
};
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

fn settle_recovered_tool_tx(
    tx: &rusqlite::Transaction<'_>,
    execution: &ToolExecutionRecord,
    request: &ResolveToolExecutionRecovery,
    is_error: bool,
    now: i64,
) -> Result<()> {
    let content = request.content.as_ref().ok_or_else(|| {
        SystemServiceError::InvalidInput(
            "confirmed tool recovery requires canonical content".to_string(),
        )
    })?;
    let content_digest = request.content_digest.as_ref().ok_or_else(|| {
        SystemServiceError::InvalidInput(
            "confirmed tool recovery requires a content digest".to_string(),
        )
    })?;
    if !is_error && request.error.is_some() {
        return Err(SystemServiceError::InvalidInput(
            "confirmed successful tool recovery cannot include an error".to_string(),
        ));
    }
    let state = if is_error { "failed" } else { "succeeded" };
    let updated = tx.execute(
        "UPDATE tool_execution
         SET state = ?, recovery_revision = recovery_revision + 1,
             content_json = ?, content_digest = ?, is_error = ?, error_json = ?,
             updated_at = ?, finished_at = ?
         WHERE id = ? AND state = 'recovery_required' AND recovery_revision = ?",
        params![
            state,
            serde_json::to_string(content)?,
            content_digest,
            is_error,
            request
                .error
                .as_ref()
                .map(serde_json::to_string)
                .transpose()?,
            now,
            now,
            execution.id,
            request.expected_recovery_revision
        ],
    )?;
    if updated != 1 {
        return Err(SystemServiceError::Conflict(
            "tool recovery result lost its expected revision".to_string(),
        ));
    }
    Ok(())
}

fn prepare_recovered_tool_retry_tx(
    tx: &rusqlite::Transaction<'_>,
    execution: &ToolExecutionRecord,
    turn: &crate::SessionTurnRecord,
    now: i64,
) -> Result<()> {
    if execution
        .descriptor
        .get("resultMode")
        .and_then(serde_json::Value::as_str)
        == Some("deferred")
    {
        return Err(SystemServiceError::Conflict(
            "deferred tool recovery cannot be retried".to_string(),
        ));
    }
    let idempotent = execution
        .descriptor
        .get("idempotent")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false);
    if !idempotent {
        return Err(SystemServiceError::Conflict(
            "non-idempotent tool recovery cannot be retried".to_string(),
        ));
    }
    let (_, max_attempts) = crate::turns::recovery_bounds(&turn.execution_binding)?;
    if execution.attempt_count >= max_attempts {
        return Err(SystemServiceError::Conflict(
            "idempotent tool recovery attempt bound is exhausted".to_string(),
        ));
    }
    let updated = tx.execute(
        "UPDATE tool_execution
         SET state = 'retry_ready', recovery_revision = recovery_revision + 1,
             content_json = NULL, content_digest = NULL, is_error = NULL,
             error_json = NULL,
             updated_at = ?, finished_at = NULL
         WHERE id = ? AND state = 'recovery_required' AND recovery_revision = ?",
        params![now, execution.id, execution.recovery_revision],
    )?;
    if updated != 1 {
        return Err(SystemServiceError::Conflict(
            "tool recovery retry lost its expected revision".to_string(),
        ));
    }
    Ok(())
}

fn requeue_if_tool_recovery_complete_tx(
    tx: &rusqlite::Transaction<'_>,
    turn: &crate::SessionTurnRecord,
    now: i64,
) -> Result<&'static str> {
    let consumed_child: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM delegation_graph_node n JOIN delegation_graph g ON g.id=n.graph_id WHERE n.scheduler_job_id=? AND json_extract(g.metadata_json,'$.kind')='agent_tasks' AND n.state!='running')",
        params![turn.job_id], |row| row.get(0),
    )?;
    if consumed_child {
        return Err(SystemServiceError::Conflict(
            "child task outcome has already been returned to its parent; start a new task".into(),
        ));
    }
    let remaining: bool = tx.query_row(
        "SELECT EXISTS(
           SELECT 1 FROM tool_execution
           WHERE turn_id = ? AND state = 'recovery_required'
         )",
        params![turn.id],
        |row| row.get(0),
    )?;
    if remaining {
        return Ok("waiting_for_other_recovery");
    }
    let attempt_id = turn.current_attempt_id.as_deref().ok_or_else(|| {
        SystemServiceError::Invariant("recovery-required turn has no physical attempt".to_string())
    })?;
    let updated_turn = tx.execute(
        "UPDATE session_turn
         SET state = 'queued', current_attempt_id = NULL, error_json = NULL,
             updated_at = ?, finished_at = NULL
         WHERE id = ? AND state = 'recovery_required' AND current_attempt_id = ?",
        params![now, turn.id, attempt_id],
    )?;
    let updated_input = tx.execute(
        "UPDATE session_input SET status = 'promoted', updated_at = ?
         WHERE id = ? AND status = 'failed'",
        params![now, turn.primary_input_id],
    )?;
    let updated_job = tx.execute(
        "UPDATE scheduler_job
         SET state = 'ready', result_json = NULL, last_error_json = NULL,
             lease_owner = NULL, lease_token = NULL, lease_expires_at = NULL,
             updated_at = ?, finished_at = NULL
         WHERE id = ? AND kind = 'session.turn' AND state = 'failed'",
        params![now, turn.job_id],
    )?;
    if updated_turn != 1 || updated_input != 1 || updated_job != 1 {
        return Err(SystemServiceError::Invariant(
            "resolved tool recovery could not requeue its logical turn".to_string(),
        ));
    }
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        "session.turn.requeued_after_reconciliation",
        &EventScope {
            session_id: Some(turn.session_id.clone()),
            turn_id: Some(turn.id.clone()),
            attempt_id: Some(attempt_id.to_string()),
            input_id: Some(turn.primary_input_id.clone()),
            ..EventScope::default()
        },
        &serde_json::json!({
            "turnId": turn.id,
            "attemptId": attempt_id,
            "jobId": turn.job_id
        }),
        now,
    )?;
    crate::scheduler::append_scheduler_event_tx(
        tx,
        "scheduler.job.requeued_after_reconciliation",
        &turn.job_id,
        &serde_json::json!({ "turnId": turn.id }),
        now,
    )?;
    Ok("turn_requeued")
}

fn abandon_recovered_turn_tx(
    tx: &rusqlite::Transaction<'_>,
    execution: &ToolExecutionRecord,
    turn: &crate::SessionTurnRecord,
    request: &ResolveToolExecutionRecovery,
    now: i64,
) -> Result<()> {
    let attempt_id = turn.current_attempt_id.as_deref().ok_or_else(|| {
        SystemServiceError::Invariant("recovery-required turn has no physical attempt".to_string())
    })?;
    let unknown = serde_json::json!({
        "error": "tool_outcome_unknown",
        "message": request.reason
    });
    let unknown_json = serde_json::to_string(&unknown)?;
    let unknown_content = vec![ToolResultContentPart::Json {
        value: unknown.clone(),
    }];
    let unknown_content_json = serde_json::to_string(&unknown_content)?;
    let unknown_content_digest = tool_result_content_digest(&unknown_content);
    tx.execute(
        "UPDATE tool_execution
         SET state = 'failed', recovery_revision = recovery_revision + 1,
             content_json = ?, content_digest = ?, is_error = 1, error_json = ?,
             updated_at = ?, finished_at = ?
         WHERE turn_id = ? AND state IN ('recovery_required', 'retry_ready')",
        params![
            unknown_content_json,
            unknown_content_digest,
            unknown_json,
            now,
            now,
            turn.id
        ],
    )?;

    let content = exact_abandoned_tool_batch_tx(tx, turn, execution, &unknown)?;
    insert_session_message_tx(
        tx,
        NewSessionMessage {
            output_phase: None,
            session_id: &turn.session_id,
            turn_id: &turn.id,
            attempt_id: Some(attempt_id),
            input_id: Some(&turn.primary_input_id),
            role: "tool",
            status: "completed",
            content: &content,
            provider_state: None,
            execution_binding_digest: &turn.execution_binding_digest,
            idempotency_key: Some(&format!("turn:{}:recovery-abandoned-tools", turn.id)),
        },
        now,
    )?;
    let resolution_error = serde_json::json!({
        "type": "tool_recovery_abandoned",
        "executionId": request.execution_id,
        "principalId": request.principal_id,
        "reason": request.reason
    });
    let resolution_json = serde_json::to_string(&resolution_error)?;
    let updated_attempt = tx.execute(
        "UPDATE session_attempt
         SET state = 'failed', error_json = ?, updated_at = ?, finished_at = ?
         WHERE id = ? AND state = 'recovery_required'",
        params![resolution_json, now, now, attempt_id],
    )?;
    let updated_turn = tx.execute(
        "UPDATE session_turn
         SET state = 'failed', error_json = ?, updated_at = ?, finished_at = ?
         WHERE id = ? AND state = 'recovery_required'",
        params![resolution_json, now, now, turn.id],
    )?;
    if updated_attempt != 1 || updated_turn != 1 {
        return Err(SystemServiceError::Invariant(
            "abandoned tool recovery lost its terminal turn".to_string(),
        ));
    }
    let job = crate::scheduler::get_job_tx(tx, &turn.job_id)?;
    if let Some(grant_id) = &job.budget_grant_id {
        crate::scheduler::commit_job_budget_tx(tx, grant_id, now)?;
    }
    crate::team::enqueue_team_delivery_outcome_tx(tx, &job, now)?;
    Ok(())
}

fn exact_abandoned_tool_batch_tx(
    tx: &rusqlite::Transaction<'_>,
    turn: &crate::SessionTurnRecord,
    execution: &ToolExecutionRecord,
    unknown: &serde_json::Value,
) -> Result<serde_json::Value> {
    let source_json: String = tx.query_row(
        "SELECT content_json FROM session_message
         WHERE id = ? AND session_id = ? AND turn_id = ? AND role = 'assistant'",
        params![execution.source_message_id, turn.session_id, turn.id],
        |row| row.get(0),
    )?;
    let source: serde_json::Value = serde_json::from_str(&source_json)?;
    let calls = source.as_array().ok_or_else(|| {
        SystemServiceError::Invariant(
            "tool recovery source message content is not an array".to_string(),
        )
    })?;
    let mut results = Vec::new();
    for call in calls {
        if call.get("type").and_then(serde_json::Value::as_str) != Some("tool_call") {
            continue;
        }
        let tool_call_id = call
            .get("toolCallId")
            .and_then(serde_json::Value::as_str)
            .ok_or_else(|| {
                SystemServiceError::Invariant(
                    "tool recovery source call has no toolCallId".to_string(),
                )
            })?;
        let execution = tx
            .query_row(
                &format!("{TOOL_EXECUTION_SELECT} WHERE turn_id = ? AND tool_call_id = ?"),
                params![turn.id, tool_call_id],
                row_to_tool_execution,
            )
            .optional()?;
        let content = execution
            .as_ref()
            .and_then(|item| item.content.as_deref())
            .map(tool_result_content_json)
            .unwrap_or_else(|| {
                tool_result_content_json(&[ToolResultContentPart::Json {
                    value: unknown.clone(),
                }])
            });
        let content_digest = execution
            .as_ref()
            .and_then(|item| item.content_digest.clone())
            .unwrap_or_else(|| {
                tool_result_content_digest(&[ToolResultContentPart::Json {
                    value: unknown.clone(),
                }])
            });
        results.push(serde_json::json!({
            "type": "tool_result",
            "id": format!("tool_result_{}", tool_call_id),
            "toolCallId": tool_call_id,
            "content": content,
            "contentDigest": content_digest,
            "isError": execution.as_ref().and_then(|item| item.is_error).unwrap_or(true)
        }));
    }
    Ok(serde_json::Value::Array(results))
}

fn insert_recovery_decision_tx(
    tx: &rusqlite::Transaction<'_>,
    request: &ResolveToolExecutionRecovery,
    action: &str,
    now: i64,
) -> Result<ToolExecutionRecoveryDecisionRecord> {
    let id = format!("toolrecovery_{}", Uuid::now_v7());
    tx.execute(
        "INSERT INTO tool_execution_recovery_decision (
           id, execution_id, recovery_revision, decision, principal_id,
           reason, idempotency_key, content_json, content_digest, error_json,
           action, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params![
            id,
            request.execution_id,
            request.expected_recovery_revision,
            request.decision,
            request.principal_id,
            request.reason,
            request.idempotency_key,
            request
                .content
                .as_ref()
                .map(serde_json::to_string)
                .transpose()?,
            request.content_digest,
            request
                .error
                .as_ref()
                .map(serde_json::to_string)
                .transpose()?,
            action,
            now
        ],
    )?;
    get_recovery_decision_tx(tx, &id)
}

fn find_recovery_decision_by_idempotency_tx(
    tx: &rusqlite::Transaction<'_>,
    idempotency_key: &str,
) -> Result<Option<ToolExecutionRecoveryDecisionRecord>> {
    tx.query_row(
        "SELECT id, execution_id, recovery_revision, decision, principal_id,
                reason, idempotency_key, content_json, content_digest,
                error_json, action, created_at
         FROM tool_execution_recovery_decision WHERE idempotency_key = ?",
        params![idempotency_key],
        row_to_recovery_decision,
    )
    .optional()
    .map_err(Into::into)
}

fn get_recovery_decision_tx(
    tx: &rusqlite::Transaction<'_>,
    id: &str,
) -> Result<ToolExecutionRecoveryDecisionRecord> {
    tx.query_row(
        "SELECT id, execution_id, recovery_revision, decision, principal_id,
                reason, idempotency_key, content_json, content_digest,
                error_json, action, created_at
         FROM tool_execution_recovery_decision WHERE id = ?",
        params![id],
        row_to_recovery_decision,
    )
    .map_err(Into::into)
}

fn row_to_recovery_decision(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ToolExecutionRecoveryDecisionRecord> {
    let content_json: Option<String> = row.get(7)?;
    let error_json: Option<String> = row.get(9)?;
    Ok(ToolExecutionRecoveryDecisionRecord {
        id: row.get(0)?,
        execution_id: row.get(1)?,
        recovery_revision: row.get(2)?,
        decision: row.get(3)?,
        principal_id: row.get(4)?,
        reason: row.get(5)?,
        idempotency_key: row.get(6)?,
        content: content_json
            .map(|raw| serde_json::from_str(&raw).map_err(json_sql_error))
            .transpose()?,
        content_digest: row.get(8)?,
        error: error_json
            .map(|raw| serde_json::from_str(&raw).map_err(json_sql_error))
            .transpose()?,
        action: row.get(10)?,
        created_at: row.get(11)?,
    })
}

fn ensure_recovery_identity(
    execution: &ToolExecutionRecord,
    request: &RequireToolExecutionRecovery,
) -> Result<()> {
    if execution.session_id != request.session_id
        || execution.turn_id != request.turn_id
        || execution.input_id != request.input_id
    {
        return Err(SystemServiceError::Invariant(
            "tool recovery identity does not match logical execution".to_string(),
        ));
    }
    Ok(())
}

fn ensure_recovery_attempt_owner(
    attempt: &ToolExecutionAttemptRecord,
    request: &RequireToolExecutionRecovery,
) -> Result<()> {
    if attempt.execution_id != request.execution_id
        || attempt.session_attempt_id != request.session_attempt_id
        || attempt.job_id != request.job_id
        || attempt.worker_id != request.worker_id
    {
        return Err(SystemServiceError::Invariant(
            "tool recovery attempt does not match active owner".to_string(),
        ));
    }
    Ok(())
}

fn ensure_same_recovery_decision(
    existing: &ToolExecutionRecoveryDecisionRecord,
    request: &ResolveToolExecutionRecovery,
) -> Result<()> {
    if existing.execution_id != request.execution_id
        || existing.recovery_revision != request.expected_recovery_revision
        || existing.decision != request.decision
        || existing.principal_id != request.principal_id
        || existing.reason != request.reason
        || existing.content != request.content
        || existing.content_digest != request.content_digest
        || existing.error != request.error
    {
        return Err(SystemServiceError::Conflict(
            "conflicting repeated tool recovery decision".to_string(),
        ));
    }
    Ok(())
}

impl SystemService {
    pub fn require_tool_execution_recovery(
        &self,
        request: &RequireToolExecutionRecovery,
    ) -> Result<Option<RequireToolExecutionRecoveryReceipt>> {
        validate_require_recovery(request)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        if validate_turn_lease(&tx, recovery_identity(request), now)?.is_none() {
            tx.commit()?;
            return Ok(None);
        }
        let Some(execution) = get_optional_tool_execution_tx(&tx, &request.execution_id)? else {
            tx.commit()?;
            return Ok(None);
        };
        ensure_recovery_identity(&execution, request)?;
        let tool_attempt = get_tool_attempt_tx(&tx, &request.invocation_attempt_id)?;
        ensure_recovery_attempt_owner(&tool_attempt, request)?;
        if execution.state != "running"
            || tool_attempt.state != "running"
            || execution.current_invocation_attempt_id.as_deref()
                != Some(request.invocation_attempt_id.as_str())
        {
            return Err(SystemServiceError::Invariant(
                "ambiguous tool outcome does not own the running physical attempt".to_string(),
            ));
        }

        let recovery_json = serde_json::to_string(&request.evidence)?;
        let peer_evidence = serde_json::json!({
            "type": "ambiguous_tool_outcome",
            "message": "parallel tool outcome became uncertain when its turn owner was fenced",
            "metadata": { "causeExecutionId": request.execution_id }
        });
        let peer_json = serde_json::to_string(&peer_evidence)?;
        tx.execute(
            "UPDATE tool_execution
             SET state = 'recovery_required',
                 recovery_revision = recovery_revision + 1,
                 recovery_json = CASE WHEN id = ? THEN ? ELSE ? END,
                 error_json = CASE WHEN id = ? THEN ? ELSE ? END,
                 updated_at = ?, finished_at = ?
             WHERE turn_id = ? AND state = 'running'",
            params![
                request.execution_id,
                recovery_json,
                peer_json,
                request.execution_id,
                recovery_json,
                peer_json,
                now,
                now,
                request.turn_id
            ],
        )?;

        let turn = crate::sessions::get_turn_tx(&tx, &request.turn_id)?;
        let attempt = crate::turns::get_attempt_tx(&tx, &request.session_attempt_id)?;
        let job = crate::scheduler::get_job_tx(&tx, &request.job_id)?;
        crate::turns::require_session_turn_recovery_tx(
            &tx,
            &job,
            &turn,
            &attempt,
            crate::turns::SessionTurnRecoveryRequirement {
                reason: "ambiguous_tool_outcome",
                cause: Some(&request.evidence),
                retain_budget: true,
            },
            now,
        )?;
        append_tool_event_tx(
            &tx,
            "tool.execution.recovery_required",
            ToolEventIdentity {
                execution_id: &execution.id,
                session_id: &execution.session_id,
                turn_id: &execution.turn_id,
                session_attempt_id: &request.session_attempt_id,
                input_id: &execution.input_id,
                source_message_id: &execution.source_message_id,
            },
            &serde_json::json!({
                "toolCallId": execution.tool_call_id,
                "toolName": execution.tool_name,
                "state": "recovery_required"
            }),
            now,
        )?;
        let receipt = RequireToolExecutionRecoveryReceipt {
            execution: get_tool_execution_tx(&tx, &request.execution_id)?,
            turn: crate::sessions::get_turn_tx(&tx, &request.turn_id)?,
            attempt: crate::turns::get_attempt_tx(&tx, &request.session_attempt_id)?,
            job: crate::scheduler::get_job_tx(&tx, &request.job_id)?,
        };
        tx.commit()?;
        Ok(Some(receipt))
    }

    pub fn resolve_tool_execution_recovery(
        &self,
        request: &ResolveToolExecutionRecovery,
    ) -> Result<ResolveToolExecutionRecoveryReceipt> {
        validate_resolve_recovery(request)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        if let Some(existing) =
            find_recovery_decision_by_idempotency_tx(&tx, &request.idempotency_key)?
        {
            ensure_same_recovery_decision(&existing, request)?;
            let execution = get_tool_execution_tx(&tx, &existing.execution_id)?;
            tx.commit()?;
            return Ok(ResolveToolExecutionRecoveryReceipt {
                execution,
                recovery_decision: existing,
            });
        }

        let execution = get_tool_execution_tx(&tx, &request.execution_id)?;
        if execution.state != "recovery_required"
            || execution.recovery_revision != request.expected_recovery_revision
        {
            return Err(SystemServiceError::Conflict(
                "tool recovery decision is stale or the execution is not recoverable".to_string(),
            ));
        }
        let turn = crate::sessions::get_turn_tx(&tx, &execution.turn_id)?;
        if turn.state != "recovery_required" {
            return Err(SystemServiceError::Invariant(
                "tool recovery requires a recovery-required logical turn".to_string(),
            ));
        }

        if matches!(
            request.decision.as_str(),
            "confirm_succeeded" | "confirm_failed"
        ) {
            validate_tool_settlement_tx(
                &tx,
                if request.decision == "confirm_succeeded" {
                    "succeeded"
                } else {
                    "failed"
                },
                request.content.as_deref(),
                request.content_digest.as_deref(),
                Some(request.decision == "confirm_failed"),
                request.error.as_ref(),
            )?;
        }
        let action = match request.decision.as_str() {
            "confirm_succeeded" => {
                settle_recovered_tool_tx(&tx, &execution, request, false, now)?;
                requeue_if_tool_recovery_complete_tx(&tx, &turn, now)?
            }
            "confirm_failed" => {
                settle_recovered_tool_tx(&tx, &execution, request, true, now)?;
                requeue_if_tool_recovery_complete_tx(&tx, &turn, now)?
            }
            "retry" => {
                prepare_recovered_tool_retry_tx(&tx, &execution, &turn, now)?;
                requeue_if_tool_recovery_complete_tx(&tx, &turn, now)?
            }
            "abandon_turn" => {
                abandon_recovered_turn_tx(&tx, &execution, &turn, request, now)?;
                "turn_abandoned"
            }
            _ => unreachable!("validated tool recovery decision"),
        };
        let decision = insert_recovery_decision_tx(&tx, request, action, now)?;
        append_tool_event_tx(
            &tx,
            "tool.execution.recovery_resolved",
            ToolEventIdentity {
                execution_id: &execution.id,
                session_id: &execution.session_id,
                turn_id: &execution.turn_id,
                session_attempt_id: turn.current_attempt_id.as_deref().ok_or_else(|| {
                    SystemServiceError::Invariant(
                        "recovery-required turn has no physical attempt".to_string(),
                    )
                })?,
                input_id: &execution.input_id,
                source_message_id: &execution.source_message_id,
            },
            &serde_json::json!({
                "decision": request.decision,
                "action": action,
                "recoveryRevision": request.expected_recovery_revision,
                "principalId": request.principal_id
            }),
            now,
        )?;
        let receipt = ResolveToolExecutionRecoveryReceipt {
            execution: get_tool_execution_tx(&tx, &request.execution_id)?,
            recovery_decision: decision,
        };
        tx.commit()?;
        Ok(receipt)
    }
}
