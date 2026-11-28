use super::{
    image, record_resource_provenance_tx, resource_input_evidence_json,
    validate_resource_input_evidence_tx,
};
use crate::{
    ImagePreparationMode, IngestResource, ListResourceProvenance, PrepareImageResource,
    PreparedImageResource, RecordResourceProvenance, ResourceInputEvidence,
    ResourceProvenanceCause, ResourceRecord, Result, SystemService, SystemServiceError,
};
use rusqlite::{params, OptionalExtension};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::Read;

pub(super) const POLICY: &str = "image-4096-jpeg85-triangle-preserve4m-20261013";

pub(super) fn normalization_key(source: &ResourceInputEvidence) -> String {
    crate::util::digest_json(&serde_json::json!({
        "source": resource_input_evidence_json(source), "policy": POLICY
    }))
}

impl SystemService {
    pub fn prepare_image_resource(
        &self,
        request: &PrepareImageResource,
    ) -> Result<PreparedImageResource> {
        let source = &request.resource;
        if source.kind != "image"
            || source.size_bytes <= 0
            || source.size_bytes > image::MAX_INPUT_BYTES as i64
        {
            return Err(SystemServiceError::InvalidInput(
                "image resource exceeds input policy".into(),
            ));
        }
        let original = {
            let mut conn = self.connect()?;
            let tx = crate::db::begin_read_transaction(&mut conn)?;
            validate_resource_input_evidence_tx(&tx, source)?
        };
        // Hash the actual file before trusting either a cached derivative or its metadata.
        let bytes = self.read_verified_image_bytes(source)?;
        let key = normalization_key(source);
        if request.mode == ImagePreparationMode::Normalize {
            let cached = self.list_resource_provenance(&ListResourceProvenance {
                resource_id: None,
                cause_kind: Some("image_normalization".into()),
                cause_id: Some(key.clone()),
                limit: Some(1),
            })?;
            if let Some(cached) = cached.first() {
                if cached.input_resources != [source.clone()] {
                    return Err(SystemServiceError::Invariant(
                        "image cache input evidence changed".into(),
                    ));
                }
                let mut conn = self.connect()?;
                let tx = crate::db::begin_read_transaction(&mut conn)?;
                let resource = validate_resource_input_evidence_tx(&tx, &cached.resource)?;
                drop(tx);
                self.verify_image_bytes_streaming(&cached.resource)?;
                let width = resource.width.and_then(|v| u32::try_from(v).ok());
                let height = resource.height.and_then(|v| u32::try_from(v).ok());
                if let (Some(width), Some(height)) = (width, height) {
                    return Ok(PreparedImageResource {
                        resource,
                        width,
                        height,
                        transformed: true,
                    });
                }
                return Err(SystemServiceError::Invariant(
                    "image cache dimensions missing".into(),
                ));
            }
        }
        let prepared = image::prepare(
            &bytes,
            source.media_type.as_deref().unwrap_or(""),
            request.mode == ImagePreparationMode::Preserve,
        )?;
        if !prepared.transformed {
            return Ok(PreparedImageResource {
                resource: original,
                width: prepared.width,
                height: prepared.height,
                transformed: false,
            });
        }
        let resource = self.ingest_resource(&IngestResource {
            id: None,
            logical_path: None,
            content: prepared.bytes,
            media_type: Some(prepared.media_type.into()),
            kind: Some("image".into()),
            origin: Some("system".into()),
            label: None,
            source: None,
            metadata: Some(serde_json::json!({ "normalizationKey": key, "policy": POLICY })),
            width: Some(i64::from(prepared.width)),
            height: Some(i64::from(prepared.height)),
            duration_ms: None,
            expected_sha256: None,
        })?;
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        record_resource_provenance_tx(
            &tx,
            &RecordResourceProvenance {
                resource: evidence(&resource),
                cause: ResourceProvenanceCause::ImageNormalization {
                    normalization_key: key,
                    policy: POLICY.into(),
                },
                input_resources: vec![source.clone()],
            },
            crate::util::now_ms(),
        )?;
        tx.commit()?;
        Ok(PreparedImageResource {
            resource,
            width: prepared.width,
            height: prepared.height,
            transformed: true,
        })
    }

    fn open_verified_image_file(&self, evidence: &ResourceInputEvidence) -> Result<(File, u64)> {
        if evidence.size_bytes <= 0 || evidence.size_bytes > image::MAX_INPUT_BYTES as i64 {
            return Err(SystemServiceError::InvalidInput(
                "image resource exceeds input policy".into(),
            ));
        }
        let conn = self.connect()?;
        let mut stmt = conn.prepare_cached(
            "SELECT absolute_path, size_bytes, sha256, state FROM resource WHERE id = ?",
        )?;
        let stored = stmt
            .query_row(params![evidence.resource_id], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                ))
            })
            .optional()?;
        let Some((absolute_path, size_bytes, sha256, state)) = stored else {
            return Err(SystemServiceError::NotFound("image resource".into()));
        };
        if state != "available" {
            return Err(SystemServiceError::InvalidInput(format!(
                "resource is not available: {} ({state})",
                evidence.resource_id
            )));
        }
        if sha256 != evidence.sha256 {
            return Err(SystemServiceError::Sha256Mismatch {
                logical_path: evidence.resource_id.clone(),
                expected: evidence.sha256.clone(),
                actual: sha256,
            });
        }
        if size_bytes != evidence.size_bytes {
            return Err(SystemServiceError::Invariant(
                "image content size changed".into(),
            ));
        }
        let expected_size = evidence.size_bytes as u64;
        let file = File::open(absolute_path)?;
        let actual_size = file.metadata()?.len();
        if actual_size != expected_size {
            return Err(SystemServiceError::Invariant(
                "image content size changed".into(),
            ));
        }
        Ok((file, expected_size))
    }

    fn read_verified_image_bytes(&self, evidence: &ResourceInputEvidence) -> Result<Vec<u8>> {
        let (mut file, expected_size) = self.open_verified_image_file(evidence)?;
        let mut bytes = Vec::with_capacity(expected_size as usize);
        file.read_to_end(&mut bytes)?;
        if bytes.len() as u64 != expected_size || crate::util::hex_sha256(&bytes) != evidence.sha256
        {
            return Err(SystemServiceError::Invariant(
                "image content hash changed".into(),
            ));
        }
        Ok(bytes)
    }

    fn verify_image_bytes_streaming(&self, evidence: &ResourceInputEvidence) -> Result<()> {
        let (mut file, expected_size) = self.open_verified_image_file(evidence)?;
        let mut hasher = Sha256::new();
        let mut buf = [0u8; 64 * 1024];
        let mut total = 0u64;
        loop {
            let read = file.read(&mut buf)?;
            if read == 0 {
                break;
            }
            total += read as u64;
            if total > expected_size {
                return Err(SystemServiceError::Invariant(
                    "image content size changed".into(),
                ));
            }
            hasher.update(&buf[..read]);
        }
        let digest = format!("{:x}", hasher.finalize());
        if total != expected_size || digest != evidence.sha256 {
            return Err(SystemServiceError::Invariant(
                "image content hash changed".into(),
            ));
        }
        Ok(())
    }
}

fn evidence(resource: &ResourceRecord) -> ResourceInputEvidence {
    ResourceInputEvidence {
        resource_id: resource.id.clone(),
        sha256: resource.sha256.clone(),
        size_bytes: resource.size_bytes,
        kind: resource.kind.clone(),
        media_type: resource.media_type.clone(),
    }
}

#[cfg(test)]
mod tests;
