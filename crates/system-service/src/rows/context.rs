use super::json::json_from_column;
use crate::ContextEpochRecord;

pub(crate) fn row_to_context_epoch(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ContextEpochRecord> {
    let policy_json: String = row.get(16)?;
    let model_endpoint_json: String = row.get(18)?;
    let usage_json: Option<String> = row.get(22)?;
    let error_json: Option<String> = row.get(23)?;
    Ok(ContextEpochRecord {
        id: row.get(0)?,
        session_id: row.get(1)?,
        job_id: row.get(2)?,
        state: row.get(3)?,
        generation_state: row.get(4)?,
        generation_attempt: row.get(5)?,
        max_provider_attempts: row.get(6)?,
        previous_epoch_id: row.get(7)?,
        previous_summary_digest: row.get(8)?,
        source_head_sequence: row.get(9)?,
        source_head_message_id: row.get(10)?,
        cut_sequence: row.get(11)?,
        cut_message_id: row.get(12)?,
        retained_from_sequence: row.get(13)?,
        retained_from_message_id: row.get(14)?,
        source_digest: row.get(15)?,
        policy: json_from_column(&policy_json, 16)?,
        policy_digest: row.get(17)?,
        model_endpoint: json_from_column(&model_endpoint_json, 18)?,
        request_digest: row.get(19)?,
        summary: row.get(20)?,
        summary_digest: row.get(21)?,
        usage: usage_json
            .map(|raw| json_from_column(&raw, 22))
            .transpose()?,
        error: error_json
            .map(|raw| json_from_column(&raw, 23))
            .transpose()?,
        token_estimate_before: row.get(24)?,
        token_estimate_after: row.get(25)?,
        token_savings: row.get(26)?,
        created_at: row.get(27)?,
        activated_at: row.get(28)?,
        finished_at: row.get(29)?,
        updated_at: row.get(30)?,
    })
}
