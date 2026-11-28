use crate::util::{hex_sha256, is_sha256, write_json_line};
use crate::Result;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::io::{self, BufRead, Write};

pub(super) const PROTOCOL: u8 = 4;
const MAX_FRAME_BYTES: usize = 64 * 1024 * 1024;
const MAX_FILES: usize = 10_000;

#[derive(Debug, Deserialize)]
#[serde(tag = "command", rename_all = "snake_case")]
pub(super) enum Command {
    Prepare {
        protocol: u8,
        transaction_id: String,
        files: Vec<FilePlan>,
    },
    Commit {
        protocol: u8,
        transaction_id: String,
        files: Vec<FilePlan>,
        ordinals: Vec<i64>,
    },
    Inspect {
        protocol: u8,
        transaction_id: String,
        files: Vec<FilePlan>,
    },
    Cleanup {
        protocol: u8,
        transaction_id: String,
        files: Vec<FilePlan>,
    },
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
pub(super) struct FilePlan {
    pub(super) metadata_policy: Option<String>,
    pub(super) ordinal: i64,
    pub(super) path: String,
    pub(super) before_sha256: Option<String>,
    pub(super) before_mode: Option<u32>,
    pub(super) before_attributes: Option<crate::workspace_file_attributes::ExtendedAttributes>,
    pub(super) after_mode: Option<u32>,
    pub(super) after_attributes: Option<crate::workspace_file_attributes::ExtendedAttributes>,
    pub(super) after_text: Option<String>,
    pub(super) after_sha256: Option<String>,
}

#[derive(Debug, Serialize)]
pub(super) struct ReadyFrame {
    pub(super) protocol: u8,
    pub(super) kind: &'static str,
}

#[derive(Debug, Serialize)]
pub(super) struct FileFrame<'a> {
    pub(super) protocol: u8,
    pub(super) kind: &'static str,
    pub(super) transaction_id: &'a str,
    pub(super) ordinal: i64,
    pub(super) state: &'static str,
}

#[derive(Debug, Serialize)]
pub(super) struct InspectionFrame<'a> {
    pub(super) protocol: u8,
    pub(super) kind: &'static str,
    pub(super) transaction_id: &'a str,
    pub(super) observations: Vec<Observation>,
}

#[derive(Debug, Serialize)]
pub(super) struct Observation {
    pub(super) ordinal: i64,
    pub(super) current: &'static str,
    pub(super) sha256: Option<String>,
    pub(super) attributes: crate::workspace_file_attributes::ExtendedAttributes,
}

#[derive(Debug, Serialize)]
pub(super) struct DoneFrame<'a> {
    pub(super) protocol: u8,
    pub(super) kind: &'static str,
    pub(super) transaction_id: &'a str,
}

pub(super) fn validate_command(
    protocol: u8,
    expected_transaction_id: &str,
    actual_transaction_id: &str,
    files: &[FilePlan],
) -> Result<()> {
    if protocol != PROTOCOL {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "unsupported workspace transaction protocol",
        )
        .into());
    }
    if expected_transaction_id != actual_transaction_id {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "workspace transaction id mismatch",
        )
        .into());
    }
    validate_plans(files)
}

fn validate_plans(files: &[FilePlan]) -> Result<()> {
    if files.is_empty() || files.len() > MAX_FILES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "workspace transaction file count is invalid",
        )
        .into());
    }
    let mut ordinals = BTreeSet::new();
    let mut paths = BTreeSet::new();
    let mut previous_ordinal = None;
    for file in files {
        if file
            .metadata_policy
            .as_deref()
            .is_some_and(|policy| policy != "platform-v1")
            || file.metadata_policy.is_some()
                && [&file.before_attributes, &file.after_attributes]
                    .into_iter()
                    .flatten()
                    .any(|attributes| !attributes.is_empty())
        {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "invalid workspace metadata policy or OS access snapshot",
            )
            .into());
        }
        if file.ordinal < 0
            || previous_ordinal.is_some_and(|value| value >= file.ordinal)
            || !ordinals.insert(file.ordinal)
            || !paths.insert(file.path.as_str())
        {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "workspace transaction ordinals must be increasing and paths must be unique",
            )
            .into());
        }
        if file.before_mode.is_some_and(|mode| mode > 0o777)
            || file.after_mode.is_some_and(|mode| mode > 0o777)
        {
            return Err(
                io::Error::other("workspace transaction permission bits are invalid").into(),
            );
        }
        for attributes in [&file.before_attributes, &file.after_attributes]
            .into_iter()
            .flatten()
        {
            crate::workspace_file_attributes::validate_snapshot(attributes)?;
        }
        previous_ordinal = Some(file.ordinal);
        validate_relative_path(&file.path)?;
        if file
            .before_sha256
            .as_deref()
            .is_some_and(|hash| !is_sha256(hash))
        {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "workspace transaction before hash is invalid",
            )
            .into());
        }
        match (file.after_text.as_deref(), file.after_sha256.as_deref()) {
            (Some(text), Some(hash)) if hex_sha256(text.as_bytes()) == hash => {}
            (None, None) => {}
            _ => {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "workspace transaction after text and hash do not match",
                )
                .into())
            }
        }
        if file.before_sha256.is_none() && file.after_sha256.is_none() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "workspace transaction file has no before or after evidence",
            )
            .into());
        }
    }
    Ok(())
}

pub(super) fn validate_relative_path(path: &str) -> Result<()> {
    if path
        .split('/')
        .collect::<Vec<_>>()
        .windows(2)
        .any(|parts| parts == [".wanex", "locks"])
        || path.is_empty()
        || path.starts_with('/')
        || path.ends_with('/')
        || path.contains('\\')
        || path.contains('\0')
        || path
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == "..")
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "workspace path must be relative and normalized",
        )
        .into());
    }
    Ok(())
}

pub(super) fn validate_transaction_argument(transaction_id: &str) -> Result<()> {
    if transaction_id.is_empty() || transaction_id.len() > 512 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "workspace transaction id is invalid",
        )
        .into());
    }
    Ok(())
}

pub(super) fn read_bounded_line(input: &mut impl BufRead) -> Result<Option<String>> {
    let mut line = Vec::new();
    loop {
        let buffer = input.fill_buf()?;
        if buffer.is_empty() {
            if line.is_empty() {
                return Ok(None);
            }
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "workspace transaction frame was incomplete",
            )
            .into());
        }
        let newline = buffer.iter().position(|byte| *byte == b'\n');
        let take = newline.map_or(buffer.len(), |index| index + 1);
        line.extend_from_slice(&buffer[..take]);
        input.consume(take);
        if line.len() > MAX_FRAME_BYTES {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "workspace transaction frame exceeded its limit",
            )
            .into());
        }
        if newline.is_some() {
            line.pop();
            if line.last() == Some(&b'\r') {
                line.pop();
            }
            return String::from_utf8(line)
                .map(Some)
                .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error).into());
        }
    }
}

pub(super) fn write_failure(
    output: &mut impl Write,
    transaction_id: &str,
    phase: &str,
    error: &crate::SystemServiceError,
) -> Result<()> {
    let (code, os_error) = match error {
        crate::SystemServiceError::Io(error) => (
            match error.kind() {
                io::ErrorKind::PermissionDenied => "access_denied",
                io::ErrorKind::Unsupported => "unsupported_attributes",
                io::ErrorKind::AlreadyExists => "content_conflict",
                io::ErrorKind::InvalidInput | io::ErrorKind::InvalidData => "invalid_plan",
                _ => "io_failed",
            },
            error.raw_os_error(),
        ),
        _ => ("io_failed", None),
    };
    write_json_line(
        output,
        &serde_json::json!({
            "protocol": PROTOCOL, "kind": "workspace_transaction_failed",
            "transaction_id": transaction_id, "phase": phase, "code": code,
            "os_error": os_error,
            "diagnostic": error.to_string().chars().take(4096).collect::<String>(),
        }),
    )
}
