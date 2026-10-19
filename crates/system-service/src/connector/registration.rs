use super::{
    repository::{
        append_connector_event_tx, collect_connector_registrations,
        get_connector_registration_by_connector_tx, get_connector_registration_by_id_tx,
        CONNECTOR_REGISTRATION_SELECT,
    },
    validation::{
        validate_connector_registration_state, validate_existing_connector_registration,
        validate_non_empty, validate_optional_connector_registration_state,
        validate_optional_filter, validate_put_connector_registration,
    },
};
use crate::{
    plugin::get_manifest_by_plugin_tx, rows::row_to_connector_registration,
    ConnectorRegistrationRecord, ListConnectorRegistrations, PutConnectorRegistration, Result,
    SystemService, SystemServiceError, UpdateConnectorRegistrationState,
};
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

impl SystemService {
    pub fn put_connector_registration(
        &self,
        request: &PutConnectorRegistration,
    ) -> Result<ConnectorRegistrationRecord> {
        validate_put_connector_registration(request)?;
        let id = request
            .id
            .clone()
            .unwrap_or_else(|| format!("connreg_{}", Uuid::now_v7()));
        let metadata_json = request
            .metadata
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;

        if let Some(idempotency_key) = &request.idempotency_key {
            let existing = tx
                .query_row(
                    &format!("{CONNECTOR_REGISTRATION_SELECT} WHERE idempotency_key = ?"),
                    params![idempotency_key],
                    row_to_connector_registration,
                )
                .optional()?;
            if let Some(record) = existing {
                validate_existing_connector_registration(&record, request)?;
                tx.commit()?;
                return Ok(record);
            }
        }

        if let Some(record) =
            get_connector_registration_by_connector_tx(&tx, &request.connector_id)?
        {
            validate_existing_connector_registration(&record, request)?;
            tx.commit()?;
            return Ok(record);
        }

        let manifest =
            get_manifest_by_plugin_tx(&tx, &request.plugin_id, request.version.as_deref())?
                .ok_or_else(|| {
                    SystemServiceError::Invariant(format!(
                        "plugin manifest does not exist: {}",
                        request.plugin_id
                    ))
                })?;
        if manifest.state != "registered" {
            return Err(SystemServiceError::Invariant(
                "plugin manifest is disabled".to_string(),
            ));
        }

        tx.execute(
            "INSERT INTO connector_registration (
                id, connector_id, plugin_id, plugin_version, state, metadata_json,
                idempotency_key, created_at, updated_at, disabled_at
             ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, NULL)",
            params![
                id,
                request.connector_id,
                manifest.plugin_id,
                manifest.version,
                metadata_json,
                request.idempotency_key,
                now,
                now
            ],
        )?;
        append_connector_event_tx(
            &tx,
            "connector.registration.put",
            &serde_json::json!({
                "connectorId": request.connector_id,
                "pluginId": manifest.plugin_id,
                "pluginVersion": manifest.version
            }),
            now,
        )?;
        let record = get_connector_registration_by_connector_tx(&tx, &request.connector_id)?
            .ok_or_else(|| {
                SystemServiceError::Invariant(format!(
                    "connector registration insert missing: {}",
                    request.connector_id
                ))
            })?;
        tx.commit()?;
        Ok(record)
    }

    pub fn list_connector_registrations(
        &self,
        request: &ListConnectorRegistrations,
    ) -> Result<Vec<ConnectorRegistrationRecord>> {
        validate_optional_filter("connector_id", request.connector_id.as_deref())?;
        validate_optional_filter("plugin_id", request.plugin_id.as_deref())?;
        validate_optional_connector_registration_state(request.state.as_deref())?;
        let conn = self.connect()?;
        let limit = request.limit.unwrap_or(100).clamp(1, 1000);
        let mut stmt = conn.prepare(&format!(
            "{CONNECTOR_REGISTRATION_SELECT}
             WHERE (?1 IS NULL OR connector_id = ?1)
               AND (?2 IS NULL OR plugin_id = ?2)
               AND (?3 IS NULL OR state = ?3)
             ORDER BY updated_at DESC, id ASC
             LIMIT ?4"
        ))?;
        let records = collect_connector_registrations(stmt.query_map(
            params![
                request.connector_id,
                request.plugin_id,
                request.state,
                limit
            ],
            row_to_connector_registration,
        )?)?;
        Ok(records)
    }

    pub fn update_connector_registration_state(
        &self,
        request: &UpdateConnectorRegistrationState,
    ) -> Result<ConnectorRegistrationRecord> {
        validate_non_empty("connector_id", &request.connector_id)?;
        validate_connector_registration_state(&request.state)?;
        let now = crate::util::now_ms();
        let disabled_at = if request.state == "disabled" {
            Some(now)
        } else {
            None
        };
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let existing = get_connector_registration_by_connector_tx(&tx, &request.connector_id)?
            .ok_or_else(|| {
                SystemServiceError::Invariant(format!(
                    "connector registration does not exist: {}",
                    request.connector_id
                ))
            })?;
        tx.execute(
            "UPDATE connector_registration
             SET state = ?, updated_at = ?, disabled_at = ?
             WHERE id = ?",
            params![request.state, now, disabled_at, existing.id],
        )?;
        append_connector_event_tx(
            &tx,
            "connector.registration.state_updated",
            &serde_json::json!({
                "connectorId": existing.connector_id,
                "pluginId": existing.plugin_id,
                "pluginVersion": existing.plugin_version,
                "fromState": existing.state,
                "toState": request.state
            }),
            now,
        )?;
        let record = get_connector_registration_by_id_tx(&tx, &existing.id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!(
                "connector registration update missing: {}",
                existing.id
            ))
        })?;
        tx.commit()?;
        Ok(record)
    }
}
