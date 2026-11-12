use crate::{ProviderInvocationRecord, Result, SessionTurnRecord, SystemServiceError};
use rusqlite::params;
use serde_json::Value;

/// A received text-stream failure is distinct from an unobserved process crash.
/// Only this transaction can certify that no output/effect was published.
pub(super) fn validate_interruption_tx(
    tx: &rusqlite::Transaction<'_>,
    turn: &SessionTurnRecord,
    invocation: &ProviderInvocationRecord,
    error: Option<&Value>,
) -> Result<()> {
    let transient = error.is_some_and(|error| {
        error["retryable"] == true
            && matches!(error["category"].as_str(), Some("network" | "timeout"))
    });
    let text_only = turn.execution_binding["modelEndpoint"]["model"]["outputModalities"]
        .as_array()
        .is_some_and(|values| values.len() == 1 && values[0] == "text");
    let effects_settled: bool = tx.query_row(
        "SELECT NOT EXISTS(SELECT 1 FROM media_generation_operation WHERE turn_id=?)
         AND NOT EXISTS(SELECT 1 FROM tool_execution WHERE turn_id=?
           AND (state NOT IN ('succeeded','failed','denied','cancelled') OR content_digest IS NULL))
         AND NOT EXISTS(SELECT 1 FROM session_message m, json_each(m.content_json) c
           WHERE m.turn_id=? AND m.role='assistant' AND json_extract(c.value,'$.type')='tool_call'
           AND NOT EXISTS(SELECT 1 FROM tool_execution e WHERE e.turn_id=m.turn_id AND e.source_message_id=m.id
             AND e.tool_call_id=json_extract(c.value,'$.toolCallId') AND e.tool_name=json_extract(c.value,'$.toolName')
             AND e.state IN ('succeeded','failed','denied','cancelled') AND e.content_digest IS NOT NULL))",
        params![turn.id, turn.id, turn.id], |row| row.get(0),
    )?;
    if !transient
        || !text_only
        || !effects_settled
        || !invocation.output_observed
        || invocation.response_checkpoint.is_some()
        || invocation.response_digest.is_some()
        || invocation.assistant_message_id.is_some()
    {
        return Err(SystemServiceError::Conflict(
            "provider interruption has uncertain output or effects".into(),
        ));
    }
    Ok(())
}

pub(super) fn can_retry_tx(
    tx: &rusqlite::Transaction<'_>,
    turn: &SessionTurnRecord,
    invocation: &ProviderInvocationRecord,
) -> Result<bool> {
    if invocation.state == "failed_before_output" {
        return Ok(!invocation.output_observed);
    }
    if invocation.state != "interrupted" {
        return Ok(false);
    }
    validate_interruption_tx(tx, turn, invocation, invocation.error.as_ref())?;
    Ok(true)
}
