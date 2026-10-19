use super::json::json_from_column;
use crate::{ResourceRecord, ResourceSource};

pub(crate) fn row_to_resource(row: &rusqlite::Row<'_>) -> rusqlite::Result<ResourceRecord> {
    let metadata_json: Option<String> = row.get(14)?;
    let metadata = metadata_json
        .map(|raw| json_from_column(&raw, 14))
        .transpose()?;
    let source = ResourceSource {
        provider: row.get(9)?,
        provider_file_id: row.get(10)?,
        provider_operation_id: row.get(11)?,
        source_url: row.get(12)?,
        source_expires_at: row.get(13)?,
    };
    let source = if source.provider.is_none()
        && source.provider_file_id.is_none()
        && source.provider_operation_id.is_none()
        && source.source_url.is_none()
        && source.source_expires_at.is_none()
    {
        None
    } else {
        Some(source)
    };
    Ok(ResourceRecord {
        id: row.get(0)?,
        logical_path: row.get(1)?,
        kind: row.get(2)?,
        origin: row.get(3)?,
        state: row.get(4)?,
        media_type: row.get(5)?,
        label: row.get(6)?,
        size_bytes: row.get(7)?,
        sha256: row.get(8)?,
        source,
        metadata,
        width: row.get(15)?,
        height: row.get(16)?,
        duration_ms: row.get(17)?,
        created_at: row.get(18)?,
        updated_at: row.get(19)?,
    })
}
