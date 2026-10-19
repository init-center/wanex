use super::json::json_from_column;
use crate::ProviderInvocationRecord;

pub(crate) fn row_to_provider_invocation(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ProviderInvocationRecord> {
    let error_json: Option<String> = row.get(14)?;
    Ok(ProviderInvocationRecord {
        id: row.get(0)?,
        session_id: row.get(1)?,
        turn_id: row.get(2)?,
        attempt_id: row.get(3)?,
        input_id: row.get(4)?,
        job_id: row.get(5)?,
        step: row.get(6)?,
        invocation_number: row.get(7)?,
        execution_binding_digest: row.get(8)?,
        request_digest: row.get(9)?,
        input_resources: json_from_column(&row.get::<_, String>(18)?, 18)?,
        response_checkpoint: row
            .get::<_, Option<String>>(19)?
            .map(|raw| json_from_column(&raw, 19))
            .transpose()?,
        response_digest: row.get(20)?,
        state: row.get(10)?,
        output_observed: row.get(11)?,
        provider_request_id: row.get(12)?,
        assistant_message_id: row.get(13)?,
        error: error_json
            .map(|raw| json_from_column(&raw, 14))
            .transpose()?,
        started_at: row.get(15)?,
        updated_at: row.get(16)?,
        finished_at: row.get(17)?,
    })
}
