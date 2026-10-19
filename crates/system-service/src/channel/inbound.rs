use super::{
    repository::{
        append_channel_event_tx, collect_channel_inbound_events,
        get_active_channel_binding_principal_tx, get_channel_inbound_event_by_external_tx,
        get_channel_inbound_event_by_id_tx, CHANNEL_INBOUND_EVENT_SELECT,
    },
    validation::{
        validate_channel_inbound_event_state, validate_ingest_channel_inbound_event,
        validate_optional_channel_inbound_event_state, validate_optional_filter,
    },
};
use crate::{
    connector::require_connector_capability_tx, rows::row_to_channel_inbound_event,
    ChannelInboundEventRecord, IngestChannelInboundEvent, ListChannelInboundEvents, Result,
    SystemService, SystemServiceError, UpdateChannelInboundEventState,
};
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

impl SystemService {
    pub fn ingest_channel_inbound_event(
        &self,
        request: &IngestChannelInboundEvent,
    ) -> Result<ChannelInboundEventRecord> {
        validate_ingest_channel_inbound_event(request)?;
        let id = request
            .id
            .clone()
            .unwrap_or_else(|| format!("chin_{}", Uuid::now_v7()));
        let payload_json = serde_json::to_string(&request.payload)?;
        let metadata_json = request
            .metadata
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let now = crate::util::now_ms();
        let received_at = request.received_at.unwrap_or(now);
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        require_connector_capability_tx(&tx, &request.connector_id, "channel.receive")?;

        if let Some(idempotency_key) = &request.idempotency_key {
            let existing = tx
                .query_row(
                    &format!("{CHANNEL_INBOUND_EVENT_SELECT} WHERE idempotency_key = ?"),
                    params![idempotency_key],
                    row_to_channel_inbound_event,
                )
                .optional()?;
            if let Some(record) = existing {
                tx.commit()?;
                return Ok(record);
            }
        }

        if let Some(record) = get_channel_inbound_event_by_external_tx(
            &tx,
            &request.connector_id,
            &request.channel_id,
            &request.external_event_id,
        )? {
            tx.commit()?;
            return Ok(record);
        }

        let principal_id = if request.principal_id.is_some() {
            request.principal_id.clone()
        } else {
            get_active_channel_binding_principal_tx(
                &tx,
                &request.connector_id,
                &request.channel_id,
                &request.sender_external_identity_id,
            )?
        };

        tx.execute(
            "INSERT INTO channel_inbound_event (
                id, connector_id, channel_kind, channel_id, external_event_id,
                external_thread_id, sender_external_identity_id, principal_id,
                payload_json, state, metadata_json, idempotency_key,
                received_at, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'received', ?, ?, ?, ?, ?)",
            params![
                id,
                request.connector_id,
                request.channel_kind,
                request.channel_id,
                request.external_event_id,
                request.external_thread_id,
                request.sender_external_identity_id,
                principal_id,
                payload_json,
                metadata_json,
                request.idempotency_key,
                received_at,
                now,
                now
            ],
        )?;
        append_channel_event_tx(
            &tx,
            "channel.inbound.received",
            &serde_json::json!({
                "eventId": id,
                "connectorId": request.connector_id,
                "channelKind": request.channel_kind,
                "channelId": request.channel_id,
                "externalEventId": request.external_event_id,
                "principalId": principal_id
            }),
            now,
        )?;
        let record = get_channel_inbound_event_by_id_tx(&tx, &id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!("channel inbound event insert missing: {id}"))
        })?;
        tx.commit()?;
        Ok(record)
    }

    pub fn list_channel_inbound_events(
        &self,
        request: &ListChannelInboundEvents,
    ) -> Result<Vec<ChannelInboundEventRecord>> {
        validate_optional_channel_inbound_event_state(request.state.as_deref())?;
        validate_optional_filter("connector_id", request.connector_id.as_deref())?;
        validate_optional_filter("channel_kind", request.channel_kind.as_deref())?;
        validate_optional_filter("channel_id", request.channel_id.as_deref())?;
        let conn = self.connect()?;
        let limit = request.limit.unwrap_or(100).clamp(1, 1000);
        let mut stmt = conn.prepare(&format!(
            "{CHANNEL_INBOUND_EVENT_SELECT}
             WHERE (?1 IS NULL OR connector_id = ?1)
               AND (?2 IS NULL OR channel_kind = ?2)
               AND (?3 IS NULL OR channel_id = ?3)
               AND (?4 IS NULL OR state = ?4)
               AND (?5 IS NULL OR received_at > ?5)
             ORDER BY received_at ASC, id ASC
             LIMIT ?6"
        ))?;
        let records = collect_channel_inbound_events(stmt.query_map(
            params![
                request.connector_id,
                request.channel_kind,
                request.channel_id,
                request.state,
                request.after_received_at,
                limit
            ],
            row_to_channel_inbound_event,
        )?)?;
        Ok(records)
    }

    pub fn update_channel_inbound_event_state(
        &self,
        request: &UpdateChannelInboundEventState,
    ) -> Result<ChannelInboundEventRecord> {
        validate_channel_inbound_event_state(&request.state)?;
        if request.event_id.is_empty() {
            return Err(SystemServiceError::Invariant(
                "channel inbound event id must not be empty".to_string(),
            ));
        }
        let metadata_json = request
            .metadata
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let existing =
            get_channel_inbound_event_by_id_tx(&tx, &request.event_id)?.ok_or_else(|| {
                SystemServiceError::Invariant(format!(
                    "channel inbound event does not exist: {}",
                    request.event_id
                ))
            })?;
        tx.execute(
            "UPDATE channel_inbound_event
             SET state = ?, metadata_json = COALESCE(?, metadata_json), updated_at = ?
             WHERE id = ?",
            params![request.state, metadata_json, now, existing.id],
        )?;
        append_channel_event_tx(
            &tx,
            "channel.inbound.state_updated",
            &serde_json::json!({
                "eventId": existing.id,
                "fromState": existing.state,
                "toState": request.state
            }),
            now,
        )?;
        let record = get_channel_inbound_event_by_id_tx(&tx, &existing.id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!(
                "channel inbound event update missing: {}",
                existing.id
            ))
        })?;
        tx.commit()?;
        Ok(record)
    }
}
