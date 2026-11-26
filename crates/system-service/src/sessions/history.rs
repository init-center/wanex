//! Append-only transcript revisions. Canonical messages, executions and file receipts stay intact.
//! A revision is committed with its replacement turn in the same native transaction.
use crate::{
    event_store::append_event_tx, EventScope, Result, SubmitSessionTurn, SystemService,
    SystemServiceError,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

pub(crate) const CURRENT_MESSAGE: &str = "NOT EXISTS (SELECT 1 FROM event_log AS revision
 WHERE revision.event_type='session.history.revised'
 AND revision.scope_session_id=session_message.session_id
 AND session_message.sequence BETWEEN json_extract(revision.payload_json,'$.fromSequence')
 AND json_extract(revision.payload_json,'$.throughSequence'))";

pub(crate) fn current_message_filter(conn: &Connection, session_id: &str) -> Result<String> {
    let mut query=conn.prepare("SELECT json_extract(payload_json,'$.fromSequence'),json_extract(payload_json,'$.throughSequence') FROM event_log WHERE scope_session_id=? AND event_type='session.history.revised' ORDER BY json_extract(payload_json,'$.fromSequence')")?;
    let rows = query.query_map([session_id], |row| {
        Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?))
    })?;
    let mut ranges: Vec<(i64, i64)> = Vec::new();
    for row in rows {
        let (from, through) = row?;
        if from < 1 || through < from {
            return Err(conflict("invalid history revision range"));
        }
        if let Some(last) = ranges
            .last_mut()
            .filter(|last| from <= last.1.saturating_add(1))
        {
            last.1 = last.1.max(through);
        } else {
            ranges.push((from, through));
        }
    }
    Ok(if ranges.is_empty() {
        "1=1".into()
    } else {
        // Only validated integer pairs enter this JSON literal. json_each keeps
        // long-lived sessions below SQLite's expression-depth limit.
        let ranges = serde_json::to_string(&ranges)?;
        format!("NOT EXISTS (SELECT 1 FROM json_each('{ranges}') AS excluded WHERE session_message.sequence BETWEEN json_extract(excluded.value,'$[0]') AND json_extract(excluded.value,'$[1]'))")
    })
}

fn conflict(message: &str) -> SystemServiceError {
    SystemServiceError::Conflict(message.into())
}

pub(super) fn validate_revision_tx(
    tx: &rusqlite::Transaction<'_>,
    request: &SubmitSessionTurn,
) -> Result<Option<Value>> {
    let Some(revision) = &request.history_revision else {
        return Ok(None);
    };
    if request.regenerates_turn_id.is_some()
        || request.intent.as_deref().is_some_and(|v| v != "normal")
        || request.input_type.as_deref().is_some_and(|v| v != "user")
    {
        return Err(conflict("history editing requires an ordinary user turn"));
    }
    let busy: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM session_turn WHERE session_id=? AND state IN ('queued','running','waiting','cancel_requested','recovery_required')) OR EXISTS(SELECT 1 FROM context_epoch WHERE session_id=? AND state='building')", params![request.session_id,request.session_id], |row| row.get(0))?;
    if busy || super::repository::session_has_unfinished_work_tx(tx, &request.session_id)? {
        return Err(conflict(
            "finish or resolve active session work before editing history",
        ));
    }
    let latest: Option<String> = tx.query_row(
        "SELECT id FROM session_turn WHERE session_id=? ORDER BY created_at DESC,id DESC LIMIT 1",
        [&request.session_id], |row| row.get(0)).optional()?;
    if latest.as_deref() != Some(&revision.expected_latest_turn_id) {
        return Err(conflict(
            "conversation history changed; refresh before editing",
        ));
    }
    let source: Option<(i64, String, String, i64)> = tx.query_row(
        &format!("SELECT sequence,turn_id,input_id,created_at FROM session_message
          WHERE id=? AND session_id=? AND role='user' AND idempotency_key='session.input.promoted:' || input_id AND {CURRENT_MESSAGE}"),
        params![revision.source_message_id,request.session_id],
        |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?,row.get(3)?))).optional()?;
    let Some((sequence, turn_id, input_id, _)) = source else {
        return Err(conflict("editable source message is no longer current"));
    };
    let turn = super::repository::get_turn_tx(tx, &turn_id)?;
    let input = super::repository::get_input_tx(tx, &input_id)?;
    if turn.primary_input_id != input_id
        || input.input_type != "user"
        || input.principal_id != request.principal_id
    {
        return Err(conflict(
            "only the owning user's primary question can be edited",
        ));
    }
    // Attachments are inherited from the canonical input, never trusted from edited browser text.
    let non_text = |content: &Value| {
        content.as_array().map(|parts| {
            parts
                .iter()
                .filter(|part| part["type"] != "text")
                .map(|part| {
                    let mut value = part.clone();
                    if let Some(object) = value.as_object_mut() {
                        object.remove("id");
                    }
                    value
                })
                .collect::<Vec<_>>()
        })
    };
    if non_text(&input.content) != non_text(&request.content) {
        return Err(conflict(
            "history editing must preserve the source attachments",
        ));
    }
    let (through_sequence, through_created_at): (i64, i64) = tx.query_row(
        "SELECT (SELECT MAX(sequence) FROM session_message WHERE session_id=?),
                (SELECT MAX(created_at) FROM session_turn WHERE session_id=?)",
        params![request.session_id, request.session_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    Ok(Some(json!({"sourceMessageId":revision.source_message_id,
        "fromSequence":sequence,"throughSequence":through_sequence,
        "fromTurnCreatedAt":turn.created_at,"throughTurnCreatedAt":through_created_at,
        "request":revision})))
}

pub(super) fn verify_repeated_revision_tx(
    tx: &rusqlite::Transaction<'_>,
    request: &SubmitSessionTurn,
    turn_id: &str,
) -> Result<()> {
    let saved: Option<String> = tx.query_row(
        "SELECT payload_json FROM event_log WHERE scope_session_id=? AND scope_turn_id=? AND event_type='session.history.revised'",
        params![request.session_id,turn_id],|row|row.get(0)).optional()?;
    let expected = request
        .history_revision
        .as_ref()
        .map(serde_json::to_value)
        .transpose()?;
    let actual = saved
        .map(|raw| serde_json::from_str::<Value>(&raw))
        .transpose()?
        .map(|value| value["request"].clone());
    if actual != expected {
        return Err(conflict("history edit request identity was reused"));
    }
    Ok(())
}

pub(super) fn apply_revision_tx(
    tx: &rusqlite::Transaction<'_>,
    request: &SubmitSessionTurn,
    turn_id: &str,
    mut payload: Value,
    now: i64,
) -> Result<()> {
    let id = format!("evt_{}", uuid::Uuid::now_v7());
    payload["id"] = json!(id);
    payload["replacementTurnId"] = json!(turn_id);
    append_event_tx(
        tx,
        &id,
        "session.history.revised",
        &EventScope {
            session_id: Some(request.session_id.clone()),
            turn_id: Some(turn_id.into()),
            ..EventScope::default()
        },
        &payload,
        now,
    )?;
    // An old summary can contain removed instructions. Retire the active checkpoint,
    // keeping the immutable summary and its evidence available for history review.
    tx.execute("UPDATE context_epoch SET state='superseded',updated_at=? WHERE session_id=? AND state='active'",params![now,request.session_id])?;
    Ok(())
}

pub(crate) fn read_history(conn: &Connection, session_id: &str) -> Result<Value> {
    let head: Option<String> = conn.query_row(
        &format!("SELECT id FROM session_message WHERE session_id=? AND {CURRENT_MESSAGE} ORDER BY sequence DESC LIMIT 1"),
        [session_id],|row|row.get(0)).optional()?;
    let latest: Option<String> = conn.query_row("SELECT id FROM session_turn WHERE session_id=? ORDER BY created_at DESC,id DESC LIMIT 1",[session_id],|row|row.get(0)).optional()?;
    let mut query=conn.prepare("SELECT payload_json FROM event_log WHERE event_type='session.history.revised' AND scope_session_id=? ORDER BY occurred_at,id")?;
    let raw = query
        .query_map([session_id], |row| row.get::<_, String>(0))?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    let mut revisions = Vec::new();
    for raw in raw {
        let mut value: Value = serde_json::from_str(&raw)?;
        value
            .as_object_mut()
            .ok_or_else(|| conflict("invalid history revision evidence"))?
            .remove("request");
        revisions.push(value);
    }
    let mut value = json!({"sessionId":session_id,"headMessageId":head,"latestTurnId":latest,"revisions":revisions});
    if let Some(fork) = super::fork::read_fork_provenance_tx(conn, session_id)? {
        value["fork"] = super::fork::provenance_to_camel_json(&fork);
    }
    let child_forks = super::fork::list_child_forks_tx(conn, session_id)?;
    if !child_forks.is_empty() {
        value["childForks"] = json!(child_forks
            .iter()
            .map(super::fork::child_fork_to_camel_json)
            .collect::<Vec<_>>());
    }
    Ok(value)
}

impl SystemService {
    pub fn read_session_history(&self, session_id: &str) -> Result<Value> {
        let mut conn = self.connect()?;
        let tx = conn.transaction()?;
        let value = read_history(&tx, session_id)?;
        tx.commit()?;
        Ok(value)
    }
}
