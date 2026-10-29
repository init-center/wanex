use super::repository::SESSION_SELECT;
use crate::{
    rows::{row_to_session, row_to_session_input},
    ListSessions, Result, SessionInputRecord, SessionRecord, SessionScope, SystemService,
    SystemServiceError,
};
use rusqlite::{params, params_from_iter, types::Value as SqlValue, OptionalExtension};

fn validate_list_sessions(request: &ListSessions) -> Result<()> {
    if request.limit == Some(0) {
        return Err(SystemServiceError::InvalidInput(
            "session list limit must be positive".to_string(),
        ));
    }
    validate_session_scope(request.scope.as_ref())?;
    if let Some(before) = &request.before {
        if before.updated_at < 0 || before.session_id.is_empty() {
            return Err(SystemServiceError::InvalidInput(
                "session page cursor is invalid".to_string(),
            ));
        }
    }
    Ok(())
}

pub(super) fn validate_session_scope(scope: Option<&SessionScope>) -> Result<()> {
    let Some(scope) = scope else {
        return Ok(());
    };
    if scope.kind.is_empty()
        || scope.kind.chars().count() > 128
        || scope.id.is_empty()
        || scope.id.chars().count() > 512
    {
        return Err(SystemServiceError::InvalidInput(
            "session scope kind/id must contain 1 to 128/512 characters".to_string(),
        ));
    }
    Ok(())
}

fn collect_rows<T>(rows: impl Iterator<Item = rusqlite::Result<T>>) -> Result<Vec<T>> {
    let mut records = Vec::new();
    for row in rows {
        records.push(row?);
    }
    Ok(records)
}

impl SystemService {
    pub fn get_session(&self, id: &str) -> Result<Option<SessionRecord>> {
        let conn = self.connect()?;
        conn.query_row(
            &format!("{SESSION_SELECT} WHERE id = ?"),
            params![id],
            row_to_session,
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn list_sessions(&self, request: &ListSessions) -> Result<Vec<SessionRecord>> {
        validate_list_sessions(request)?;
        let conn = self.connect()?;
        let limit = i64::from(request.limit.unwrap_or(100).min(1000));
        let mut clauses: Vec<&str> = Vec::new();
        let mut values: Vec<SqlValue> = Vec::new();
        if let Some(kind) = &request.kind {
            clauses.push("kind = ?");
            values.push(SqlValue::Text(kind.clone()));
        }
        if let Some(status) = &request.status {
            clauses.push("status = ?");
            values.push(SqlValue::Text(status.clone()));
        }
        if let Some(updated_before) = request.updated_before {
            clauses.push("updated_at < ?");
            values.push(SqlValue::Integer(updated_before));
        }
        if let Some(updated_after) = request.updated_after {
            clauses.push("updated_at > ?");
            values.push(SqlValue::Integer(updated_after));
        }
        if request.unscoped_only {
            clauses.push("scope_kind IS NULL AND scope_id IS NULL");
        }
        if let Some(scope) = &request.scope {
            clauses.push("scope_kind = ? AND scope_id = ?");
            values.push(SqlValue::Text(scope.kind.clone()));
            values.push(SqlValue::Text(scope.id.clone()));
        }
        if let Some(before) = &request.before {
            clauses.push("(updated_at < ? OR (updated_at = ? AND id > ?))");
            values.push(SqlValue::Integer(before.updated_at));
            values.push(SqlValue::Integer(before.updated_at));
            values.push(SqlValue::Text(before.session_id.clone()));
        }
        values.push(SqlValue::Integer(limit));

        let where_clause = if clauses.is_empty() {
            String::new()
        } else {
            format!(" WHERE {}", clauses.join(" AND "))
        };
        let sql = format!(
            "{SESSION_SELECT}{where_clause}
             ORDER BY updated_at DESC, id ASC LIMIT ?"
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(params_from_iter(values), row_to_session)?;
        collect_rows(rows)
    }

    pub fn list_session_inputs(&self, session_id: &str) -> Result<Vec<SessionInputRecord>> {
        self.list_session_input_window(session_id, None, None, false)
    }

    pub fn list_session_input_window(
        &self,
        session_id: &str,
        status: Option<&str>,
        limit: Option<i64>,
        transcript_inputs_only: bool,
    ) -> Result<Vec<SessionInputRecord>> {
        if status.is_some_and(|value| {
            !matches!(
                value,
                "admitted"
                    | "control_pending"
                    | "promoted"
                    | "completed"
                    | "failed"
                    | "cancelled"
                    | "rejected"
            )
        }) {
            return Err(SystemServiceError::InvalidInput(
                "invalid session input status".to_string(),
            ));
        }
        if limit.is_some_and(|value| !(1..=1000).contains(&value)) {
            return Err(SystemServiceError::InvalidInput(
                "session input limit must be between 1 and 1000".to_string(),
            ));
        }
        let conn = self.connect()?;
        // Promotion writes these canonical identities atomically with the input state.
        // The existing idempotency index avoids scanning the session's whole history.
        let materialized_filter = if transcript_inputs_only {
            " AND NOT EXISTS (
                SELECT 1 FROM event_log AS revision JOIN session_turn AS historical ON historical.primary_input_id=session_input.id
                WHERE revision.event_type='session.history.revised' AND revision.scope_session_id=session_input.session_id
                AND historical.created_at BETWEEN json_extract(revision.payload_json,'$.fromTurnCreatedAt') AND json_extract(revision.payload_json,'$.throughTurnCreatedAt')
              ) AND NOT EXISTS (
                SELECT 1 FROM session_message AS message
                WHERE message.session_id = session_input.session_id
                  AND message.idempotency_key IN (
                    'session.input.promoted:' || session_input.id,
                    'session.steer.promoted:' || session_input.id
                  )
                  AND message.input_id = session_input.id
                  AND message.role = session_input.input_type
              ) AND NOT (intent='follow_up' AND (
                EXISTS (SELECT 1 FROM session_turn_control AS control
                  WHERE control.input_id=session_input.id AND control.status='pending') OR EXISTS (
                  SELECT 1 FROM session_turn AS queued
                  WHERE queued.primary_input_id=session_input.id
                    AND (queued.state='queued' OR (queued.state='cancelled' AND queued.current_attempt_id IS NULL
                      AND NOT EXISTS (SELECT 1 FROM session_turn_control AS delivered WHERE delivered.input_id=session_input.id)))
                )
              ))"
        } else {
            ""
        };
        let select = "SELECT id, session_id, principal_id, idempotency_key, input_type,
                             content_json, origin_json, intent, run_control_policy,
                             expected_turn_id, status, created_at, updated_at
                      FROM session_input";
        let mut inputs = match (status, limit) {
            (None, None) => {
                let mut stmt = conn.prepare(&format!(
                    "{select} WHERE session_id = ?{materialized_filter} ORDER BY created_at ASC, id ASC"
                ))?;
                let rows = stmt.query_map(params![session_id], row_to_session_input)?;
                collect_rows(rows)?
            }
            (Some(input_status), None) => {
                let mut stmt = conn.prepare(&format!(
                    "{select} WHERE session_id = ? AND status = ?{materialized_filter}
                     ORDER BY created_at ASC, id ASC"
                ))?;
                let rows =
                    stmt.query_map(params![session_id, input_status], row_to_session_input)?;
                collect_rows(rows)?
            }
            (None, Some(window_limit)) => {
                let mut stmt = conn.prepare(&format!(
                    "{select} WHERE session_id = ?{materialized_filter}
                     ORDER BY created_at DESC, id DESC LIMIT ?"
                ))?;
                let rows =
                    stmt.query_map(params![session_id, window_limit], row_to_session_input)?;
                collect_rows(rows)?
            }
            (Some(input_status), Some(window_limit)) => {
                let mut stmt = conn.prepare(&format!(
                    "{select} WHERE session_id = ? AND status = ?{materialized_filter}
                     ORDER BY created_at DESC, id DESC LIMIT ?"
                ))?;
                let rows = stmt.query_map(
                    params![session_id, input_status, window_limit],
                    row_to_session_input,
                )?;
                collect_rows(rows)?
            }
        };
        if limit.is_some() {
            inputs.reverse();
        }
        Ok(inputs)
    }
}
