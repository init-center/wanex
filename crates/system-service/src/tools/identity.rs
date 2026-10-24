use crate::{
    BeginToolExecution, FinishToolExecution, RequireToolExecutionRecovery, Result,
    SystemServiceError, ToolExecutionAttemptRecord, ToolExecutionRecord,
};
use rusqlite::{params, OptionalExtension};

pub(super) fn validate_source_message_tx(
    tx: &rusqlite::Transaction<'_>,
    request: &BeginToolExecution,
) -> Result<()> {
    let content_json: Option<String> = tx
        .query_row(
            "SELECT content_json FROM session_message
             WHERE id = ? AND session_id = ? AND turn_id = ? AND role = 'assistant'",
            params![
                request.source_message_id,
                request.session_id,
                request.turn_id
            ],
            |row| row.get(0),
        )
        .optional()?;
    let Some(content_json) = content_json else {
        return Err(SystemServiceError::Invariant(
            "tool execution source message is not part of the logical turn".to_string(),
        ));
    };
    let content: serde_json::Value = serde_json::from_str(&content_json)?;
    let call_matches = content.as_array().is_some_and(|parts| {
        parts.iter().any(|part| {
            part.get("type").and_then(serde_json::Value::as_str) == Some("tool_call")
                && part.get("toolCallId").and_then(serde_json::Value::as_str)
                    == Some(request.tool_call_id.as_str())
                && part.get("toolName").and_then(serde_json::Value::as_str)
                    == Some(request.tool_name.as_str())
                && part.get("input") == Some(&request.input)
        })
    });
    if !call_matches {
        return Err(SystemServiceError::Invariant(
            "tool execution call is not present in its source assistant message".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn ensure_same_begin(
    existing: &ToolExecutionRecord,
    request: &BeginToolExecution,
) -> Result<()> {
    // Admission identity is immutable. A settled result is execution evidence,
    // not part of the original call, and remains owned by the persisted record.
    if existing.session_id != request.session_id
        || existing.turn_id != request.turn_id
        || existing.input_id != request.input_id
        || existing.source_message_id != request.source_message_id
        || existing.principal_id != request.principal_id
        || existing.tool_call_id != request.tool_call_id
        || existing.tool_name != request.tool_name
        || existing.input != request.input
        || existing.descriptor != request.descriptor
        || existing.permission != request.permission
        || existing.activity.as_ref().map(|activity| &activity.call)
            != request.call_presentation.as_ref()
    {
        return Err(SystemServiceError::Invariant(
            "conflicting repeated tool execution begin".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn ensure_finish_identity(
    existing: &ToolExecutionRecord,
    request: &FinishToolExecution,
) -> Result<()> {
    if existing.session_id != request.session_id
        || existing.turn_id != request.turn_id
        || existing.input_id != request.input_id
    {
        return Err(SystemServiceError::Invariant(
            "tool execution finish identity does not match logical execution".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn ensure_attempt_owner(
    attempt: &ToolExecutionAttemptRecord,
    request: &FinishToolExecution,
) -> Result<()> {
    if attempt.execution_id != request.execution_id
        || attempt.session_attempt_id != request.session_attempt_id
        || attempt.job_id != request.job_id
        || attempt.worker_id != request.worker_id
    {
        return Err(SystemServiceError::Invariant(
            "tool invocation attempt does not match active owner".to_string(),
        ));
    }
    Ok(())
}

pub(super) struct TurnLeaseIdentity<'a> {
    session_id: &'a str,
    turn_id: &'a str,
    session_attempt_id: &'a str,
    input_id: &'a str,
    job_id: &'a str,
    worker_id: &'a str,
    lease_token: &'a str,
}

pub(super) fn begin_identity(request: &BeginToolExecution) -> TurnLeaseIdentity<'_> {
    TurnLeaseIdentity {
        session_id: &request.session_id,
        turn_id: &request.turn_id,
        session_attempt_id: &request.attempt_id,
        input_id: &request.input_id,
        job_id: &request.job_id,
        worker_id: &request.worker_id,
        lease_token: &request.lease_token,
    }
}

pub(super) fn finish_identity(request: &FinishToolExecution) -> TurnLeaseIdentity<'_> {
    TurnLeaseIdentity {
        session_id: &request.session_id,
        turn_id: &request.turn_id,
        session_attempt_id: &request.session_attempt_id,
        input_id: &request.input_id,
        job_id: &request.job_id,
        worker_id: &request.worker_id,
        lease_token: &request.lease_token,
    }
}

pub(super) fn recovery_identity(request: &RequireToolExecutionRecovery) -> TurnLeaseIdentity<'_> {
    TurnLeaseIdentity {
        session_id: &request.session_id,
        turn_id: &request.turn_id,
        session_attempt_id: &request.session_attempt_id,
        input_id: &request.input_id,
        job_id: &request.job_id,
        worker_id: &request.worker_id,
        lease_token: &request.lease_token,
    }
}

pub(super) fn validate_turn_lease(
    tx: &rusqlite::Transaction<'_>,
    identity: TurnLeaseIdentity<'_>,
    now: i64,
) -> Result<Option<String>> {
    crate::turns::validate_turn_attempt_lease_tx(
        tx,
        &crate::turns::TurnAttemptLeaseIdentity {
            session_id: identity.session_id,
            turn_id: identity.turn_id,
            attempt_id: identity.session_attempt_id,
            input_id: identity.input_id,
            job_id: identity.job_id,
            worker_id: identity.worker_id,
            lease_token: identity.lease_token,
        },
        now,
    )
}
