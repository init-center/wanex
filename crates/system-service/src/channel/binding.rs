use super::{
    repository::{
        append_channel_event_tx, collect_channel_bindings, get_channel_binding_by_external_tx,
        get_channel_binding_by_id_tx, CHANNEL_BINDING_SELECT,
    },
    validation::{
        validate_existing_channel_binding, validate_optional_channel_binding_state,
        validate_optional_filter, validate_put_channel_binding,
    },
};
use crate::{
    connector::require_connector_capability_tx, rows::row_to_channel_binding, ChannelBindingRecord,
    ListChannelBindings, PutChannelBinding, Result, RevokeChannelBinding, SystemService,
    SystemServiceError,
};
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

impl SystemService {
    pub fn put_channel_binding(&self, request: &PutChannelBinding) -> Result<ChannelBindingRecord> {
        validate_put_channel_binding(request)?;
        let id = request
            .id
            .clone()
            .unwrap_or_else(|| format!("bind_{}", Uuid::now_v7()));
        let metadata_json = request
            .metadata
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        require_connector_capability_tx(&tx, &request.connector_id, "channel.connect")?;

        if let Some(idempotency_key) = &request.idempotency_key {
            let existing = tx
                .query_row(
                    &format!("{CHANNEL_BINDING_SELECT} WHERE idempotency_key = ?"),
                    params![idempotency_key],
                    row_to_channel_binding,
                )
                .optional()?;
            if let Some(record) = existing {
                validate_existing_channel_binding(&record, request)?;
                tx.commit()?;
                return Ok(record);
            }
        }

        if let Some(record) = get_channel_binding_by_external_tx(
            &tx,
            &request.connector_id,
            &request.channel_id,
            &request.external_identity_id,
        )? {
            validate_existing_channel_binding(&record, request)?;
            tx.commit()?;
            return Ok(record);
        }

        tx.execute(
            "INSERT INTO channel_binding (
                id, connector_id, channel_kind, channel_id, external_identity_id,
                principal_id, display_name, state, metadata_json, idempotency_key,
                created_at, updated_at, revoked_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, NULL)",
            params![
                id,
                request.connector_id,
                request.channel_kind,
                request.channel_id,
                request.external_identity_id,
                request.principal_id,
                request.display_name,
                metadata_json,
                request.idempotency_key,
                now,
                now
            ],
        )?;
        append_channel_event_tx(
            &tx,
            "channel.binding.put",
            &serde_json::json!({
                "connectorId": request.connector_id,
                "channelKind": request.channel_kind,
                "channelId": request.channel_id,
                "externalIdentityId": request.external_identity_id,
                "principalId": request.principal_id
            }),
            now,
        )?;
        let record = get_channel_binding_by_id_tx(&tx, &id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!("channel binding insert missing: {id}"))
        })?;
        tx.commit()?;
        Ok(record)
    }

    pub fn list_channel_bindings(
        &self,
        request: &ListChannelBindings,
    ) -> Result<Vec<ChannelBindingRecord>> {
        validate_optional_channel_binding_state(request.state.as_deref())?;
        validate_optional_filter("connector_id", request.connector_id.as_deref())?;
        validate_optional_filter("channel_kind", request.channel_kind.as_deref())?;
        validate_optional_filter("channel_id", request.channel_id.as_deref())?;
        validate_optional_filter("principal_id", request.principal_id.as_deref())?;
        validate_optional_filter(
            "external_identity_id",
            request.external_identity_id.as_deref(),
        )?;
        let conn = self.connect()?;
        let limit = request.limit.unwrap_or(100).clamp(1, 1000);
        let mut stmt = conn.prepare(&format!(
            "{CHANNEL_BINDING_SELECT}
             WHERE (?1 IS NULL OR connector_id = ?1)
               AND (?2 IS NULL OR channel_kind = ?2)
               AND (?3 IS NULL OR channel_id = ?3)
               AND (?4 IS NULL OR principal_id = ?4)
               AND (?5 IS NULL OR external_identity_id = ?5)
               AND (?6 IS NULL OR state = ?6)
             ORDER BY updated_at DESC, id ASC
             LIMIT ?7"
        ))?;
        let records = collect_channel_bindings(stmt.query_map(
            params![
                request.connector_id,
                request.channel_kind,
                request.channel_id,
                request.principal_id,
                request.external_identity_id,
                request.state,
                limit
            ],
            row_to_channel_binding,
        )?)?;
        Ok(records)
    }

    pub fn revoke_channel_binding(
        &self,
        request: &RevokeChannelBinding,
    ) -> Result<ChannelBindingRecord> {
        if request.binding_id.is_empty() {
            return Err(SystemServiceError::Invariant(
                "channel binding id must not be empty".to_string(),
            ));
        }
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let existing =
            get_channel_binding_by_id_tx(&tx, &request.binding_id)?.ok_or_else(|| {
                SystemServiceError::Invariant(format!(
                    "channel binding does not exist: {}",
                    request.binding_id
                ))
            })?;
        tx.execute(
            "UPDATE channel_binding
             SET state = 'revoked', updated_at = ?, revoked_at = ?
             WHERE id = ?",
            params![now, now, existing.id],
        )?;
        append_channel_event_tx(
            &tx,
            "channel.binding.revoked",
            &serde_json::json!({
                "bindingId": existing.id,
                "connectorId": existing.connector_id,
                "channelId": existing.channel_id,
                "externalIdentityId": existing.external_identity_id
            }),
            now,
        )?;
        let record = get_channel_binding_by_id_tx(&tx, &existing.id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!(
                "channel binding update missing: {}",
                existing.id
            ))
        })?;
        tx.commit()?;
        Ok(record)
    }
}
