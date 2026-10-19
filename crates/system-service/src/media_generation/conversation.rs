use super::validation::is_terminal;
use crate::{
    event_store::append_event_tx, EventScope, MediaGenerationOperationRecord, Result,
    SystemServiceError, ToolResultContentPart,
};
use rusqlite::params;
use serde_json::json;
use uuid::Uuid;

pub(super) fn settle_linked_conversation_tx(
    tx: &rusqlite::Transaction<'_>,
    operation: &MediaGenerationOperationRecord,
    now: i64,
) -> Result<()> {
    let Some(relation) = operation.conversation.as_ref() else {
        return Ok(());
    };
    if !is_terminal(&operation.state) {
        return Err(SystemServiceError::Invariant(
            "linked media conversation can only settle from a terminal operation".to_string(),
        ));
    }
    let execution = crate::tools::get_tool_execution_tx(tx, &relation.tool_execution_id)?;
    if execution.session_id != relation.session_id
        || execution.turn_id != relation.turn_id
        || execution.source_message_id != relation.source_message_id
        || execution.tool_call_id != relation.tool_call_id
    {
        return Err(SystemServiceError::Invariant(
            "linked media conversation relation no longer matches its tool execution".to_string(),
        ));
    }

    if operation.state == "recovery_required" {
        require_linked_conversation_recovery_tx(tx, operation, &execution, now)?;
        return Ok(());
    }

    if operation.state == "succeeded" {
        let mut content = Vec::with_capacity(operation.output_resource_ids.len());
        for resource_id in &operation.output_resource_ids {
            let resource = crate::resources::get_resource_tx(tx, resource_id)?;
            if resource.state != "available" {
                return Err(SystemServiceError::Invariant(format!(
                    "linked media output resource is not available: {resource_id}"
                )));
            }
            crate::resources::require_media_output_provenance_tx(tx, resource_id, &operation.id)?;
            content.push(ToolResultContentPart::Resource {
                resource_id: resource.id,
                sha256: resource.sha256,
                size_bytes: resource.size_bytes,
                kind: resource.kind,
                media_type: resource.media_type,
            });
        }
        if content.is_empty() {
            return Err(SystemServiceError::Invariant(
                "linked successful media operation has no output resources".to_string(),
            ));
        }
        crate::tools::settle_waiting_tool_execution_tx(
            tx,
            &execution.id,
            "succeeded",
            &content,
            None,
            now,
        )?;
    } else {
        let error_code = if operation.state == "cancelled" {
            "media_generation_cancelled"
        } else {
            "media_generation_failed"
        };
        let message = operation.cancel_reason.as_deref().unwrap_or_else(|| {
            if operation.state == "cancelled" {
                "media generation was cancelled"
            } else {
                "media generation failed"
            }
        });
        let public_error = json!({
            "error": error_code,
            "message": message,
            "operationId": operation.id
        });
        let content = [ToolResultContentPart::Json {
            value: public_error.clone(),
        }];
        crate::tools::settle_waiting_tool_execution_tx(
            tx,
            &execution.id,
            "failed",
            &content,
            Some(&public_error),
            now,
        )?;
    }
    crate::tools::wake_waiting_tool_parent_tx(
        tx,
        &execution,
        "media_generation",
        &operation.id,
        &operation.state,
        now,
    )
}

fn require_linked_conversation_recovery_tx(
    tx: &rusqlite::Transaction<'_>,
    operation: &MediaGenerationOperationRecord,
    execution: &crate::ToolExecutionRecord,
    now: i64,
) -> Result<()> {
    let relation = operation
        .conversation
        .as_ref()
        .expect("linked recovery has a conversation relation");
    let tool_attempt_id = execution
        .current_invocation_attempt_id
        .as_deref()
        .ok_or_else(|| {
            SystemServiceError::Invariant(
                "waiting deferred tool has no suspended attempt".to_string(),
            )
        })?;
    let tool_attempt = crate::tools::get_tool_attempt_tx(tx, tool_attempt_id)?;
    let turn = crate::sessions::get_turn_tx(tx, &relation.turn_id)?;
    let session_attempt = crate::turns::get_attempt_tx(tx, &tool_attempt.session_attempt_id)?;
    let error = json!({
        "type": "deferred_media_recovery_required",
        "reason": "media_generation_outcome_ambiguous",
        "mediaOperationId": operation.id,
        "mediaError": operation.error
    });
    crate::tools::require_waiting_tool_recovery_tx(tx, &execution.id, &error, now)?;
    let error_json = serde_json::to_string(&error)?;
    let updated_tool_attempt = tx.execute(
        "UPDATE tool_execution_attempt
         SET state = 'recovery_required', error_json = ?, updated_at = ?, finished_at = ?
         WHERE id = ? AND execution_id = ? AND state = 'suspended'",
        params![error_json, now, now, tool_attempt.id, execution.id],
    )?;
    let updated_attempt = tx.execute(
        "UPDATE session_attempt
         SET state = 'recovery_required', error_json = ?, updated_at = ?, finished_at = ?
         WHERE id = ? AND turn_id = ? AND state = 'suspended'",
        params![error_json, now, now, session_attempt.id, turn.id],
    )?;
    let updated_turn = tx.execute(
        "UPDATE session_turn
         SET state = 'recovery_required', current_attempt_id = ?, error_json = ?,
             updated_at = ?, finished_at = ?
         WHERE id = ? AND current_attempt_id IS NULL
           AND state IN ('waiting', 'cancel_requested')",
        params![session_attempt.id, error_json, now, now, turn.id],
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
         WHERE id = ? AND kind = 'session.turn' AND state = 'waiting'",
        params![error_json, now, now, turn.job_id],
    )?;
    if updated_tool_attempt != 1
        || updated_attempt != 1
        || updated_turn != 1
        || updated_input != 1
        || updated_job != 1
    {
        return Err(SystemServiceError::Invariant(
            "linked media recovery transition lost its suspended turn".to_string(),
        ));
    }
    tx.execute(
        "UPDATE session_turn_control SET status = 'cancelled', updated_at = ?
         WHERE turn_id = ? AND status = 'pending'",
        params![now, turn.id],
    )?;
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        "session.turn.recovery_required",
        &EventScope {
            session_id: Some(turn.session_id.clone()),
            turn_id: Some(turn.id.clone()),
            attempt_id: Some(session_attempt.id.clone()),
            input_id: Some(turn.primary_input_id.clone()),
            message_id: Some(relation.source_message_id.clone()),
            ..EventScope::default()
        },
        &error,
        now,
    )?;
    crate::scheduler::append_scheduler_event_tx(
        tx,
        "scheduler.job.failed",
        &turn.job_id,
        &error,
        now,
    )
}
