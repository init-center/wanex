use super::json::json_from_column;
use crate::MediaGenerationOperationRecord;

pub(crate) fn row_to_media_generation_operation(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<MediaGenerationOperationRecord> {
    let session_id: Option<String> = row.get(4)?;
    let turn_id: Option<String> = row.get(5)?;
    let source_message_id: Option<String> = row.get(6)?;
    let tool_execution_id: Option<String> = row.get(7)?;
    let tool_call_id: Option<String> = row.get(8)?;
    let conversation = match (
        session_id,
        turn_id,
        source_message_id,
        tool_execution_id,
        tool_call_id,
    ) {
        (None, None, None, None, None) => None,
        (
            Some(session_id),
            Some(turn_id),
            Some(source_message_id),
            Some(tool_execution_id),
            Some(tool_call_id),
        ) => Some(crate::MediaGenerationConversationRelation {
            session_id,
            turn_id,
            source_message_id,
            tool_execution_id,
            tool_call_id,
        }),
        _ => {
            return Err(rusqlite::Error::FromSqlConversionFailure(
                4,
                rusqlite::types::Type::Text,
                "partial media generation conversation relation".into(),
            ));
        }
    };
    let binding_json: String = row.get(10)?;
    let checkpoint_json: Option<String> = row.get(13)?;
    let last_poll_error_json: Option<String> = row.get(17)?;
    let references_json: String = row.get(18)?;
    let resource_ids_json: String = row.get(19)?;
    let progress_json: Option<String> = row.get(20)?;
    let error_json: Option<String> = row.get(21)?;
    Ok(MediaGenerationOperationRecord {
        id: row.get(0)?,
        job_id: row.get(1)?,
        principal_id: row.get(2)?,
        idempotency_key: row.get(3)?,
        conversation,
        state: row.get(9)?,
        binding: json_from_column(&binding_json, 10)?,
        dispatch_attempt: row.get(11)?,
        external_operation_id: row.get(12)?,
        provider_checkpoint: checkpoint_json
            .map(|raw| json_from_column(&raw, 13))
            .transpose()?,
        poll_count: row.get(14)?,
        consecutive_poll_failures: row.get(15)?,
        next_poll_at: row.get(16)?,
        last_poll_error: last_poll_error_json
            .map(|raw| json_from_column(&raw, 17))
            .transpose()?,
        output_references: json_from_column(&references_json, 18)?,
        output_resource_ids: json_from_column(&resource_ids_json, 19)?,
        progress: progress_json
            .map(|raw| json_from_column(&raw, 20))
            .transpose()?,
        error: error_json
            .map(|raw| json_from_column(&raw, 21))
            .transpose()?,
        cancel_requested_at: row.get(22)?,
        cancel_reason: row.get(23)?,
        created_at: row.get(24)?,
        updated_at: row.get(25)?,
        finished_at: row.get(26)?,
    })
}
