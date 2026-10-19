use crate::{
    event_store::append_event_tx,
    rows::{row_to_plugin_install, row_to_plugin_manifest},
    EventScope, PluginInstallRecord, PluginManifestRecord, Result,
};
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

pub(super) const PLUGIN_SELECT: &str = "SELECT
    id, plugin_id, version, name, entry_json, capabilities_json,
    state, metadata_json, created_at, updated_at, disabled_at
 FROM plugin_manifest";

pub(super) const PLUGIN_INSTALL_SELECT: &str = "SELECT
    id, plugin_id, plugin_version, state, layout_json, trust_json,
    install_root_dir, metadata_json, installed_at, updated_at, disabled_at, removed_at
 FROM plugin_install";

pub(crate) fn get_manifest_by_plugin_tx(
    tx: &rusqlite::Transaction<'_>,
    plugin_id: &str,
    version: Option<&str>,
) -> Result<Option<PluginManifestRecord>> {
    if let Some(version) = version {
        return tx
            .query_row(
                &format!("{PLUGIN_SELECT} WHERE plugin_id = ? AND version = ?"),
                params![plugin_id, version],
                row_to_plugin_manifest,
            )
            .optional()
            .map_err(Into::into);
    }
    tx.query_row(
        &format!(
            "{PLUGIN_SELECT}
             WHERE plugin_id = ?
             ORDER BY created_at DESC, id ASC
             LIMIT 1"
        ),
        params![plugin_id],
        row_to_plugin_manifest,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_manifest_by_id_tx(
    tx: &rusqlite::Transaction<'_>,
    manifest_id: &str,
) -> Result<Option<PluginManifestRecord>> {
    tx.query_row(
        &format!("{PLUGIN_SELECT} WHERE id = ?"),
        params![manifest_id],
        row_to_plugin_manifest,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_install_by_plugin_tx(
    tx: &rusqlite::Transaction<'_>,
    plugin_id: &str,
    version: Option<&str>,
) -> Result<Option<PluginInstallRecord>> {
    if let Some(version) = version {
        return tx
            .query_row(
                &format!("{PLUGIN_INSTALL_SELECT} WHERE plugin_id = ? AND plugin_version = ?"),
                params![plugin_id, version],
                row_to_plugin_install,
            )
            .optional()
            .map_err(Into::into);
    }
    tx.query_row(
        &format!(
            "{PLUGIN_INSTALL_SELECT}
             WHERE plugin_id = ?
             ORDER BY installed_at DESC, id ASC
             LIMIT 1"
        ),
        params![plugin_id],
        row_to_plugin_install,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_install_by_plugin_conn(
    conn: &rusqlite::Connection,
    plugin_id: &str,
    version: Option<&str>,
) -> Result<Option<PluginInstallRecord>> {
    if let Some(version) = version {
        return conn
            .query_row(
                &format!("{PLUGIN_INSTALL_SELECT} WHERE plugin_id = ? AND plugin_version = ?"),
                params![plugin_id, version],
                row_to_plugin_install,
            )
            .optional()
            .map_err(Into::into);
    }
    conn.query_row(
        &format!(
            "{PLUGIN_INSTALL_SELECT}
             WHERE plugin_id = ?
             ORDER BY installed_at DESC, id ASC
             LIMIT 1"
        ),
        params![plugin_id],
        row_to_plugin_install,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_install_by_id_tx(
    tx: &rusqlite::Transaction<'_>,
    install_id: &str,
) -> Result<Option<PluginInstallRecord>> {
    tx.query_row(
        &format!("{PLUGIN_INSTALL_SELECT} WHERE id = ?"),
        params![install_id],
        row_to_plugin_install,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn collect_manifests(
    rows: impl Iterator<Item = rusqlite::Result<PluginManifestRecord>>,
) -> Result<Vec<PluginManifestRecord>> {
    let mut records = Vec::new();
    for row in rows {
        records.push(row?);
    }
    Ok(records)
}

pub(super) fn collect_installs(
    rows: impl Iterator<Item = rusqlite::Result<PluginInstallRecord>>,
) -> Result<Vec<PluginInstallRecord>> {
    let mut records = Vec::new();
    for row in rows {
        records.push(row?);
    }
    Ok(records)
}

pub(super) fn append_plugin_event_tx(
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
