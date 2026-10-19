use super::json::json_from_column;
use crate::{
    ChannelBindingRecord, ChannelDeliveryRecord, ChannelInboundEventRecord, ChannelProjectionRecord,
};

pub(crate) fn row_to_channel_binding(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ChannelBindingRecord> {
    let metadata_json: Option<String> = row.get(8)?;
    let metadata = metadata_json
        .map(|raw| json_from_column(&raw, 8))
        .transpose()?;
    Ok(ChannelBindingRecord {
        id: row.get(0)?,
        connector_id: row.get(1)?,
        channel_kind: row.get(2)?,
        channel_id: row.get(3)?,
        external_identity_id: row.get(4)?,
        principal_id: row.get(5)?,
        display_name: row.get(6)?,
        state: row.get(7)?,
        metadata,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
        revoked_at: row.get(11)?,
    })
}

pub(crate) fn row_to_channel_inbound_event(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ChannelInboundEventRecord> {
    let payload_json: String = row.get(8)?;
    let metadata_json: Option<String> = row.get(10)?;
    let payload = json_from_column(&payload_json, 8)?;
    let metadata = metadata_json
        .map(|raw| json_from_column(&raw, 10))
        .transpose()?;
    Ok(ChannelInboundEventRecord {
        id: row.get(0)?,
        connector_id: row.get(1)?,
        channel_kind: row.get(2)?,
        channel_id: row.get(3)?,
        external_event_id: row.get(4)?,
        external_thread_id: row.get(5)?,
        sender_external_identity_id: row.get(6)?,
        principal_id: row.get(7)?,
        payload,
        state: row.get(9)?,
        metadata,
        received_at: row.get(11)?,
        created_at: row.get(12)?,
        updated_at: row.get(13)?,
    })
}

pub(crate) fn row_to_channel_delivery(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ChannelDeliveryRecord> {
    let payload_json: String = row.get(7)?;
    let metadata_json: Option<String> = row.get(9)?;
    let payload = json_from_column(&payload_json, 7)?;
    let metadata = metadata_json
        .map(|raw| json_from_column(&raw, 9))
        .transpose()?;
    Ok(ChannelDeliveryRecord {
        id: row.get(0)?,
        connector_id: row.get(1)?,
        channel_kind: row.get(2)?,
        channel_id: row.get(3)?,
        target_external_identity_id: row.get(4)?,
        external_thread_id: row.get(5)?,
        principal_id: row.get(6)?,
        payload,
        state: row.get(8)?,
        metadata,
        scheduler_job_id: row.get(10)?,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
        finished_at: row.get(13)?,
    })
}

pub(crate) fn row_to_channel_projection(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ChannelProjectionRecord> {
    let target_json: String = row.get(6)?;
    let metadata_json: Option<String> = row.get(7)?;
    let target = json_from_column(&target_json, 6)?;
    let metadata = metadata_json
        .map(|raw| json_from_column(&raw, 7))
        .transpose()?;
    Ok(ChannelProjectionRecord {
        id: row.get(0)?,
        inbound_event_id: row.get(1)?,
        target_kind: row.get(2)?,
        target_id: row.get(3)?,
        target_job_id: row.get(4)?,
        state: row.get(5)?,
        target,
        metadata,
        idempotency_key: row.get(8)?,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
    })
}
