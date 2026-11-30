use crate::{Result, SystemServiceError};
use rusqlite::Connection;
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

pub(crate) fn current_schema_version(conn: &Connection) -> Result<i64> {
    conn.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_metadata",
        [],
        |row| row.get(0),
    )
    .map_err(Into::into)
}

pub(crate) fn validate_logical_path(logical_path: &str) -> Result<()> {
    let path = Path::new(logical_path);
    if logical_path.is_empty()
        || path.is_absolute()
        || path.components().any(|component| {
            matches!(
                component,
                std::path::Component::ParentDir
                    | std::path::Component::RootDir
                    | std::path::Component::Prefix(_)
            )
        })
    {
        return Err(SystemServiceError::InvalidLogicalPath(
            logical_path.to_string(),
        ));
    }
    Ok(())
}

pub(crate) fn hex_encode(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub(crate) fn hex_sha256(content: &[u8]) -> String {
    hex_encode(&Sha256::digest(content))
}

pub(crate) fn is_sha256(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

pub(crate) fn write_json_line(output: &mut impl Write, value: &impl Serialize) -> Result<()> {
    serde_json::to_writer(&mut *output, value)?;
    output.write_all(b"\n")?;
    output.flush()?;
    Ok(())
}

pub(crate) fn digest_json(value: &Value) -> String {
    hex_sha256(canonical_json(value).as_bytes())
}

pub(crate) fn canonical_json(value: &Value) -> String {
    serde_json_canonicalizer::to_string(value)
        .expect("serde_json::Value must serialize to RFC 8785 canonical JSON")
}

pub(crate) fn resource_id_for_path(logical_path: &str) -> String {
    format!("res_{}", hex_sha256(logical_path.as_bytes()))
}

pub(crate) fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("system clock should be after unix epoch")
        .as_millis() as i64
}
