use super::json::json_from_column;
use crate::SchedulerJobRecord;

pub(crate) fn row_to_scheduler_job(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<SchedulerJobRecord> {
    let payload_json: String = row.get(5)?;
    let retry_policy_json: String = row.get(12)?;
    let result_json: Option<String> = row.get(18)?;
    let last_error_json: Option<String> = row.get(19)?;
    let payload = json_from_column(&payload_json, 5)?;
    let retry_policy = json_from_column(&retry_policy_json, 12)?;
    let result = result_json
        .map(|raw| json_from_column(&raw, 18))
        .transpose()?;
    let last_error = last_error_json
        .map(|raw| json_from_column(&raw, 19))
        .transpose()?;
    Ok(SchedulerJobRecord {
        id: row.get(0)?,
        kind: row.get(1)?,
        queue: row.get(2)?,
        state: row.get(3)?,
        principal_id: row.get(4)?,
        payload,
        scheduled_at: row.get(6)?,
        not_before: row.get(7)?,
        priority: row.get(8)?,
        concurrency_key: row.get(9)?,
        attempt: row.get(10)?,
        max_attempts: row.get(11)?,
        retry_policy,
        idempotency_key: row.get(13)?,
        budget_grant_id: row.get(14)?,
        lease_owner: row.get(15)?,
        lease_token: row.get(16)?,
        lease_expires_at: row.get(17)?,
        result,
        last_error,
        created_at: row.get(20)?,
        updated_at: row.get(21)?,
        finished_at: row.get(22)?,
    })
}
