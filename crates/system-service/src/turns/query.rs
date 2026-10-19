use super::repository::SESSION_ATTEMPT_SELECT;
use crate::{
    rows::{row_to_session_attempt, row_to_session_turn},
    sessions::SESSION_TURN_SELECT,
    ListSessionAttempts, ListSessionTurns, Result, SessionAttemptRecord, SessionTurnRecord,
    SystemService, SystemServiceError,
};
use rusqlite::{params, params_from_iter, OptionalExtension};

fn collect_rows<T>(rows: impl Iterator<Item = rusqlite::Result<T>>) -> Result<Vec<T>> {
    let mut records = Vec::new();
    for row in rows {
        records.push(row?);
    }
    Ok(records)
}

impl SystemService {
    pub fn list_session_turns(&self, request: &ListSessionTurns) -> Result<Vec<SessionTurnRecord>> {
        if request.before.is_some() && request.limit.is_none() {
            return Err(SystemServiceError::InvalidInput(
                "session turn cursor requires a bounded limit".to_string(),
            ));
        }
        if request
            .limit
            .is_some_and(|limit| !(1..=1000).contains(&limit))
        {
            return Err(SystemServiceError::InvalidInput(
                "session turn limit must be between 1 and 1000".to_string(),
            ));
        }
        if request
            .before
            .as_ref()
            .is_some_and(|before| before.created_at < 0 || before.turn_id.is_empty())
        {
            return Err(SystemServiceError::InvalidInput(
                "session turn page cursor is invalid".to_string(),
            ));
        }
        let conn = self.connect()?;
        if let Some(limit) = request.limit {
            let mut clauses = vec!["session_id = ?"];
            let mut values = vec![rusqlite::types::Value::Text(request.session_id.clone())];
            if let Some(state) = &request.state {
                clauses.push("state = ?");
                values.push(rusqlite::types::Value::Text(state.clone()));
            }
            if let Some(before) = &request.before {
                clauses.push("(created_at < ? OR (created_at = ? AND id < ?))");
                values.push(rusqlite::types::Value::Integer(before.created_at));
                values.push(rusqlite::types::Value::Integer(before.created_at));
                values.push(rusqlite::types::Value::Text(before.turn_id.clone()));
            }
            values.push(rusqlite::types::Value::Integer(limit));
            let sql = format!(
                "{SESSION_TURN_SELECT} WHERE {}
                 ORDER BY created_at DESC, id DESC LIMIT ?",
                clauses.join(" AND ")
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map(rusqlite::params_from_iter(values), row_to_session_turn)?;
            let mut turns = collect_rows(rows)?;
            turns.reverse();
            return Ok(turns);
        }
        let rows = if let Some(state) = &request.state {
            let mut stmt = conn.prepare(&format!(
                "{SESSION_TURN_SELECT} WHERE session_id = ? AND state = ?
                 ORDER BY created_at ASC, id ASC"
            ))?;
            let rows = stmt.query_map(params![request.session_id, state], row_to_session_turn)?;
            collect_rows(rows)?
        } else {
            let mut stmt = conn.prepare(&format!(
                "{SESSION_TURN_SELECT} WHERE session_id = ?
                 ORDER BY created_at ASC, id ASC"
            ))?;
            let rows = stmt.query_map(params![request.session_id], row_to_session_turn)?;
            collect_rows(rows)?
        };
        Ok(rows)
    }

    pub fn list_session_turns_by_ids(
        &self,
        session_id: &str,
        turn_ids: &[String],
    ) -> Result<Vec<SessionTurnRecord>> {
        if turn_ids.is_empty() {
            return Ok(Vec::new());
        }
        if turn_ids.len() > 1000 || turn_ids.iter().any(|id| id.is_empty()) {
            return Err(SystemServiceError::InvalidInput(
                "session turn id window must contain 1 to 1000 non-empty ids".to_string(),
            ));
        }
        let placeholders = std::iter::repeat_n("?", turn_ids.len())
            .collect::<Vec<_>>()
            .join(", ");
        let query = format!(
            "{SESSION_TURN_SELECT} WHERE session_id = ? AND id IN ({placeholders})
             ORDER BY created_at ASC, id ASC"
        );
        let conn = self.connect()?;
        let mut stmt = conn.prepare(&query)?;
        let values = std::iter::once(session_id).chain(turn_ids.iter().map(String::as_str));
        let rows = stmt.query_map(params_from_iter(values), row_to_session_turn)?;
        collect_rows(rows)
    }

    pub fn get_session_turn(&self, turn_id: &str) -> Result<Option<SessionTurnRecord>> {
        if turn_id.is_empty() {
            return Err(SystemServiceError::InvalidInput(
                "session turn id must not be empty".to_string(),
            ));
        }
        let conn = self.connect()?;
        conn.query_row(
            &format!("{SESSION_TURN_SELECT} WHERE id = ?"),
            params![turn_id],
            row_to_session_turn,
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn list_session_attempts(
        &self,
        request: &ListSessionAttempts,
    ) -> Result<Vec<SessionAttemptRecord>> {
        let conn = self.connect()?;
        let mut stmt = conn.prepare(&format!(
            "{SESSION_ATTEMPT_SELECT} WHERE turn_id = ? ORDER BY attempt_number ASC, id ASC"
        ))?;
        let rows = stmt.query_map(params![request.turn_id], row_to_session_attempt)?;
        collect_rows(rows)
    }
}
