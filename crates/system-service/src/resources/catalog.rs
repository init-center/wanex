use crate::{
    rows::row_to_resource, ListResources, ResourceRecord, Result, SystemService, SystemServiceError,
};
use rusqlite::{params, OptionalExtension};

pub(super) const RESOURCE_SELECT: &str = "SELECT
    id, logical_path, kind, origin, state, media_type, label, size_bytes,
    sha256, source_provider, provider_file_id, provider_operation_id,
    source_url, source_expires_at, metadata_json, width, height, duration_ms,
    created_at, updated_at
 FROM resource";

pub(crate) fn get_resource_tx(
    tx: &rusqlite::Transaction<'_>,
    resource_id: &str,
) -> Result<ResourceRecord> {
    tx.query_row(
        &format!("{RESOURCE_SELECT} WHERE id = ?"),
        params![resource_id],
        row_to_resource,
    )
    .optional()?
    .ok_or_else(|| {
        SystemServiceError::Invariant(format!(
            "resource not found after durable publication: {resource_id}"
        ))
    })
}

pub(super) fn validate_resource_kind(kind: &str) -> Result<()> {
    match kind {
        "file" | "image" | "video" | "audio" | "document" | "artifact" | "log" | "patch"
        | "url" => Ok(()),
        _ => Err(SystemServiceError::Invariant(format!(
            "invalid resource kind: {kind}"
        ))),
    }
}

pub(super) fn validate_resource_origin(origin: &str) -> Result<()> {
    match origin {
        "user_upload" | "model_output" | "tool_output" | "provider_file" | "remote_url"
        | "system" => Ok(()),
        _ => Err(SystemServiceError::Invariant(format!(
            "invalid resource origin: {origin}"
        ))),
    }
}

fn validate_resource_state(state: &str) -> Result<()> {
    match state {
        "pending" | "fetching" | "available" | "failed" | "expired" | "deleted" => Ok(()),
        _ => Err(SystemServiceError::Invariant(format!(
            "invalid resource state: {state}"
        ))),
    }
}

pub(super) fn get_resource_by_logical_path_tx(
    tx: &rusqlite::Transaction<'_>,
    logical_path: &str,
) -> Result<ResourceRecord> {
    tx.query_row(
        &format!("{RESOURCE_SELECT} WHERE logical_path = ?"),
        params![logical_path],
        row_to_resource,
    )
    .map_err(Into::into)
}

fn collect_resources(
    rows: impl Iterator<Item = rusqlite::Result<ResourceRecord>>,
) -> Result<Vec<ResourceRecord>> {
    let mut records = Vec::new();
    for row in rows {
        records.push(row?);
    }
    Ok(records)
}

impl SystemService {
    pub fn get_resource(&self, resource_id: &str) -> Result<Option<ResourceRecord>> {
        if resource_id.is_empty() {
            return Err(SystemServiceError::Invariant(
                "resource id must not be empty".to_string(),
            ));
        }
        let conn = self.connect()?;
        conn.query_row(
            &format!("{RESOURCE_SELECT} WHERE id = ?"),
            params![resource_id],
            row_to_resource,
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn list_resources(&self, request: &ListResources) -> Result<Vec<ResourceRecord>> {
        let limit = request.limit.unwrap_or(100).clamp(1, 1_000);
        if let Some(kind) = &request.kind {
            validate_resource_kind(kind)?;
        }
        if let Some(origin) = &request.origin {
            validate_resource_origin(origin)?;
        }
        if let Some(state) = &request.state {
            validate_resource_state(state)?;
        }
        let conn = self.connect()?;
        match (&request.kind, &request.origin, &request.state) {
            (Some(kind), Some(origin), Some(state)) => {
                let mut stmt = conn.prepare(&format!(
                    "{RESOURCE_SELECT}
                     WHERE kind = ? AND origin = ? AND state = ?
                     ORDER BY updated_at DESC, id ASC
                     LIMIT ?"
                ))?;
                let records = collect_resources(
                    stmt.query_map(params![kind, origin, state, limit], row_to_resource)?,
                )?;
                Ok(records)
            }
            (Some(kind), None, Some(state)) => {
                let mut stmt = conn.prepare(&format!(
                    "{RESOURCE_SELECT}
                     WHERE kind = ? AND state = ?
                     ORDER BY updated_at DESC, id ASC
                     LIMIT ?"
                ))?;
                let records = collect_resources(
                    stmt.query_map(params![kind, state, limit], row_to_resource)?,
                )?;
                Ok(records)
            }
            (None, Some(origin), Some(state)) => {
                let mut stmt = conn.prepare(&format!(
                    "{RESOURCE_SELECT}
                     WHERE origin = ? AND state = ?
                     ORDER BY updated_at DESC, id ASC
                     LIMIT ?"
                ))?;
                let records = collect_resources(
                    stmt.query_map(params![origin, state, limit], row_to_resource)?,
                )?;
                Ok(records)
            }
            (Some(kind), Some(origin), None) => {
                let mut stmt = conn.prepare(&format!(
                    "{RESOURCE_SELECT}
                     WHERE kind = ? AND origin = ?
                     ORDER BY updated_at DESC, id ASC
                     LIMIT ?"
                ))?;
                let records = collect_resources(
                    stmt.query_map(params![kind, origin, limit], row_to_resource)?,
                )?;
                Ok(records)
            }
            (Some(kind), None, None) => {
                let mut stmt = conn.prepare(&format!(
                    "{RESOURCE_SELECT}
                     WHERE kind = ?
                     ORDER BY updated_at DESC, id ASC
                     LIMIT ?"
                ))?;
                let records =
                    collect_resources(stmt.query_map(params![kind, limit], row_to_resource)?)?;
                Ok(records)
            }
            (None, Some(origin), None) => {
                let mut stmt = conn.prepare(&format!(
                    "{RESOURCE_SELECT}
                     WHERE origin = ?
                     ORDER BY updated_at DESC, id ASC
                     LIMIT ?"
                ))?;
                let records =
                    collect_resources(stmt.query_map(params![origin, limit], row_to_resource)?)?;
                Ok(records)
            }
            (None, None, Some(state)) => {
                let mut stmt = conn.prepare(&format!(
                    "{RESOURCE_SELECT}
                     WHERE state = ?
                     ORDER BY updated_at DESC, id ASC
                     LIMIT ?"
                ))?;
                let records =
                    collect_resources(stmt.query_map(params![state, limit], row_to_resource)?)?;
                Ok(records)
            }
            (None, None, None) => {
                let mut stmt = conn.prepare(&format!(
                    "{RESOURCE_SELECT}
                     ORDER BY updated_at DESC, id ASC
                     LIMIT ?"
                ))?;
                let records = collect_resources(stmt.query_map(params![limit], row_to_resource)?)?;
                Ok(records)
            }
        }
    }
}
