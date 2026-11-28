mod protocol;
mod staging;

#[cfg(test)]
mod tests;

use crate::util::write_json_line;
use crate::Result;
use protocol::{
    read_bounded_line, validate_command, validate_transaction_argument, write_failure, Command,
    DoneFrame, FileFrame, FilePlan, InspectionFrame, ReadyFrame, PROTOCOL,
};
use staging::{
    cleanup_files, commit_files, inspect_files, prepare_files, resolve_destination,
    validate_existing_ancestors,
};
use std::collections::BTreeSet;
use std::fs;
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};

pub fn run_workspace_transaction_helper(root: &Path, transaction_id: &str) -> Result<()> {
    let root = fs::canonicalize(root)?;
    if !root.is_dir() {
        return Err(io::Error::new(
            io::ErrorKind::NotADirectory,
            "workspace root is not a directory",
        )
        .into());
    }
    validate_transaction_argument(transaction_id)?;
    let lock_path = crate::workspace_lock::workspace_mutation_lock_path(&root)?;
    let stdin = io::stdin();
    let stdout = io::stdout();
    run_locked_transaction(
        &root,
        &lock_path,
        transaction_id,
        stdin.lock(),
        stdout.lock(),
    )
}

/// Read-only capture for review/materialization. No lock/staging paths are opened.
pub fn run_workspace_inspection_helper(root: &Path, transaction_id: &str) -> Result<()> {
    let root = fs::canonicalize(root)?;
    if !root.is_dir() {
        return Err(io::Error::other("workspace root is not a directory").into());
    }
    validate_transaction_argument(transaction_id)?;
    let input = io::stdin();
    let mut input = input.lock();
    let line = read_bounded_line(&mut input)?
        .ok_or_else(|| io::Error::other("missing inspection command"))?;
    let Command::Inspect {
        protocol,
        transaction_id: actual,
        files,
    } = serde_json::from_str(&line)?
    else {
        return Err(io::Error::other("read-only helper requires inspect command").into());
    };
    validate_command(protocol, transaction_id, &actual, &files)?;
    let observations = match inspect_files(&root, &files, true) {
        Ok(observations) => observations,
        Err(error) => {
            let _ = write_failure(&mut io::stdout().lock(), transaction_id, "inspect", &error);
            return Err(error);
        }
    };
    write_json_line(
        &mut io::stdout().lock(),
        &InspectionFrame {
            protocol: PROTOCOL,
            kind: "workspace_transaction_inspection",
            transaction_id,
            observations,
        },
    )
}

pub(super) fn run_locked_transaction(
    root: &Path,
    lock_path: &Path,
    transaction_id: &str,
    mut input: impl BufRead,
    mut output: impl Write,
) -> Result<()> {
    let lock = crate::workspace_lock::open_workspace_mutation_lock_file(lock_path)?;
    lock.lock()?;
    write_json_line(
        &mut output,
        &ReadyFrame {
            protocol: PROTOCOL,
            kind: "workspace_transaction_ready",
        },
    )?;
    let mut prepared_plan: Option<Vec<FilePlan>> = None;
    let mut target_locks: Option<Vec<fs::File>> = None;
    let mut verified_paths: Option<Vec<String>> = None;

    loop {
        let Some(line) = read_bounded_line(&mut input)? else {
            return Ok(());
        };
        let command: Command = serde_json::from_str(&line)?;
        let phase = match &command {
            Command::Prepare { .. } => "prepare",
            Command::Commit { .. } => "commit",
            Command::Inspect { .. } => "inspect",
            Command::Cleanup { .. } => "cleanup",
        };
        let result: Result<()> = (|| {
            let (protocol, actual, files) = match &command {
                Command::Prepare {
                    protocol,
                    transaction_id,
                    files,
                }
                | Command::Commit {
                    protocol,
                    transaction_id,
                    files,
                    ..
                }
                | Command::Inspect {
                    protocol,
                    transaction_id,
                    files,
                }
                | Command::Cleanup {
                    protocol,
                    transaction_id,
                    files,
                } => (*protocol, transaction_id, files),
            };
            validate_command(protocol, transaction_id, actual, files)?;
            let paths = files
                .iter()
                .map(|file| file.path.clone())
                .collect::<Vec<_>>();
            if verified_paths
                .as_ref()
                .is_some_and(|locked| locked != &paths)
            {
                return Err(
                    io::Error::other("workspace transaction locked targets changed").into(),
                );
            }
            if target_locks.is_none() {
                target_locks = Some(acquire_target_locks(root, files)?);
                verified_paths = Some(paths);
            }
            match command {
                Command::Prepare {
                    protocol: _,
                    transaction_id: _,
                    files,
                } => {
                    if prepared_plan.as_ref().is_some_and(|plan| plan != &files) {
                        return Err(io::Error::new(
                            io::ErrorKind::InvalidData,
                            "workspace transaction prepare plan changed",
                        )
                        .into());
                    }
                    prepare_files(root, transaction_id, &files, &mut |ordinal, state| {
                        write_json_line(
                            &mut output,
                            &FileFrame {
                                protocol: PROTOCOL,
                                kind: "workspace_transaction_file",
                                transaction_id,
                                ordinal,
                                state,
                            },
                        )
                    })?;
                    prepared_plan = Some(files);
                    write_json_line(
                        &mut output,
                        &DoneFrame {
                            protocol: PROTOCOL,
                            kind: "workspace_transaction_prepared",
                            transaction_id,
                        },
                    )?;
                }
                Command::Commit {
                    protocol: _,
                    transaction_id: _,
                    files,
                    ordinals,
                } => {
                    if prepared_plan.as_ref() != Some(&files) {
                        return Err(io::Error::new(
                            io::ErrorKind::InvalidData,
                            "workspace transaction commit plan was not prepared",
                        )
                        .into());
                    }
                    commit_files(
                        root,
                        transaction_id,
                        &files,
                        &ordinals,
                        &mut |ordinal, state| {
                            write_json_line(
                                &mut output,
                                &FileFrame {
                                    protocol: PROTOCOL,
                                    kind: "workspace_transaction_file",
                                    transaction_id,
                                    ordinal,
                                    state,
                                },
                            )
                        },
                    )?;
                    write_json_line(
                        &mut output,
                        &DoneFrame {
                            protocol: PROTOCOL,
                            kind: "workspace_transaction_committed",
                            transaction_id,
                        },
                    )?;
                }
                Command::Inspect {
                    protocol: _,
                    transaction_id: _,
                    files,
                } => {
                    write_json_line(
                        &mut output,
                        &InspectionFrame {
                            protocol: PROTOCOL,
                            kind: "workspace_transaction_inspection",
                            transaction_id,
                            observations: inspect_files(root, &files, false)?,
                        },
                    )?;
                }
                Command::Cleanup {
                    protocol: _,
                    transaction_id: _,
                    files,
                } => {
                    cleanup_files(root, transaction_id, &files)?;
                    write_json_line(
                        &mut output,
                        &DoneFrame {
                            protocol: PROTOCOL,
                            kind: "workspace_transaction_cleaned",
                            transaction_id,
                        },
                    )?;
                    return Ok(());
                }
            }
            Ok(())
        })();
        if let Err(error) = result {
            let _ = write_failure(&mut output, transaction_id, phase, &error);
            return Err(error);
        }
        if phase == "cleanup" {
            return Ok(());
        }
    }
}

/// Validates target uniqueness and acquires cross-root target locks without
/// creating `.wanex/locks/targets/` subdirectories inside the user repository.
///
/// - On Unix, `flock` on the deepest existing canonical ancestor directory
///   serializes overlapping parent/nested workspace roots with zero files created.
/// - On Windows, a hidden `FILE_FLAG_DELETE_ON_CLOSE` lock file in the deepest
///   existing canonical ancestor directory serializes overlapping roots and is
///   deleted automatically by the OS when the last handle closes.
fn acquire_target_locks(root: &Path, files: &[FilePlan]) -> Result<Vec<fs::File>> {
    let mut keys = BTreeSet::new();
    let mut lock_targets = BTreeSet::new();
    for file in files {
        let destination = resolve_destination(root, &file.path)?;
        validate_existing_ancestors(root, &file.path)?;
        let (canonical_dir, key) = canonical_target_key(root, &destination)?;
        #[cfg(unix)]
        let lock_target = canonical_dir;
        #[cfg(windows)]
        let lock_target = {
            let digest = crate::util::hex_sha256(key.1.join("/").as_bytes());
            canonical_dir.join(format!(".wanex-lock-{digest}"))
        };
        if !keys.insert(key) {
            return Err(
                io::Error::other("workspace transaction paths alias the same target").into(),
            );
        }
        lock_targets.insert(lock_target);
    }
    let mut locks = Vec::with_capacity(lock_targets.len());
    for target in lock_targets {
        locks.push(lock_target_path(&target)?);
    }
    Ok(locks)
}

#[cfg(unix)]
fn lock_target_path(dir: &Path) -> io::Result<fs::File> {
    let file = fs::File::open(dir)?;
    file.lock()?;
    Ok(file)
}

#[cfg(windows)]
fn lock_target_path(lock_path: &Path) -> io::Result<fs::File> {
    use std::fs::OpenOptions;
    use std::os::windows::fs::OpenOptionsExt;
    use std::thread;
    use std::time::Duration;
    use windows_sys::Win32::Foundation::ERROR_ACCESS_DENIED;
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_ATTRIBUTE_HIDDEN, FILE_FLAG_DELETE_ON_CLOSE, FILE_SHARE_DELETE, FILE_SHARE_READ,
        FILE_SHARE_WRITE,
    };

    const MAX_OPEN_ATTEMPTS: u32 = 8;
    for attempt in 0..MAX_OPEN_ATTEMPTS {
        let opened = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE)
            .custom_flags(FILE_FLAG_DELETE_ON_CLOSE | FILE_ATTRIBUTE_HIDDEN)
            .open(lock_path);
        match opened {
            Ok(file) => {
                file.lock()?;
                return Ok(file);
            }
            Err(error)
                if error.raw_os_error().map(|code| code as u32) == Some(ERROR_ACCESS_DENIED)
                    && attempt + 1 < MAX_OPEN_ATTEMPTS =>
            {
                thread::sleep(Duration::from_millis(5 * u64::from(attempt + 1)));
            }
            Err(error) => return Err(error),
        }
    }
    unreachable!("Windows lock open retry always returns")
}

fn canonical_target_key(
    root: &Path,
    destination: &Path,
) -> Result<(PathBuf, (PathBuf, Vec<String>))> {
    let fold_case = cfg!(any(target_os = "macos", windows));
    let mut suffix = Vec::new();
    let file_name = destination
        .file_name()
        .ok_or_else(|| io::Error::other("target has no name"))?
        .to_string_lossy();
    suffix.push(if fold_case {
        file_name.to_lowercase()
    } else {
        file_name.into_owned()
    });
    let mut cursor = destination
        .parent()
        .ok_or_else(|| io::Error::other("target has no parent"))?;
    loop {
        match fs::canonicalize(cursor) {
            Ok(canonical_dir) => {
                if !canonical_dir.starts_with(root) {
                    return Err(io::Error::other("target path escaped root").into());
                }
                suffix.reverse();
                return Ok((canonical_dir.clone(), (canonical_dir, suffix)));
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                let name = cursor
                    .file_name()
                    .ok_or_else(|| io::Error::other("target has no name"))?
                    .to_string_lossy();
                suffix.push(if fold_case {
                    name.to_lowercase()
                } else {
                    name.into_owned()
                });
                cursor = cursor
                    .parent()
                    .ok_or_else(|| io::Error::other("target has no parent"))?;
            }
            Err(error) => return Err(error.into()),
        }
    }
}
