use super::catalog::{
    get_resource_by_logical_path_tx, validate_resource_kind, validate_resource_origin,
    RESOURCE_SELECT,
};
use crate::{
    event_store::append_event_tx, rows::row_to_resource, EventScope, FileRecord, IngestResource,
    ResourceContentChunk, ResourceRecord, Result, SystemService, SystemServiceError,
};
use rusqlite::{params, OptionalExtension};
use serde_json::json;
use std::{
    fs::{self, File, OpenOptions},
    io::{ErrorKind, Read, Seek, SeekFrom, Write},
};
use uuid::Uuid;

const MAX_RESOURCE_CONTENT_CHUNK_BYTES: u64 = 1024 * 1024;

fn write_immutable_resource_bytes(
    absolute_path: &std::path::Path,
    content: &[u8],
    expected_sha256: &str,
) -> Result<bool> {
    if let Some(parent) = absolute_path.parent() {
        fs::create_dir_all(parent)?;
    }
    let created = match OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(absolute_path)
    {
        Ok(mut file) => {
            file.write_all(content)?;
            file.sync_all()?;
            crate::util::sync_parent_dir(absolute_path)?;
            true
        }
        Err(error) if error.kind() == ErrorKind::AlreadyExists => {
            let existing = fs::read(absolute_path)?;
            let actual_sha256 = crate::util::hex_sha256(&existing);
            if actual_sha256 != expected_sha256 {
                return Err(SystemServiceError::Sha256Mismatch {
                    logical_path: absolute_path.to_string_lossy().into_owned(),
                    expected: expected_sha256.to_string(),
                    actual: actual_sha256,
                });
            }
            false
        }
        Err(error) => return Err(error.into()),
    };
    Ok(created)
}

fn get_resource_identity_conflict(
    conn: &rusqlite::Connection,
    resource_id: &str,
    logical_path: &str,
) -> Result<Option<ResourceRecord>> {
    let mut stmt = conn.prepare_cached(&format!(
        "{RESOURCE_SELECT} WHERE id = ? OR logical_path = ? LIMIT 1"
    ))?;
    stmt.query_row(params![resource_id, logical_path], row_to_resource)
        .optional()
        .map_err(Into::into)
}

fn validate_ingest_resource(request: &IngestResource) -> Result<()> {
    if request.content.is_empty() {
        return Err(SystemServiceError::Invariant(
            "resource content must not be empty".to_string(),
        ));
    }
    if let Some(width) = request.width {
        if width < 0 {
            return Err(SystemServiceError::Invariant(
                "resource width must be non-negative".to_string(),
            ));
        }
    }
    if let Some(height) = request.height {
        if height < 0 {
            return Err(SystemServiceError::Invariant(
                "resource height must be non-negative".to_string(),
            ));
        }
    }
    if let Some(duration_ms) = request.duration_ms {
        if duration_ms < 0 {
            return Err(SystemServiceError::Invariant(
                "resource duration_ms must be non-negative".to_string(),
            ));
        }
    }
    Ok(())
}

fn default_resource_logical_path(kind: &str, snapshot_digest: &str) -> String {
    format!("resources/{kind}/{snapshot_digest}")
}

impl SystemService {
    pub fn write_atomic_file(
        &self,
        logical_path: &str,
        content: &[u8],
        expected_sha256: Option<&str>,
    ) -> Result<FileRecord> {
        crate::util::validate_logical_path(logical_path)?;

        let sha256 = crate::util::hex_sha256(content);
        if let Some(expected) = expected_sha256 {
            if expected != sha256 {
                return Err(SystemServiceError::Sha256Mismatch {
                    logical_path: logical_path.to_string(),
                    expected: expected.to_string(),
                    actual: sha256,
                });
            }
        }

        let absolute_path = self.root_dir.join("files").join(logical_path);
        if let Some(parent) = absolute_path.parent() {
            fs::create_dir_all(parent)?;
        }

        let resource_id = crate::util::resource_id_for_path(logical_path);
        let lock_path = self
            .root_dir
            .join("locks")
            .join("resource-write")
            .join(format!("{resource_id}.lock"));
        let prepared = crate::atomic_file::prepare_replacement(&absolute_path, content)?;
        let _path_lock = crate::atomic_file::acquire_path_write_lock(&lock_path)?;
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        let existing = get_resource_identity_conflict(&tx, &resource_id, logical_path)?;
        if existing.is_some_and(|resource| resource.id != resource_id) {
            return Err(SystemServiceError::Conflict(
                "cannot replace an immutable resource".into(),
            ));
        }
        let updated_at = crate::util::now_ms();
        let record = FileRecord {
            resource_id: resource_id.clone(),
            logical_path: logical_path.to_string(),
            absolute_path: absolute_path.clone(),
            size_bytes: content.len() as u64,
            sha256: sha256.clone(),
            updated_at,
        };

        tx.execute(
            "INSERT INTO resource (
                id, logical_path, absolute_path, kind, origin, media_type, label,
                size_bytes, sha256, state, created_at, updated_at
             ) VALUES (?, ?, ?, 'file', 'system', NULL, NULL, ?, ?, 'available', ?, ?)
             ON CONFLICT(logical_path) DO UPDATE SET
               absolute_path = excluded.absolute_path,
               kind = excluded.kind,
               origin = excluded.origin,
               size_bytes = excluded.size_bytes,
               sha256 = excluded.sha256,
               state = 'available',
               updated_at = excluded.updated_at",
            params![
                resource_id,
                record.logical_path,
                record.absolute_path.to_string_lossy(),
                record.size_bytes as i64,
                record.sha256,
                updated_at,
                updated_at,
            ],
        )?;
        // Commit the staged file after the DB upsert succeeds (prepared.commit already
        // fsyncs the temp file and parent directory) so SQLite validation/constraint
        // failures never overwrite destination bytes on disk.
        prepared.commit()?;
        tx.commit()?;

        Ok(record)
    }

    pub fn ingest_resource(&self, request: &IngestResource) -> Result<ResourceRecord> {
        validate_ingest_resource(request)?;
        let sha256 = crate::util::hex_sha256(&request.content);
        if let Some(expected) = &request.expected_sha256 {
            if expected != &sha256 {
                return Err(SystemServiceError::Sha256Mismatch {
                    logical_path: request
                        .logical_path
                        .clone()
                        .unwrap_or_else(|| "resource".to_string()),
                    expected: expected.clone(),
                    actual: sha256,
                });
            }
        }

        let kind = request.kind.as_deref().unwrap_or("artifact");
        let origin = request.origin.as_deref().unwrap_or("system");
        validate_resource_kind(kind)?;
        validate_resource_origin(origin)?;
        let source = request.source.clone();
        let snapshot_digest = crate::util::digest_json(&json!({
            "sha256": &sha256,
            "kind": kind,
            "origin": origin,
            "mediaType": request.media_type,
            "label": request.label,
            "source": source,
            "metadata": request.metadata,
            "width": request.width,
            "height": request.height,
            "durationMs": request.duration_ms,
        }));
        let logical_path = request
            .logical_path
            .clone()
            .unwrap_or_else(|| default_resource_logical_path(kind, &snapshot_digest));
        crate::util::validate_logical_path(&logical_path)?;
        let resource_id = request
            .id
            .clone()
            .unwrap_or_else(|| format!("res_{snapshot_digest}"));
        let now = crate::util::now_ms();
        let metadata_json = request
            .metadata
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let matches_existing = |existing: &ResourceRecord| -> bool {
            existing.id == resource_id
                && existing.logical_path == logical_path
                && existing.sha256 == sha256
                && existing.size_bytes == request.content.len() as i64
                && existing.kind == kind
                && existing.origin == origin
                && existing.state == "available"
                && existing.media_type == request.media_type
                && existing.label == request.label
                && existing.source == source
                && existing.metadata == request.metadata
                && existing.width == request.width
                && existing.height == request.height
                && existing.duration_ms == request.duration_ms
        };
        let mut conn = self.connect()?;
        if let Some(existing) = get_resource_identity_conflict(&conn, &resource_id, &logical_path)?
        {
            if !matches_existing(&existing) {
                return Err(SystemServiceError::Invariant(format!(
                    "resource snapshots are immutable: id={resource_id}, logical_path={logical_path}"
                )));
            }
            return Ok(existing);
        }
        // Write and fsync immutable resource bytes outside SQLite's write lock.
        let absolute_path = self.root_dir.join("files").join(&logical_path);
        let created_file =
            write_immutable_resource_bytes(&absolute_path, &request.content, &sha256)?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        if let Some(existing) = get_resource_identity_conflict(&tx, &resource_id, &logical_path)? {
            if !matches_existing(&existing) {
                drop(tx);
                if created_file {
                    let _ = fs::remove_file(&absolute_path);
                }
                return Err(SystemServiceError::Invariant(format!(
                    "resource snapshots are immutable: id={resource_id}, logical_path={logical_path}"
                )));
            }
            return Ok(existing);
        }
        tx.execute(
            "INSERT INTO resource (
                id, logical_path, absolute_path, kind, origin, media_type, label,
                size_bytes, sha256, state, source_provider, provider_file_id,
                provider_operation_id, source_url, source_expires_at, metadata_json,
                width, height, duration_ms, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'available', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                resource_id,
                logical_path,
                absolute_path.to_string_lossy(),
                kind,
                origin,
                request.media_type,
                request.label,
                request.content.len() as i64,
                sha256,
                source.as_ref().and_then(|source| source.provider.as_ref()),
                source
                    .as_ref()
                    .and_then(|source| source.provider_file_id.as_ref()),
                source
                    .as_ref()
                    .and_then(|source| source.provider_operation_id.as_ref()),
                source
                    .as_ref()
                    .and_then(|source| source.source_url.as_ref()),
                source.as_ref().and_then(|source| source.source_expires_at),
                metadata_json,
                request.width,
                request.height,
                request.duration_ms,
                now,
                now,
            ],
        )?;
        let record = get_resource_by_logical_path_tx(&tx, &logical_path)?;
        append_event_tx(
            &tx,
            &format!("evt_{}", Uuid::now_v7()),
            "resource.ingested",
            &EventScope {
                resource_id: Some(record.id.clone()),
                ..EventScope::default()
            },
            &serde_json::json!({
                "resourceId": record.id,
                "logicalPath": record.logical_path,
                "kind": record.kind,
                "origin": record.origin,
                "mediaType": record.media_type,
                "sizeBytes": record.size_bytes,
                "sha256": record.sha256,
                "updatedAt": now
            }),
            now,
        )?;
        tx.commit()?;
        Ok(record)
    }

    pub fn read_resource_content(
        &self,
        resource_id: &str,
        expected_sha256: &str,
        offset: u64,
        limit: u64,
    ) -> Result<Option<ResourceContentChunk>> {
        if resource_id.is_empty() {
            return Err(SystemServiceError::InvalidInput(
                "resource id must not be empty".to_string(),
            ));
        }
        if expected_sha256.len() != 64 {
            return Err(SystemServiceError::InvalidInput(
                "resource expected_sha256 must contain 64 characters".to_string(),
            ));
        }
        if !(1..=MAX_RESOURCE_CONTENT_CHUNK_BYTES).contains(&limit) {
            return Err(SystemServiceError::InvalidInput(format!(
                "resource content limit must be between 1 and {MAX_RESOURCE_CONTENT_CHUNK_BYTES}"
            )));
        }
        let conn = self.connect()?;
        let stored = conn
            .query_row(
                "SELECT absolute_path, size_bytes, sha256, state FROM resource WHERE id = ?",
                params![resource_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, String>(3)?,
                    ))
                },
            )
            .optional()?;
        let Some((absolute_path, size_bytes, sha256, state)) = stored else {
            return Ok(None);
        };
        if state != "available" {
            return Err(SystemServiceError::InvalidInput(format!(
                "resource is not available: {resource_id} ({state})"
            )));
        }
        if sha256 != expected_sha256 {
            return Err(SystemServiceError::Sha256Mismatch {
                logical_path: resource_id.to_string(),
                expected: expected_sha256.to_string(),
                actual: sha256,
            });
        }
        let size_bytes = u64::try_from(size_bytes).map_err(|_| {
            SystemServiceError::Invariant(format!("resource has a negative size: {resource_id}"))
        })?;
        if offset > size_bytes {
            return Err(SystemServiceError::InvalidInput(format!(
                "resource content offset {offset} exceeds size {size_bytes}"
            )));
        }
        let mut file = File::open(absolute_path)?;
        let actual_size = file.metadata()?.len();
        if actual_size != size_bytes {
            return Err(SystemServiceError::Invariant(format!(
                "resource file size changed: {resource_id} expected {size_bytes}, got {actual_size}"
            )));
        }
        file.seek(SeekFrom::Start(offset))?;
        let read_length = std::cmp::min(limit, size_bytes - offset) as usize;
        let mut content = vec![0; read_length];
        file.read_exact(&mut content)?;
        Ok(Some(ResourceContentChunk {
            resource_id: resource_id.to_string(),
            sha256: expected_sha256.to_string(),
            total_size_bytes: size_bytes,
            offset,
            content,
            eof: offset + read_length as u64 == size_bytes,
        }))
    }
}
