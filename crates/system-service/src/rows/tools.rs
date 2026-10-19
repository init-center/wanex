use super::json::json_from_column;
use crate::{ToolExecutionAttemptRecord, ToolExecutionRecord};

pub(crate) fn row_to_tool_execution(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ToolExecutionRecord> {
    let input_json: String = row.get(8)?;
    let descriptor_json: String = row.get(9)?;
    let permission_json: String = row.get(10)?;
    let recovery_json: Option<String> = row.get(17)?;
    let content_json: Option<String> = row.get(18)?;
    let error_json: Option<String> = row.get(21)?;
    let activity_json: Option<String> = row.get(25)?;
    Ok(ToolExecutionRecord {
        id: row.get(0)?,
        session_id: row.get(1)?,
        turn_id: row.get(2)?,
        input_id: row.get(3)?,
        source_message_id: row.get(4)?,
        principal_id: row.get(5)?,
        tool_call_id: row.get(6)?,
        tool_name: row.get(7)?,
        input: json_from_column(&input_json, 8)?,
        descriptor: json_from_column(&descriptor_json, 9)?,
        permission: json_from_column(&permission_json, 10)?,
        activity: activity_json
            .map(|raw| json_from_column(&raw, 25))
            .transpose()?,
        state: row.get(11)?,
        current_invocation_attempt_id: row.get(12)?,
        attempt_count: row.get(13)?,
        idempotency_key: row.get(14)?,
        approval_revision: row.get(15)?,
        recovery_revision: row.get(16)?,
        recovery: recovery_json
            .map(|raw| json_from_column(&raw, 17))
            .transpose()?,
        content: content_json
            .map(|raw| json_from_column(&raw, 18))
            .transpose()?,
        content_digest: row.get(19)?,
        is_error: row.get(20)?,
        error: error_json
            .map(|raw| json_from_column(&raw, 21))
            .transpose()?,
        created_at: row.get(22)?,
        finished_at: row.get(23)?,
        updated_at: row.get(24)?,
    })
}

pub(crate) fn row_to_tool_activity(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<crate::ToolActivityRecord> {
    let activity_json: Option<String> = row.get(6)?;
    Ok(crate::ToolActivityRecord {
        session_id: row.get(0)?,
        turn_id: row.get(1)?,
        source_message_id: row.get(2)?,
        tool_call_id: row.get(3)?,
        tool_name: row.get(4)?,
        state: row.get(5)?,
        activity: activity_json
            .map(|raw| json_from_column(&raw, 6))
            .transpose()?,
        updated_at: row.get(7)?,
    })
}

pub(crate) fn row_to_tool_execution_attempt(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ToolExecutionAttemptRecord> {
    let error_json: Option<String> = row.get(7)?;
    Ok(ToolExecutionAttemptRecord {
        id: row.get(0)?,
        execution_id: row.get(1)?,
        session_attempt_id: row.get(2)?,
        job_id: row.get(3)?,
        worker_id: row.get(4)?,
        attempt_number: row.get(5)?,
        state: row.get(6)?,
        error: error_json
            .map(|raw| json_from_column(&raw, 7))
            .transpose()?,
        started_at: row.get(8)?,
        updated_at: row.get(9)?,
        finished_at: row.get(10)?,
    })
}
