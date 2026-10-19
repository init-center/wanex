use super::json::json_from_column;
use crate::{PluginInstallRecord, PluginManifestRecord};

pub(crate) fn row_to_plugin_manifest(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<PluginManifestRecord> {
    let entry_json: Option<String> = row.get(4)?;
    let capabilities_json: String = row.get(5)?;
    let metadata_json: Option<String> = row.get(7)?;
    let entry = entry_json
        .map(|raw| json_from_column(&raw, 4))
        .transpose()?;
    let capabilities = json_from_column(&capabilities_json, 5)?;
    let metadata = metadata_json
        .map(|raw| json_from_column(&raw, 7))
        .transpose()?;
    Ok(PluginManifestRecord {
        id: row.get(0)?,
        plugin_id: row.get(1)?,
        version: row.get(2)?,
        name: row.get(3)?,
        entry,
        capabilities,
        state: row.get(6)?,
        metadata,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
        disabled_at: row.get(10)?,
    })
}

pub(crate) fn row_to_plugin_install(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<PluginInstallRecord> {
    let layout_json: String = row.get(4)?;
    let trust_json: String = row.get(5)?;
    let metadata_json: Option<String> = row.get(7)?;
    let layout = json_from_column(&layout_json, 4)?;
    let trust = json_from_column(&trust_json, 5)?;
    let metadata = metadata_json
        .map(|raw| json_from_column(&raw, 7))
        .transpose()?;
    Ok(PluginInstallRecord {
        id: row.get(0)?,
        plugin_id: row.get(1)?,
        version: row.get(2)?,
        state: row.get(3)?,
        layout,
        trust,
        install_root_dir: row.get(6)?,
        metadata,
        installed_at: row.get(8)?,
        updated_at: row.get(9)?,
        disabled_at: row.get(10)?,
        removed_at: row.get(11)?,
    })
}
