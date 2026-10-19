use super::{
    repository::{
        append_plugin_event_tx, collect_manifests, get_manifest_by_id_tx,
        get_manifest_by_plugin_tx, PLUGIN_SELECT,
    },
    validation::{
        validate_existing_manifest, validate_manifest_state, validate_optional_manifest_state,
        validate_plugin_capability, validate_put_manifest,
    },
};
use crate::{
    rows::row_to_plugin_manifest, GetPluginManifest, ListPluginManifests, PluginManifestRecord,
    PutPluginManifest, Result, SystemService, SystemServiceError, UpdatePluginManifestState,
};
use rusqlite::{params, OptionalExtension, Transaction};
use uuid::Uuid;

pub(super) fn put_plugin_manifest_tx(
    tx: &Transaction<'_>,
    request: &PutPluginManifest,
    now: i64,
) -> Result<PluginManifestRecord> {
    if let Some(idempotency_key) = &request.idempotency_key {
        let existing = tx
            .query_row(
                &format!("{PLUGIN_SELECT} WHERE idempotency_key = ?"),
                params![idempotency_key],
                row_to_plugin_manifest,
            )
            .optional()?;
        if let Some(record) = existing {
            validate_existing_manifest(&record, request)?;
            return Ok(record);
        }
    }
    if let Some(record) = get_manifest_by_plugin_tx(tx, &request.plugin_id, Some(&request.version))?
    {
        validate_existing_manifest(&record, request)?;
        return Ok(record);
    }

    let id = request
        .id
        .clone()
        .unwrap_or_else(|| format!("plug_{}", Uuid::now_v7()));
    let entry_json = request
        .entry
        .as_ref()
        .map(serde_json::to_string)
        .transpose()?;
    let capabilities_json = serde_json::to_string(&request.capabilities)?;
    let metadata_json = request
        .metadata
        .as_ref()
        .map(serde_json::to_string)
        .transpose()?;
    tx.execute(
        "INSERT INTO plugin_manifest (
            id, plugin_id, version, name, entry_json, capabilities_json,
            state, metadata_json, idempotency_key, created_at, updated_at, disabled_at
         ) VALUES (?, ?, ?, ?, ?, ?, 'registered', ?, ?, ?, ?, NULL)",
        params![
            id,
            request.plugin_id,
            request.version,
            request.name,
            entry_json,
            capabilities_json,
            metadata_json,
            request.idempotency_key,
            now,
            now
        ],
    )?;
    append_plugin_event_tx(
        tx,
        "plugin.manifest.registered",
        &serde_json::json!({
            "pluginId": request.plugin_id,
            "version": request.version,
            "capabilities": request.capabilities
        }),
        now,
    )?;
    get_manifest_by_plugin_tx(tx, &request.plugin_id, Some(&request.version))?.ok_or_else(|| {
        SystemServiceError::Invariant(format!(
            "plugin manifest insert missing: {}@{}",
            request.plugin_id, request.version
        ))
    })
}

impl SystemService {
    pub fn put_plugin_manifest(&self, request: &PutPluginManifest) -> Result<PluginManifestRecord> {
        validate_put_manifest(request)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        let record = put_plugin_manifest_tx(&tx, request, now)?;
        tx.commit()?;
        Ok(record)
    }

    pub fn get_plugin_manifest(
        &self,
        request: &GetPluginManifest,
    ) -> Result<Option<PluginManifestRecord>> {
        if request.plugin_id.is_empty() || request.version.as_deref() == Some("") {
            return Err(SystemServiceError::Invariant(
                "plugin id/version must not be empty".to_string(),
            ));
        }
        let conn = self.connect()?;
        if let Some(version) = &request.version {
            return conn
                .query_row(
                    &format!("{PLUGIN_SELECT} WHERE plugin_id = ? AND version = ?"),
                    params![request.plugin_id, version],
                    row_to_plugin_manifest,
                )
                .optional()
                .map_err(Into::into);
        }
        conn.query_row(
            &format!(
                "{PLUGIN_SELECT}
                 WHERE plugin_id = ?
                 ORDER BY created_at DESC, id ASC
                 LIMIT 1"
            ),
            params![request.plugin_id],
            row_to_plugin_manifest,
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn list_plugin_manifests(
        &self,
        request: &ListPluginManifests,
    ) -> Result<Vec<PluginManifestRecord>> {
        validate_optional_manifest_state(request.state.as_deref())?;
        if let Some(capability) = &request.capability {
            validate_plugin_capability(capability)?;
        }
        let conn = self.connect()?;
        let limit = request.limit.unwrap_or(100).clamp(1, 1000);
        let mut manifests = if let Some(state) = &request.state {
            let mut stmt = conn.prepare(&format!(
                "{PLUGIN_SELECT}
                 WHERE state = ?
                 ORDER BY updated_at DESC, id ASC
                 LIMIT ?"
            ))?;
            let records =
                collect_manifests(stmt.query_map(params![state, limit], row_to_plugin_manifest)?)?;
            records
        } else {
            let mut stmt = conn.prepare(&format!(
                "{PLUGIN_SELECT}
                 ORDER BY updated_at DESC, id ASC
                 LIMIT ?"
            ))?;
            let records =
                collect_manifests(stmt.query_map(params![limit], row_to_plugin_manifest)?)?;
            records
        };
        if let Some(capability) = &request.capability {
            manifests
                .retain(|manifest| manifest.capabilities.iter().any(|item| item == capability));
        }
        Ok(manifests)
    }

    pub fn update_plugin_manifest_state(
        &self,
        request: &UpdatePluginManifestState,
    ) -> Result<PluginManifestRecord> {
        validate_manifest_state(&request.state)?;
        if request.plugin_id.is_empty() || request.version.is_empty() {
            return Err(SystemServiceError::Invariant(
                "plugin id/version must not be empty".to_string(),
            ));
        }
        let now = crate::util::now_ms();
        let disabled_at = if request.state == "disabled" {
            Some(now)
        } else {
            None
        };
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        let existing =
            get_manifest_by_plugin_tx(&tx, &request.plugin_id, Some(request.version.as_str()))?
                .ok_or_else(|| {
                    SystemServiceError::Invariant(format!(
                        "plugin manifest does not exist: {}",
                        request.plugin_id
                    ))
                })?;
        tx.execute(
            "UPDATE plugin_manifest
             SET state = ?, updated_at = ?, disabled_at = ?
             WHERE id = ?",
            params![request.state, now, disabled_at, existing.id],
        )?;
        append_plugin_event_tx(
            &tx,
            "plugin.manifest.state_updated",
            &serde_json::json!({
                "pluginId": existing.plugin_id,
                "version": existing.version,
                "fromState": existing.state,
                "toState": request.state
            }),
            now,
        )?;
        let record = get_manifest_by_id_tx(&tx, &existing.id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!(
                "plugin manifest update missing: {}",
                existing.id
            ))
        })?;
        tx.commit()?;
        Ok(record)
    }
}
