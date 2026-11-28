use super::protocol::{validate_relative_path, FilePlan, Observation};
use crate::atomic_file::{replace_file, sync_parent};
use crate::util::hex_sha256;
use crate::Result;
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::thread;
use std::time::Duration;

const MAX_ATTEMPTS: u32 = 8;

pub(super) type Progress<'a> = dyn FnMut(i64, &'static str) -> Result<()> + 'a;

pub(super) fn prepare_files(
    root: &Path,
    transaction_id: &str,
    files: &[FilePlan],
    progress: &mut Progress<'_>,
) -> Result<()> {
    for file in files {
        let destination = resolve_destination(root, &file.path)?;
        let current = read_current(&destination, file.metadata_policy.is_some())?;
        match classify_file(&destination, current.as_deref(), file)? {
            "before" => {
                if file.metadata_policy.is_none()
                    && file.before_attributes.is_none()
                    && !crate::workspace_file_attributes::read_extended(&destination)?.is_empty()
                {
                    return Err(io::Error::other("workspace text editing does not support missing access metadata evidence; prepare a new edit").into());
                }
                if let Some(after_text) = file.after_text.as_deref() {
                    if let Some(parent) = destination.parent() {
                        fs::create_dir_all(parent)?;
                        validate_existing_ancestors(root, &file.path)?;
                    }
                    let mode = file
                        .after_mode
                        .or(crate::workspace_file_attributes::read_mode(&destination)?);
                    prepare_exact_temp(
                        &temp_path(&destination, transaction_id, file.ordinal)?,
                        &destination,
                        after_text.as_bytes(),
                        file.after_sha256
                            .as_deref()
                            .expect("plan validation requires hash"),
                        mode,
                        file.after_attributes.as_ref(),
                        file.metadata_policy.as_deref(),
                    )?;
                }
                progress(file.ordinal, "prepared")?;
            }
            "after" => progress(file.ordinal, "prepared")?,
            _ => {
                return Err(io::Error::new(
                    io::ErrorKind::AlreadyExists,
                    format!(
                        "workspace transaction preflight is ambiguous: {}",
                        file.path
                    ),
                )
                .into())
            }
        }
    }
    Ok(())
}

pub(super) fn commit_files(
    root: &Path,
    transaction_id: &str,
    files: &[FilePlan],
    ordinals: &[i64],
    progress: &mut Progress<'_>,
) -> Result<()> {
    if ordinals.is_empty() || ordinals.len() > files.len() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "workspace transaction commit ordinals are empty or oversized",
        )
        .into());
    }
    let plans = files
        .iter()
        .map(|file| (file.ordinal, file))
        .collect::<BTreeMap<_, _>>();
    let mut seen = BTreeSet::new();
    let mut previous = None;
    for ordinal in ordinals {
        if !seen.insert(*ordinal) || previous.is_some_and(|value| value >= *ordinal) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "workspace transaction commit ordinals must be unique and increasing",
            )
            .into());
        }
        previous = Some(*ordinal);
        let file = plans.get(ordinal).ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::NotFound,
                format!("unknown workspace transaction ordinal: {ordinal}"),
            )
        })?;
        let destination = resolve_destination(root, &file.path)?;
        let current = read_current(&destination, file.metadata_policy.is_some())?;
        match classify_file(&destination, current.as_deref(), file)? {
            "after" => progress(*ordinal, "committed")?,
            "before" => {
                if file.metadata_policy.is_none()
                    && file.before_attributes.is_none()
                    && !crate::workspace_file_attributes::read_extended(&destination)?.is_empty()
                {
                    return Err(io::Error::other("workspace text editing does not support missing access metadata evidence; prepare a new edit").into());
                }
                if file.after_text.is_some() {
                    let temp = temp_path(&destination, transaction_id, *ordinal)?;
                    validate_owned_file(
                        &temp,
                        file.after_sha256
                            .as_deref()
                            .expect("plan validation requires hash"),
                    )?;
                    if let Some(mode) = file.after_mode {
                        if crate::workspace_file_attributes::read_mode(&temp)? != Some(mode) {
                            return Err(io::Error::other(
                                "workspace transaction temporary permissions changed",
                            )
                            .into());
                        }
                    }
                    if file.metadata_policy.is_some() {
                        // Copy from the current inode, never from an old access snapshot.
                        // The OS may have updated access records since preparation.
                        let staging = OpenOptions::new().write(true).open(&temp)?;
                        crate::workspace_file_attributes::preserve_access(&destination, &staging)?;
                        staging.sync_all()?;
                    } else {
                        validate_extended(&temp, file.after_attributes.as_ref())?;
                    }
                    crate::workspace_file_attributes::validate(
                        &temp,
                        &fs::symlink_metadata(&temp)?,
                    )?;
                    replace_file(&temp, &destination)?;
                } else {
                    reject_existing_owned_path(&backup_path(
                        &destination,
                        transaction_id,
                        *ordinal,
                    )?)?;
                    move_with_retry(
                        &destination,
                        &backup_path(&destination, transaction_id, *ordinal)?,
                    )?;
                }
                progress(*ordinal, "committed")?;
            }
            _ => {
                return Err(io::Error::new(
                    io::ErrorKind::AlreadyExists,
                    format!("workspace transaction commit is ambiguous: {}", file.path),
                )
                .into())
            }
        }
    }
    Ok(())
}

pub(super) fn inspect_files(
    root: &Path,
    files: &[FilePlan],
    capture: bool,
) -> Result<Vec<Observation>> {
    let mut observations = Vec::with_capacity(files.len());
    for file in files {
        let destination = resolve_destination(root, &file.path)?;
        let current = read_current(&destination, file.metadata_policy.is_some())?;
        let attributes = if file.metadata_policy.is_some() {
            Default::default()
        } else {
            crate::workspace_file_attributes::read_extended(&destination)?
        };
        if !capture && file.before_attributes.is_none() && !attributes.is_empty() {
            return Err(io::Error::other("workspace text editing does not support missing access metadata evidence; prepare a new edit").into());
        }
        observations.push(Observation {
            ordinal: file.ordinal,
            current: classify_file(&destination, current.as_deref(), file)?,
            sha256: current.as_deref().map(|text| hex_sha256(text.as_bytes())),
            attributes,
        });
    }
    Ok(observations)
}

pub(super) fn cleanup_files(root: &Path, transaction_id: &str, files: &[FilePlan]) -> Result<()> {
    for file in files {
        let destination = resolve_destination(root, &file.path)?;
        remove_exact_owned_file(
            &temp_path(&destination, transaction_id, file.ordinal)?,
            file.after_sha256.as_deref(),
        )?;
        remove_exact_owned_file(
            &backup_path(&destination, transaction_id, file.ordinal)?,
            if file.after_sha256.is_none() {
                file.before_sha256.as_deref()
            } else {
                None
            },
        )?;
    }
    Ok(())
}

pub(super) fn resolve_destination(root: &Path, relative: &str) -> Result<PathBuf> {
    validate_relative_path(relative)?;
    validate_existing_ancestors(root, relative)?;
    Ok(root.join(relative))
}

pub(super) fn validate_existing_ancestors(root: &Path, relative: &str) -> Result<()> {
    let mut current = root.to_path_buf();
    for component in Path::new(relative).components() {
        let Component::Normal(part) = component else {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "workspace path is not normalized",
            )
            .into());
        };
        current.push(part);
        match fs::symlink_metadata(&current) {
            Ok(metadata) if is_link_or_reparse_point(&metadata) => {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    format!(
                        "workspace transaction path crosses a symlink: {}",
                        current.display()
                    ),
                )
                .into())
            }
            Ok(_) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => break,
            Err(error) => return Err(error.into()),
        }
    }
    Ok(())
}

fn read_current(path: &Path, platform_managed: bool) -> Result<Option<String>> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW);
    }
    let file = match options.open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    let before = file.metadata()?;
    if !before.is_file() || before.len() > 4 * 1024 * 1024 {
        return Err(io::Error::other(
            "workspace transaction requires a regular file of at most 4 MiB",
        )
        .into());
    }
    crate::workspace_file_attributes::validate(path, &before)?;
    let mut bytes = Vec::new();
    (&file).take(4 * 1024 * 1024 + 1).read_to_end(&mut bytes)?;
    let after = file.metadata()?;
    let current = fs::symlink_metadata(path)?;
    let unchanged = unchanged_read(&before, &after, &current, bytes.len(), platform_managed)?;
    if !unchanged {
        return Err(io::Error::other("workspace transaction file changed during read").into());
    }
    Ok(Some(String::from_utf8(bytes).map_err(|error| {
        io::Error::new(io::ErrorKind::InvalidData, error)
    })?))
}

pub(super) fn unchanged_read(
    before: &fs::Metadata,
    after: &fs::Metadata,
    current: &fs::Metadata,
    bytes: usize,
    platform_managed: bool,
) -> Result<bool> {
    let unchanged = before.len() == bytes as u64
        && before.len() == after.len()
        && before.modified()? == after.modified()?
        && after.modified()? == current.modified()?;
    #[cfg(unix)]
    let unchanged = {
        use std::os::unix::fs::MetadataExt;
        unchanged
            && before.dev() == current.dev()
            && before.ino() == current.ino()
            && before.mode() == after.mode() && after.mode() == current.mode()
            && before.uid() == after.uid() && after.uid() == current.uid()
            && before.gid() == after.gid() && after.gid() == current.gid()
            && before.nlink() == after.nlink() && after.nlink() == current.nlink()
            // OS access records change ctime without changing document content.
            && (platform_managed || before.ctime() == after.ctime() && before.ctime_nsec() == after.ctime_nsec())
    };
    #[cfg(not(unix))]
    let _ = platform_managed;
    Ok(unchanged)
}

pub(super) fn classify(
    current: Option<&str>,
    before: Option<&str>,
    after: Option<&str>,
) -> &'static str {
    match current {
        None if before.is_none() => "before",
        None if after.is_none() => "after",
        None => "other",
        Some(text) => {
            let current_hash = hex_sha256(text.as_bytes());
            if before == Some(current_hash.as_str()) {
                "before"
            } else if after == Some(current_hash.as_str()) {
                "after"
            } else {
                "other"
            }
        }
    }
}

fn classify_file(path: &Path, current: Option<&str>, file: &FilePlan) -> Result<&'static str> {
    let state = classify(
        current,
        file.before_sha256.as_deref(),
        file.after_sha256.as_deref(),
    );
    let expected = if state == "before" {
        file.before_mode
    } else {
        file.after_mode
    };
    if state != "other"
        && expected.is_some()
        && crate::workspace_file_attributes::read_mode(path)? != expected
    {
        return Ok("other");
    }
    let expected_attributes = if state == "before" {
        &file.before_attributes
    } else {
        &file.after_attributes
    };
    if state != "other"
        && file.metadata_policy.is_none()
        && expected_attributes.as_ref().is_some_and(|expected| {
            crate::workspace_file_attributes::read_extended(path)
                .map_or(true, |actual| actual != *expected)
        })
    {
        return Ok("other");
    }
    Ok(state)
}

fn prepare_exact_temp(
    path: &Path,
    destination: &Path,
    content: &[u8],
    expected_sha256: &str,
    mode: Option<u32>,
    attributes: Option<&crate::workspace_file_attributes::ExtendedAttributes>,
    metadata_policy: Option<&str>,
) -> Result<()> {
    let mut options = OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    match options.open(path) {
        Ok(mut file) => {
            file.write_all(content)?;
            if metadata_policy.is_some() {
                crate::workspace_file_attributes::preserve_access(destination, &file)?;
            } else {
                crate::workspace_file_attributes::restore_extended(
                    &file,
                    &attributes.cloned().unwrap_or_default(),
                )?;
                validate_extended(path, attributes)?;
            }
            crate::workspace_file_attributes::set_mode(&file, mode)?;
            crate::workspace_file_attributes::validate(path, &file.metadata()?)?;
            file.sync_all()?;
            Ok(())
        }
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
            validate_owned_file(path, expected_sha256)?;
            if metadata_policy.is_none() {
                validate_extended(path, attributes)?;
            }
            crate::workspace_file_attributes::validate(path, &fs::symlink_metadata(path)?)?;
            if mode.is_some() && crate::workspace_file_attributes::read_mode(path)? != mode {
                return Err(io::Error::other(
                    "workspace transaction temporary permissions changed",
                )
                .into());
            }
            Ok(())
        }
        Err(error) => Err(error.into()),
    }
}

fn validate_owned_file(path: &Path, expected_sha256: &str) -> Result<()> {
    let metadata = fs::symlink_metadata(path)?;
    if is_link_or_reparse_point(&metadata)
        || !metadata.is_file()
        || metadata.len() > 4 * 1024 * 1024
    {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "workspace transaction owned path is not a regular file",
        )
        .into());
    }
    if hex_sha256(&fs::read(path)?) != expected_sha256 {
        return Err(io::Error::new(
            io::ErrorKind::AlreadyExists,
            "workspace transaction temp file has unexpected content",
        )
        .into());
    }
    Ok(())
}

fn reject_existing_owned_path(path: &Path) -> Result<()> {
    match fs::symlink_metadata(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Ok(_) => Err(io::Error::new(
            io::ErrorKind::AlreadyExists,
            "workspace transaction backup already exists",
        )
        .into()),
        Err(error) => Err(error.into()),
    }
}

fn remove_exact_owned_file(path: &Path, expected_sha256: Option<&str>) -> Result<()> {
    match fs::symlink_metadata(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
        Ok(_) => {
            let Some(expected_sha256) = expected_sha256 else {
                return Err(io::Error::new(
                    io::ErrorKind::AlreadyExists,
                    "unexpected workspace transaction owned path exists",
                )
                .into());
            };
            validate_owned_file(path, expected_sha256)?;
            fs::remove_file(path)?;
            sync_parent(path).map_err(Into::into)
        }
    }
}

fn is_link_or_reparse_point(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        metadata.file_type().is_symlink()
            || metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}

fn temp_path(destination: &Path, transaction_id: &str, ordinal: i64) -> Result<PathBuf> {
    owned_sibling_path(destination, transaction_id, ordinal, "tmp")
}

fn backup_path(destination: &Path, transaction_id: &str, ordinal: i64) -> Result<PathBuf> {
    owned_sibling_path(destination, transaction_id, ordinal, "backup")
}

pub(super) fn owned_sibling_path(
    destination: &Path,
    transaction_id: &str,
    ordinal: i64,
    suffix: &str,
) -> Result<PathBuf> {
    let parent = destination
        .parent()
        .ok_or_else(|| io::Error::other("workspace destination has no parent"))?;
    let transaction_digest = hex_sha256(transaction_id.as_bytes());
    Ok(parent.join(format!(".wanex-{transaction_digest}-{ordinal}.{suffix}")))
}

fn move_with_retry(source: &Path, destination: &Path) -> Result<()> {
    for attempt in 0..MAX_ATTEMPTS {
        match fs::rename(source, destination) {
            Ok(()) => return sync_parent(destination).map_err(Into::into),
            Err(error) if is_transient(&error) && attempt + 1 < MAX_ATTEMPTS => {
                thread::sleep(Duration::from_millis(5 * u64::from(attempt + 1)));
            }
            Err(error) => return Err(error.into()),
        }
    }
    unreachable!("move retry always returns")
}

fn is_transient(error: &io::Error) -> bool {
    #[cfg(windows)]
    {
        matches!(
            error.raw_os_error().map(|code| code as u32),
            Some(5 | 32 | 33)
        )
    }
    #[cfg(not(windows))]
    {
        let _ = error;
        false
    }
}

fn validate_extended(
    path: &Path,
    expected: Option<&crate::workspace_file_attributes::ExtendedAttributes>,
) -> Result<()> {
    if crate::workspace_file_attributes::read_extended(path)?
        != expected.cloned().unwrap_or_default()
    {
        return Err(
            io::Error::other("workspace transaction temporary access metadata changed").into(),
        );
    }
    Ok(())
}
