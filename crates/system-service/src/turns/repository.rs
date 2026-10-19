use crate::{rows::row_to_session_attempt, Result, SessionAttemptRecord};
use rusqlite::{params, OptionalExtension};

pub(super) const SESSION_ATTEMPT_SELECT: &str = "SELECT id, session_id, turn_id, input_id,
    job_id, attempt_number, worker_id, lease_token, state, error_json,
    started_at, updated_at, finished_at FROM session_attempt";

pub(crate) fn get_attempt_tx(
    tx: &rusqlite::Transaction<'_>,
    attempt_id: &str,
) -> Result<SessionAttemptRecord> {
    tx.query_row(
        &format!("{SESSION_ATTEMPT_SELECT} WHERE id = ?"),
        params![attempt_id],
        row_to_session_attempt,
    )
    .map_err(Into::into)
}

pub(super) fn find_attempt_by_lease_tx(
    tx: &rusqlite::Transaction<'_>,
    turn_id: &str,
    job_id: &str,
    worker_id: &str,
    lease_token: &str,
) -> Result<Option<SessionAttemptRecord>> {
    tx.query_row(
        &format!(
            "{SESSION_ATTEMPT_SELECT} WHERE turn_id = ? AND job_id = ?
             AND worker_id = ? AND lease_token = ?"
        ),
        params![turn_id, job_id, worker_id, lease_token],
        row_to_session_attempt,
    )
    .optional()
    .map_err(Into::into)
}
