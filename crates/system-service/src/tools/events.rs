use crate::{event_store::append_event_tx, EventScope, Result};
use uuid::Uuid;

pub(super) struct ToolEventIdentity<'a> {
    pub(super) execution_id: &'a str,
    pub(super) session_id: &'a str,
    pub(super) turn_id: &'a str,
    pub(super) session_attempt_id: &'a str,
    pub(super) input_id: &'a str,
    pub(super) source_message_id: &'a str,
}

pub(super) fn append_tool_event_tx(
    tx: &rusqlite::Transaction<'_>,
    event_type: &str,
    identity: ToolEventIdentity<'_>,
    payload: &serde_json::Value,
    now: i64,
) -> Result<()> {
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        event_type,
        &EventScope {
            session_id: Some(identity.session_id.to_string()),
            turn_id: Some(identity.turn_id.to_string()),
            attempt_id: Some(identity.session_attempt_id.to_string()),
            input_id: Some(identity.input_id.to_string()),
            message_id: Some(identity.source_message_id.to_string()),
            ..EventScope::default()
        },
        &serde_json::json!({
            "executionId": identity.execution_id,
            "tool": payload
        }),
        now,
    )
}
