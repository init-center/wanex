use super::SESSION_TURN_SELECT;
use crate::{
    rows::{row_to_session, row_to_session_input, row_to_session_turn},
    Result, SessionInputRecord, SessionRecord, SessionTurnRecord, SystemServiceError,
};
use rusqlite::{params, OptionalExtension};

pub(super) const SESSION_SELECT: &str =
    "SELECT session.id, session.title, session.kind, session.scope_kind, session.scope_id,
    session.status, session.revision, session.created_at, session.updated_at, session.archived_at,
    session_fork.source_session_id
    FROM session
    LEFT JOIN session_fork ON session_fork.session_id = session.id";

pub(crate) fn get_turn_tx(
    tx: &rusqlite::Transaction<'_>,
    turn_id: &str,
) -> Result<SessionTurnRecord> {
    tx.query_row(
        &format!("{SESSION_TURN_SELECT} WHERE id = ?"),
        params![turn_id],
        row_to_session_turn,
    )
    .map_err(Into::into)
}

pub(crate) fn get_optional_turn_tx(
    tx: &rusqlite::Transaction<'_>,
    turn_id: &str,
) -> Result<Option<SessionTurnRecord>> {
    tx.query_row(
        &format!("{SESSION_TURN_SELECT} WHERE id = ?"),
        params![turn_id],
        row_to_session_turn,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_turn_by_input_tx(
    tx: &rusqlite::Transaction<'_>,
    input_id: &str,
) -> Result<Option<SessionTurnRecord>> {
    tx.query_row(
        &format!("{SESSION_TURN_SELECT} WHERE primary_input_id = ?"),
        params![input_id],
        row_to_session_turn,
    )
    .optional()
    .map_err(Into::into)
}

pub(crate) fn get_input_tx(
    tx: &rusqlite::Transaction<'_>,
    input_id: &str,
) -> Result<SessionInputRecord> {
    tx.query_row(
        "SELECT id, session_id, principal_id, idempotency_key, input_type,
                content_json, origin_json, intent, run_control_policy,
                expected_turn_id, status, created_at, updated_at
         FROM session_input WHERE id = ?",
        params![input_id],
        row_to_session_input,
    )
    .map_err(Into::into)
}

pub(super) fn find_input_by_idempotency_tx(
    tx: &rusqlite::Transaction<'_>,
    session_id: &str,
    idempotency_key: &str,
) -> Result<Option<SessionInputRecord>> {
    tx.query_row(
        "SELECT id, session_id, principal_id, idempotency_key, input_type,
                content_json, origin_json, intent, run_control_policy,
                expected_turn_id, status, created_at, updated_at
         FROM session_input WHERE session_id = ? AND idempotency_key = ?",
        params![session_id, idempotency_key],
        row_to_session_input,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_input_by_idempotency_tx(
    tx: &rusqlite::Transaction<'_>,
    session_id: &str,
    idempotency_key: &str,
) -> Result<SessionInputRecord> {
    find_input_by_idempotency_tx(tx, session_id, idempotency_key)?.ok_or_else(|| {
        SystemServiceError::Invariant("admitted session input not found".to_string())
    })
}

pub(super) fn require_session_tx(
    tx: &rusqlite::Transaction<'_>,
    session_id: &str,
) -> Result<SessionRecord> {
    tx.query_row(
        &format!("{SESSION_SELECT} WHERE id = ?"),
        params![session_id],
        row_to_session,
    )
    .optional()?
    .ok_or_else(|| SystemServiceError::NotFound(format!("session does not exist: {session_id}")))
}

pub(super) fn require_active_session_tx(
    tx: &rusqlite::Transaction<'_>,
    session_id: &str,
) -> Result<SessionRecord> {
    let session = require_session_tx(tx, session_id)?;
    if session.status != "active" {
        return Err(SystemServiceError::Conflict(format!(
            "session is archived: {session_id}"
        )));
    }
    Ok(session)
}

pub(crate) fn session_has_unfinished_work_tx(
    tx: &rusqlite::Transaction<'_>,
    session_id: &str,
) -> Result<bool> {
    let unfinished: i64 = tx.query_row(
        "SELECT
           EXISTS(
             SELECT 1 FROM session_input
             WHERE session_id = ?
               AND status IN ('admitted', 'control_pending', 'promoted')
           )
           OR EXISTS(
             SELECT 1 FROM session_turn
             WHERE session_id = ?
               AND state IN ('queued', 'running', 'cancel_requested')
           )",
        params![session_id, session_id],
        |row| row.get(0),
    )?;
    Ok(unfinished != 0)
}

pub(super) fn touch_session_activity_tx(
    tx: &rusqlite::Transaction<'_>,
    session_id: &str,
    now: i64,
) -> Result<()> {
    let updated = tx.execute(
        "UPDATE session SET updated_at = ? WHERE id = ? AND status = 'active'",
        params![now, session_id],
    )?;
    if updated != 1 {
        return Err(SystemServiceError::Conflict(format!(
            "session is not active: {session_id}"
        )));
    }
    Ok(())
}
