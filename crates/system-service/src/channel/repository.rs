use crate::{
    event_store::append_event_tx,
    rows::{
        row_to_channel_binding, row_to_channel_delivery, row_to_channel_inbound_event,
        row_to_channel_projection, row_to_scheduler_job,
    },
    scheduler::JOB_SELECT,
    ChannelBindingRecord, ChannelDeliveryRecord, ChannelInboundEventRecord,
    ChannelProjectionRecord, EventScope, Result, SchedulerJobRecord, SystemServiceError,
};
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

pub(super) const CHANNEL_BINDING_SELECT: &str = "SELECT
    id, connector_id, channel_kind, channel_id, external_identity_id,
    principal_id, display_name, state, metadata_json,
    created_at, updated_at, revoked_at
 FROM channel_binding";

pub(super) const CHANNEL_INBOUND_EVENT_SELECT: &str = "SELECT
    id, connector_id, channel_kind, channel_id, external_event_id,
    external_thread_id, sender_external_identity_id, principal_id,
    payload_json, state, metadata_json, received_at, created_at, updated_at
 FROM channel_inbound_event";

pub(super) const CHANNEL_DELIVERY_SELECT: &str = "SELECT
    id, connector_id, channel_kind, channel_id, target_external_identity_id,
    external_thread_id, principal_id, payload_json, state, metadata_json,
    scheduler_job_id, created_at, updated_at, finished_at
 FROM channel_delivery";

pub(super) const CHANNEL_PROJECTION_SELECT: &str = "SELECT
    id, inbound_event_id, target_kind, target_id, target_job_id,
    state, target_json, metadata_json, idempotency_key, created_at, updated_at
 FROM channel_projection";

pub(super) fn get_channel_binding_by_id_tx(
    tx: &rusqlite::Transaction<'_>,
    id: &str,
) -> Result<Option<ChannelBindingRecord>> {
    tx.query_row(
        &format!("{CHANNEL_BINDING_SELECT} WHERE id = ?"),
        params![id],
        row_to_channel_binding,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_channel_binding_by_external_tx(
    tx: &rusqlite::Transaction<'_>,
    connector_id: &str,
    channel_id: &str,
    external_identity_id: &str,
) -> Result<Option<ChannelBindingRecord>> {
    tx.query_row(
        &format!(
            "{CHANNEL_BINDING_SELECT}
             WHERE connector_id = ? AND channel_id = ? AND external_identity_id = ?"
        ),
        params![connector_id, channel_id, external_identity_id],
        row_to_channel_binding,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_active_channel_binding_principal_tx(
    tx: &rusqlite::Transaction<'_>,
    connector_id: &str,
    channel_id: &str,
    external_identity_id: &str,
) -> Result<Option<String>> {
    tx.query_row(
        "SELECT principal_id
         FROM channel_binding
         WHERE connector_id = ?
           AND channel_id = ?
           AND external_identity_id = ?
           AND state = 'active'
         ORDER BY updated_at DESC, id ASC
         LIMIT 1",
        params![connector_id, channel_id, external_identity_id],
        |row| row.get(0),
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_channel_inbound_event_by_id_tx(
    tx: &rusqlite::Transaction<'_>,
    id: &str,
) -> Result<Option<ChannelInboundEventRecord>> {
    tx.query_row(
        &format!("{CHANNEL_INBOUND_EVENT_SELECT} WHERE id = ?"),
        params![id],
        row_to_channel_inbound_event,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_channel_inbound_event_by_external_tx(
    tx: &rusqlite::Transaction<'_>,
    connector_id: &str,
    channel_id: &str,
    external_event_id: &str,
) -> Result<Option<ChannelInboundEventRecord>> {
    tx.query_row(
        &format!(
            "{CHANNEL_INBOUND_EVENT_SELECT}
             WHERE connector_id = ? AND channel_id = ? AND external_event_id = ?"
        ),
        params![connector_id, channel_id, external_event_id],
        row_to_channel_inbound_event,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_channel_delivery_by_id_tx(
    tx: &rusqlite::Transaction<'_>,
    id: &str,
) -> Result<Option<ChannelDeliveryRecord>> {
    tx.query_row(
        &format!("{CHANNEL_DELIVERY_SELECT} WHERE id = ?"),
        params![id],
        row_to_channel_delivery,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_channel_projection_by_id_tx(
    tx: &rusqlite::Transaction<'_>,
    id: &str,
) -> Result<Option<ChannelProjectionRecord>> {
    tx.query_row(
        &format!("{CHANNEL_PROJECTION_SELECT} WHERE id = ?"),
        params![id],
        row_to_channel_projection,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_channel_projection_by_inbound_kind_tx(
    tx: &rusqlite::Transaction<'_>,
    inbound_event_id: &str,
    target_kind: &str,
) -> Result<Option<ChannelProjectionRecord>> {
    tx.query_row(
        &format!(
            "{CHANNEL_PROJECTION_SELECT}
             WHERE inbound_event_id = ? AND target_kind = ?"
        ),
        params![inbound_event_id, target_kind],
        row_to_channel_projection,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_scheduler_job_by_id_tx(
    tx: &rusqlite::Transaction<'_>,
    job_id: &str,
) -> Result<SchedulerJobRecord> {
    tx.query_row(
        &format!("{JOB_SELECT} WHERE id = ?"),
        params![job_id],
        row_to_scheduler_job,
    )
    .optional()?
    .ok_or_else(|| SystemServiceError::Invariant(format!("scheduler job not found: {job_id}")))
}

pub(super) fn collect_channel_bindings(
    rows: impl Iterator<Item = rusqlite::Result<ChannelBindingRecord>>,
) -> Result<Vec<ChannelBindingRecord>> {
    let mut records = Vec::new();
    for row in rows {
        records.push(row?);
    }
    Ok(records)
}

pub(super) fn collect_channel_inbound_events(
    rows: impl Iterator<Item = rusqlite::Result<ChannelInboundEventRecord>>,
) -> Result<Vec<ChannelInboundEventRecord>> {
    let mut records = Vec::new();
    for row in rows {
        records.push(row?);
    }
    Ok(records)
}

pub(super) fn collect_channel_projections(
    rows: impl Iterator<Item = rusqlite::Result<ChannelProjectionRecord>>,
) -> Result<Vec<ChannelProjectionRecord>> {
    let mut records = Vec::new();
    for row in rows {
        records.push(row?);
    }
    Ok(records)
}

pub(super) fn append_channel_event_tx(
    tx: &rusqlite::Transaction<'_>,
    event_type: &str,
    payload: &serde_json::Value,
    occurred_at: i64,
) -> Result<()> {
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        event_type,
        &EventScope::default(),
        payload,
        occurred_at,
    )
}
