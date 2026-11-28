use crate::{EventScope, Result};
use rusqlite::{params, Connection};
use serde_json::Value;

pub(crate) fn insert_event(
    conn: &Connection,
    id: &str,
    event_type: &str,
    scope: &EventScope,
    payload: &Value,
    occurred_at: i64,
) -> Result<()> {
    let mut stmt = conn.prepare_cached(
        "INSERT INTO event_log (
            id,
            event_type,
            scope_session_id,
            scope_turn_id,
            scope_attempt_id,
            scope_input_id,
            scope_message_id,
            scope_resource_id,
            scope_plan_proposal_id,
            scope_objective_id,
            payload_json,
            occurred_at,
            created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )?;
    stmt.execute(params![
        id,
        event_type,
        scope.session_id,
        scope.turn_id,
        scope.attempt_id,
        scope.input_id,
        scope.message_id,
        scope.resource_id,
        scope.plan_proposal_id,
        scope.objective_id,
        serde_json::to_string(payload)?,
        occurred_at,
        crate::util::now_ms(),
    ])?;
    Ok(())
}

pub(crate) fn append_event_tx(
    tx: &rusqlite::Transaction<'_>,
    id: &str,
    event_type: &str,
    scope: &EventScope,
    payload: &Value,
    occurred_at: i64,
) -> Result<()> {
    insert_event(tx, id, event_type, scope, payload, occurred_at)
}
