use super::TurnAttemptLeaseIdentity;
use crate::{
    Result, SessionTurnRecord, SettleSessionTurn, StartSessionTurnAttempt, SystemServiceError,
};
use rusqlite::{params, OptionalExtension};

pub(crate) fn validate_turn_attempt_lease_tx(
    tx: &rusqlite::Transaction<'_>,
    identity: &TurnAttemptLeaseIdentity<'_>,
    now: i64,
) -> Result<Option<String>> {
    tx.query_row(
        "SELECT turn.execution_binding_digest
         FROM session_turn turn
         INNER JOIN session_attempt attempt
           ON attempt.id = turn.current_attempt_id AND attempt.turn_id = turn.id
         INNER JOIN scheduler_job job ON job.id = turn.job_id
         WHERE turn.id = ? AND turn.session_id = ? AND turn.primary_input_id = ?
           AND turn.job_id = ? AND turn.state IN ('running', 'cancel_requested')
           AND attempt.id = ? AND attempt.input_id = ? AND attempt.job_id = ?
           AND attempt.worker_id = ? AND attempt.lease_token = ? AND attempt.state = 'running'
           AND job.kind = 'session.turn' AND job.state = 'running'
           AND job.lease_owner = ? AND job.lease_token = ? AND job.lease_expires_at > ?",
        params![
            identity.turn_id,
            identity.session_id,
            identity.input_id,
            identity.job_id,
            identity.attempt_id,
            identity.input_id,
            identity.job_id,
            identity.worker_id,
            identity.lease_token,
            identity.worker_id,
            identity.lease_token,
            now
        ],
        |row| row.get(0),
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn validate_session_turn_job_lease(
    job: &crate::SchedulerJobRecord,
    request: &StartSessionTurnAttempt,
    now: i64,
) -> Result<()> {
    if job.kind != "session.turn"
        || job.state != "running"
        || job.lease_owner.as_deref() != Some(request.worker_id.as_str())
        || job.lease_token.as_deref() != Some(request.lease_token.as_str())
        || job
            .lease_expires_at
            .is_none_or(|expires_at| expires_at <= now)
        || job.max_attempts != 1
        || job.retry_policy.strategy != crate::RetryStrategy::None
        || job.concurrency_key.as_deref()
            != Some(format!("session:{}", request.session_id).as_str())
    {
        return Err(SystemServiceError::Invariant(
            "session turn job does not own the expected scheduler lease".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn validate_job_payload(
    payload: &serde_json::Value,
    request: &StartSessionTurnAttempt,
) -> Result<()> {
    let matches = payload.get("sessionId").and_then(serde_json::Value::as_str)
        == Some(request.session_id.as_str())
        && payload.get("turnId").and_then(serde_json::Value::as_str)
            == Some(request.turn_id.as_str())
        && payload.get("inputId").and_then(serde_json::Value::as_str)
            == Some(request.input_id.as_str());
    if !matches {
        return Err(SystemServiceError::Invariant(
            "session turn job payload does not match the admitted turn".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn ensure_exact_turn_identity(
    turn: &SessionTurnRecord,
    session_id: &str,
    input_id: &str,
    job_id: &str,
) -> Result<()> {
    if turn.session_id != session_id || turn.primary_input_id != input_id || turn.job_id != job_id {
        return Err(SystemServiceError::Invariant(
            "session turn identity tuple does not match".to_string(),
        ));
    }
    Ok(())
}

pub(crate) fn is_terminal_turn_state(state: &str) -> bool {
    matches!(
        state,
        "succeeded" | "failed" | "cancelled" | "interrupted" | "recovery_required"
    )
}

pub(super) fn validate_start_request(request: &StartSessionTurnAttempt) -> Result<()> {
    validate_execution_identity(
        &request.session_id,
        &request.turn_id,
        &request.input_id,
        &request.job_id,
        &request.worker_id,
        &request.lease_token,
    )
}

pub(super) fn validate_settlement_request(request: &SettleSessionTurn) -> Result<()> {
    validate_execution_identity(
        &request.session_id,
        &request.turn_id,
        &request.input_id,
        &request.job_id,
        &request.worker_id,
        &request.lease_token,
    )?;
    if request.attempt_id.is_empty()
        || !matches!(
            request.outcome.as_str(),
            "succeeded" | "failed" | "cancelled" | "interrupted" | "recovery_required"
        )
    {
        return Err(SystemServiceError::InvalidInput(
            "invalid session turn settlement".to_string(),
        ));
    }
    if request.outcome == "succeeded" {
        if request
            .provider_invocation_id
            .as_deref()
            .is_none_or(str::is_empty)
            || request.assistant_message.is_none()
        {
            return Err(SystemServiceError::InvalidInput(
                "successful session turn settlement requires provider invocation and assistant output"
                    .to_string(),
            ));
        }
        if request.assistant_message.as_ref().is_some_and(|content| {
            content.as_array().is_some_and(|parts| {
                parts.iter().any(|part| {
                    part.get("type").and_then(serde_json::Value::as_str) == Some("tool_call")
                })
            })
        }) {
            return Err(SystemServiceError::InvalidInput(
                "successful terminal assistant output cannot contain unresolved tool calls"
                    .to_string(),
            ));
        }
    }
    Ok(())
}

fn validate_execution_identity(
    session_id: &str,
    turn_id: &str,
    input_id: &str,
    job_id: &str,
    worker_id: &str,
    lease_token: &str,
) -> Result<()> {
    if [
        session_id,
        turn_id,
        input_id,
        job_id,
        worker_id,
        lease_token,
    ]
    .iter()
    .any(|value| value.is_empty())
    {
        return Err(SystemServiceError::InvalidInput(
            "session turn execution identity must not be empty".to_string(),
        ));
    }
    Ok(())
}
