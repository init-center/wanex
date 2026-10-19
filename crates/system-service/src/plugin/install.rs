use super::{
    manifest::put_plugin_manifest_tx,
    repository::{
        append_plugin_event_tx, collect_installs, get_install_by_id_tx, get_install_by_plugin_conn,
        get_install_by_plugin_tx, get_manifest_by_plugin_tx, PLUGIN_INSTALL_SELECT,
    },
    validation::{
        validate_existing_install, validate_install_state, validate_optional_install_state,
        validate_put_manifest, validate_put_plugin_install,
    },
};
use crate::{
    rows::row_to_plugin_install, ActivatePluginInstall, GetPluginInstall, ListPluginInstalls,
    PluginInstallActivation, PluginInstallRecord, PutPluginInstall, Result, SystemService,
    SystemServiceError, UpdatePluginInstallState,
};
use rusqlite::{params, OptionalExtension, Transaction};
use uuid::Uuid;

fn put_plugin_install_tx(
    tx: &Transaction<'_>,
    request: &PutPluginInstall,
    now: i64,
) -> Result<PluginInstallRecord> {
    if let Some(idempotency_key) = &request.idempotency_key {
        let existing = tx
            .query_row(
                &format!("{PLUGIN_INSTALL_SELECT} WHERE idempotency_key = ?"),
                params![idempotency_key],
                row_to_plugin_install,
            )
            .optional()?;
        if let Some(record) = existing {
            validate_existing_install(&record, request)?;
            return Ok(record);
        }
    }
    get_manifest_by_plugin_tx(tx, &request.plugin_id, Some(&request.version))?.ok_or_else(
        || {
            SystemServiceError::Invariant(format!(
                "plugin manifest does not exist: {}@{}",
                request.plugin_id, request.version
            ))
        },
    )?;
    if let Some(record) = get_install_by_plugin_tx(tx, &request.plugin_id, Some(&request.version))?
    {
        validate_existing_install(&record, request)?;
        return Ok(record);
    }

    disable_other_installed_plugin_versions_tx(tx, &request.plugin_id, &request.version, now)?;

    let id = request
        .id
        .clone()
        .unwrap_or_else(|| format!("pinst_{}", Uuid::now_v7()));
    let layout_json = serde_json::to_string(&request.layout)?;
    let trust_json = serde_json::to_string(&request.trust)?;
    let metadata_json = request
        .metadata
        .as_ref()
        .map(serde_json::to_string)
        .transpose()?;
    tx.execute(
        "INSERT INTO plugin_install (
            id, plugin_id, plugin_version, state, layout_json, trust_json,
            install_root_dir, metadata_json, idempotency_key,
            installed_at, updated_at, disabled_at, removed_at
         ) VALUES (?, ?, ?, 'installed', ?, ?, ?, ?, ?, ?, ?, NULL, NULL)",
        params![
            id,
            request.plugin_id,
            request.version,
            layout_json,
            trust_json,
            request.install_root_dir,
            metadata_json,
            request.idempotency_key,
            now,
            now
        ],
    )?;
    append_plugin_event_tx(
        tx,
        "plugin.install.recorded",
        &serde_json::json!({
            "pluginId": request.plugin_id,
            "version": request.version,
            "installRootDir": request.install_root_dir
        }),
        now,
    )?;
    get_install_by_plugin_tx(tx, &request.plugin_id, Some(&request.version))?.ok_or_else(|| {
        SystemServiceError::Invariant(format!(
            "plugin install insert missing: {}@{}",
            request.plugin_id, request.version
        ))
    })
}

fn disable_other_installed_plugin_versions_tx(
    tx: &Transaction<'_>,
    plugin_id: &str,
    selected_version: &str,
    now: i64,
) -> Result<()> {
    let superseded = {
        let mut statement = tx.prepare(&format!(
            "{PLUGIN_INSTALL_SELECT}
             WHERE plugin_id = ? AND plugin_version <> ? AND state = 'installed'
             ORDER BY installed_at ASC, id ASC"
        ))?;
        let records = collect_installs(
            statement.query_map(params![plugin_id, selected_version], row_to_plugin_install)?,
        )?;
        records
    };
    if superseded.is_empty() {
        return Ok(());
    }
    tx.execute(
        "UPDATE plugin_install
         SET state = 'disabled', updated_at = ?, disabled_at = ?, removed_at = NULL
         WHERE plugin_id = ? AND plugin_version <> ? AND state = 'installed'",
        params![now, now, plugin_id, selected_version],
    )?;
    for install in superseded {
        append_plugin_event_tx(
            tx,
            "plugin.install.state_updated",
            &serde_json::json!({
                "pluginId": install.plugin_id,
                "version": install.version,
                "fromState": "installed",
                "toState": "disabled",
                "reason": "superseded"
            }),
            now,
        )?;
    }
    Ok(())
}

impl SystemService {
    pub fn put_plugin_install(&self, request: &PutPluginInstall) -> Result<PluginInstallRecord> {
        validate_put_plugin_install(request)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        let record = put_plugin_install_tx(&tx, request, now)?;
        tx.commit()?;
        Ok(record)
    }

    pub fn activate_plugin_install(
        &self,
        request: &ActivatePluginInstall,
    ) -> Result<PluginInstallActivation> {
        validate_put_manifest(&request.manifest)?;
        validate_put_plugin_install(&request.install)?;
        if request.manifest.plugin_id != request.install.plugin_id
            || request.manifest.version != request.install.version
        {
            return Err(SystemServiceError::Invariant(
                "plugin activation manifest/install identity mismatch".to_string(),
            ));
        }
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        let manifest = put_plugin_manifest_tx(&tx, &request.manifest, now)?;
        let install = put_plugin_install_tx(&tx, &request.install, now)?;
        tx.commit()?;
        Ok(PluginInstallActivation { manifest, install })
    }

    pub fn get_plugin_install(
        &self,
        request: &GetPluginInstall,
    ) -> Result<Option<PluginInstallRecord>> {
        if request.plugin_id.is_empty() || request.version.as_deref() == Some("") {
            return Err(SystemServiceError::Invariant(
                "plugin install plugin id/version must not be empty".to_string(),
            ));
        }
        let conn = self.connect()?;
        get_install_by_plugin_conn(&conn, &request.plugin_id, request.version.as_deref())
    }

    pub fn list_plugin_installs(
        &self,
        request: &ListPluginInstalls,
    ) -> Result<Vec<PluginInstallRecord>> {
        validate_optional_install_state(request.state.as_deref())?;
        if request.plugin_id.as_deref() == Some("") {
            return Err(SystemServiceError::Invariant(
                "plugin install plugin id must not be empty".to_string(),
            ));
        }
        let conn = self.connect()?;
        let limit = request.limit.unwrap_or(100).clamp(1, 1000);
        let records = match (&request.plugin_id, &request.state) {
            (Some(plugin_id), Some(state)) => {
                let mut stmt = conn.prepare(&format!(
                    "{PLUGIN_INSTALL_SELECT}
                     WHERE plugin_id = ? AND state = ?
                     ORDER BY updated_at DESC, id ASC
                     LIMIT ?"
                ))?;
                let records = collect_installs(
                    stmt.query_map(params![plugin_id, state, limit], row_to_plugin_install)?,
                )?;
                records
            }
            (Some(plugin_id), None) => {
                let mut stmt = conn.prepare(&format!(
                    "{PLUGIN_INSTALL_SELECT}
                     WHERE plugin_id = ?
                     ORDER BY updated_at DESC, id ASC
                     LIMIT ?"
                ))?;
                let records = collect_installs(
                    stmt.query_map(params![plugin_id, limit], row_to_plugin_install)?,
                )?;
                records
            }
            (None, Some(state)) => {
                let mut stmt = conn.prepare(&format!(
                    "{PLUGIN_INSTALL_SELECT}
                     WHERE state = ?
                     ORDER BY updated_at DESC, id ASC
                     LIMIT ?"
                ))?;
                let records = collect_installs(
                    stmt.query_map(params![state, limit], row_to_plugin_install)?,
                )?;
                records
            }
            (None, None) => {
                let mut stmt = conn.prepare(&format!(
                    "{PLUGIN_INSTALL_SELECT}
                     ORDER BY updated_at DESC, id ASC
                     LIMIT ?"
                ))?;
                let records =
                    collect_installs(stmt.query_map(params![limit], row_to_plugin_install)?)?;
                records
            }
        };
        Ok(records)
    }

    pub fn update_plugin_install_state(
        &self,
        request: &UpdatePluginInstallState,
    ) -> Result<PluginInstallRecord> {
        validate_install_state(&request.expected_state)?;
        validate_install_state(&request.state)?;
        if request.plugin_id.is_empty() || request.version.is_empty() {
            return Err(SystemServiceError::Invariant(
                "plugin install plugin id/version must not be empty".to_string(),
            ));
        }
        let now = crate::util::now_ms();
        let (disabled_at, removed_at) = match request.state.as_str() {
            "installed" => (None, None),
            "disabled" => (Some(now), None),
            "removed" => (None, Some(now)),
            _ => unreachable!("validated plugin install state"),
        };
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        let existing =
            get_install_by_plugin_tx(&tx, &request.plugin_id, Some(request.version.as_str()))?
                .ok_or_else(|| {
                    SystemServiceError::Invariant(format!(
                        "plugin install does not exist: {}",
                        request.plugin_id
                    ))
                })?;
        if existing.state != request.expected_state {
            return Err(SystemServiceError::Invariant(format!(
                "plugin install state conflict: {}@{} expected {} but is {}",
                existing.plugin_id, existing.version, request.expected_state, existing.state
            )));
        }
        if existing.state == request.state {
            tx.commit()?;
            return Ok(existing);
        }
        if request.state == "installed" {
            disable_other_installed_plugin_versions_tx(
                &tx,
                &existing.plugin_id,
                &existing.version,
                now,
            )?;
        }
        tx.execute(
            "UPDATE plugin_install
             SET state = ?, updated_at = ?, disabled_at = ?, removed_at = ?
             WHERE id = ?",
            params![request.state, now, disabled_at, removed_at, existing.id],
        )?;
        append_plugin_event_tx(
            &tx,
            "plugin.install.state_updated",
            &serde_json::json!({
                "pluginId": existing.plugin_id,
                "version": existing.version,
                "fromState": existing.state,
                "toState": request.state
            }),
            now,
        )?;
        let record = get_install_by_id_tx(&tx, &existing.id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!("plugin install update missing: {}", existing.id))
        })?;
        tx.commit()?;
        Ok(record)
    }
}
