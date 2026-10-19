use crate::{
    rows::{row_to_tool_activity, row_to_tool_execution, row_to_tool_execution_attempt},
    GetToolExecutionByCall, ListToolActivities, ListToolExecutionAttempts, ListToolExecutions,
    Result, SystemService, SystemServiceError, ToolExecutionAttemptRecord, ToolExecutionRecord,
};
use rusqlite::{params, params_from_iter, OptionalExtension};
use std::collections::HashSet;

pub(super) const TOOL_EXECUTION_SELECT: &str = "SELECT id, session_id, turn_id, input_id,
    source_message_id, principal_id, tool_call_id, tool_name, input_json,
    descriptor_json, permission_json, state, current_invocation_attempt_id,
    attempt_count, idempotency_key, approval_revision, recovery_revision, recovery_json,
    content_json, content_digest, is_error, error_json,
    created_at, finished_at, updated_at, activity_json FROM tool_execution";

const TOOL_ATTEMPT_SELECT: &str = "SELECT id, execution_id,
    session_attempt_id, job_id, worker_id, attempt_number, state, error_json,
    started_at, updated_at, finished_at FROM tool_execution_attempt";

pub(super) fn json_sql_error(error: serde_json::Error) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(error))
}

pub(super) fn find_by_source_call_tx(
    tx: &rusqlite::Transaction<'_>,
    source_message_id: &str,
    tool_call_id: &str,
) -> Result<Option<ToolExecutionRecord>> {
    tx.query_row(
        &format!("{TOOL_EXECUTION_SELECT} WHERE source_message_id = ? AND tool_call_id = ?"),
        params![source_message_id, tool_call_id],
        row_to_tool_execution,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn find_by_idempotency_tx(
    tx: &rusqlite::Transaction<'_>,
    idempotency_key: &str,
) -> Result<Option<ToolExecutionRecord>> {
    tx.query_row(
        &format!("{TOOL_EXECUTION_SELECT} WHERE idempotency_key = ?"),
        params![idempotency_key],
        row_to_tool_execution,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_optional_tool_execution_tx(
    tx: &rusqlite::Transaction<'_>,
    execution_id: &str,
) -> Result<Option<ToolExecutionRecord>> {
    tx.query_row(
        &format!("{TOOL_EXECUTION_SELECT} WHERE id = ?"),
        params![execution_id],
        row_to_tool_execution,
    )
    .optional()
    .map_err(Into::into)
}

pub(crate) fn get_tool_execution_tx(
    tx: &rusqlite::Transaction<'_>,
    execution_id: &str,
) -> Result<ToolExecutionRecord> {
    get_optional_tool_execution_tx(tx, execution_id)?.ok_or_else(|| {
        SystemServiceError::Invariant(format!(
            "tool execution not found after write: {execution_id}"
        ))
    })
}

pub(crate) fn list_succeeded_tool_executions_by_name_tx(
    tx: &rusqlite::Transaction<'_>,
    turn_id: &str,
    tool_name: &str,
) -> Result<Vec<ToolExecutionRecord>> {
    let mut stmt = tx.prepare(&format!(
        "{TOOL_EXECUTION_SELECT}
         WHERE turn_id = ? AND tool_name = ? AND state = 'succeeded'
         ORDER BY finished_at ASC, id ASC LIMIT 2"
    ))?;
    let records = stmt
        .query_map(params![turn_id, tool_name], row_to_tool_execution)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(SystemServiceError::from)?;
    Ok(records)
}

pub(crate) fn get_tool_attempt_tx(
    tx: &rusqlite::Transaction<'_>,
    attempt_id: &str,
) -> Result<ToolExecutionAttemptRecord> {
    tx.query_row(
        &format!("{TOOL_ATTEMPT_SELECT} WHERE id = ?"),
        params![attempt_id],
        row_to_tool_execution_attempt,
    )
    .map_err(Into::into)
}

impl SystemService {
    pub fn get_tool_execution(&self, execution_id: &str) -> Result<Option<ToolExecutionRecord>> {
        let conn = self.connect()?;
        conn.query_row(
            &format!("{TOOL_EXECUTION_SELECT} WHERE id = ?"),
            params![execution_id],
            row_to_tool_execution,
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn get_tool_execution_by_call(
        &self,
        request: &GetToolExecutionByCall,
    ) -> Result<Option<ToolExecutionRecord>> {
        if request.turn_id.is_empty()
            || request.source_message_id.is_empty()
            || request.tool_call_id.is_empty()
        {
            return Err(SystemServiceError::InvalidInput(
                "tool execution call identity fields must not be empty".to_string(),
            ));
        }
        let conn = self.connect()?;
        conn.query_row(
            &format!(
                "{TOOL_EXECUTION_SELECT}
                 WHERE turn_id = ? AND source_message_id = ? AND tool_call_id = ?"
            ),
            params![
                request.turn_id,
                request.source_message_id,
                request.tool_call_id
            ],
            row_to_tool_execution,
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn list_tool_executions(
        &self,
        request: &ListToolExecutions,
    ) -> Result<Vec<ToolExecutionRecord>> {
        let conn = self.connect()?;
        let limit = request.limit.unwrap_or(100).clamp(1, 1000);
        let mut stmt = conn.prepare(&format!(
            "{TOOL_EXECUTION_SELECT}
             WHERE (?1 IS NULL OR session_id = ?1)
               AND (?2 IS NULL OR turn_id = ?2)
               AND (?3 IS NULL OR state = ?3)
             ORDER BY updated_at ASC, id ASC LIMIT ?4"
        ))?;
        let rows = stmt.query_map(
            params![request.session_id, request.turn_id, request.state, limit],
            row_to_tool_execution,
        )?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(Into::into)
    }

    pub fn list_tool_activities(
        &self,
        request: &ListToolActivities,
    ) -> Result<Vec<crate::ToolActivityRecord>> {
        let unique_ids = request.source_message_ids.iter().collect::<HashSet<_>>();
        if request.session_id.is_empty()
            || request.source_message_ids.is_empty()
            || request.source_message_ids.len() > 200
            || request.source_message_ids.iter().any(|id| id.is_empty())
            || unique_ids.len() != request.source_message_ids.len()
        {
            return Err(SystemServiceError::InvalidInput(
                "tool activity filter requires one session and 1 to 200 unique source message ids"
                    .to_string(),
            ));
        }
        let placeholders = std::iter::repeat_n("?", request.source_message_ids.len())
            .collect::<Vec<_>>()
            .join(", ");
        let query = format!(
            "SELECT session_id, turn_id, source_message_id, tool_call_id,
                    tool_name, state, activity_json, updated_at
             FROM tool_execution
             WHERE session_id = ? AND source_message_id IN ({placeholders})
             ORDER BY updated_at ASC, id ASC"
        );
        let conn = self.connect()?;
        let mut statement = conn.prepare(&query)?;
        let values = std::iter::once(request.session_id.as_str())
            .chain(request.source_message_ids.iter().map(String::as_str));
        let rows = statement.query_map(params_from_iter(values), row_to_tool_activity)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(Into::into)
    }

    pub fn list_tool_execution_attempts(
        &self,
        request: &ListToolExecutionAttempts,
    ) -> Result<Vec<ToolExecutionAttemptRecord>> {
        let conn = self.connect()?;
        let mut stmt = conn.prepare(&format!(
            "{TOOL_ATTEMPT_SELECT} WHERE execution_id = ?
             ORDER BY attempt_number ASC, id ASC"
        ))?;
        let rows = stmt.query_map(params![request.execution_id], row_to_tool_execution_attempt)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(Into::into)
    }
}
