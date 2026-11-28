use super::protocol::validate_relative_path;
use super::run_locked_transaction;
use super::staging::{classify, owned_sibling_path};
use crate::util::hex_sha256;
use serde_json::json;
use std::fs;
use std::io::Cursor;
use std::path::Path;
use tempfile::tempdir;

#[cfg(target_os = "macos")]
#[test]
fn system_access_changes_during_read_do_not_hide_content_or_permission_changes() {
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::fs::PermissionsExt;
    let root = tempdir().unwrap();
    let path = root.path().join("note.txt");
    fs::write(&path, "before").unwrap();
    let before = fs::metadata(&path).unwrap();
    let name = std::ffi::CString::new(path.as_os_str().as_bytes()).unwrap();
    let record = [0u8; 72];
    assert_eq!(
        unsafe {
            libc::setxattr(
                name.as_ptr(),
                c"com.apple.macl".as_ptr(),
                record.as_ptr().cast(),
                record.len(),
                0,
                0,
            )
        },
        0
    );
    let after_access = fs::metadata(&path).unwrap();
    assert!(
        super::staging::unchanged_read(&before, &after_access, &after_access, 6, true).unwrap()
    );
    fs::set_permissions(&path, fs::Permissions::from_mode(0o400)).unwrap();
    let after_mode = fs::metadata(&path).unwrap();
    assert!(!super::staging::unchanged_read(&before, &after_mode, &after_mode, 6, true).unwrap());
    assert!(
        !super::staging::unchanged_read(&before, &after_access, &after_access, 7, true).unwrap()
    );
}

#[test]
fn classifies_presence_and_content_evidence() {
    let before = hex_sha256(b"before");
    let after = hex_sha256(b"after");
    assert_eq!(
        classify(Some("before"), Some(&before), Some(&after)),
        "before"
    );
    assert_eq!(
        classify(Some("after"), Some(&before), Some(&after)),
        "after"
    );
    assert_eq!(
        classify(Some("other"), Some(&before), Some(&after)),
        "other"
    );
    assert_eq!(classify(None, None, Some(&after)), "before");
    assert_eq!(classify(None, Some(&before), None), "after");
}

#[test]
fn temp_and_backup_are_deterministic_destination_siblings() {
    let destination = Path::new("/workspace/src/main.ts");
    let temp = owned_sibling_path(destination, "tx", 3, "tmp").unwrap();
    let backup = owned_sibling_path(destination, "tx", 3, "backup").unwrap();
    assert_eq!(temp.parent(), destination.parent());
    assert_eq!(backup.parent(), destination.parent());
    assert_eq!(
        temp,
        owned_sibling_path(destination, "tx", 3, "tmp").unwrap()
    );
}

#[test]
fn rejects_unsafe_relative_paths() {
    for path in ["", "/absolute", "../escape", "nested/../escape", "a\\b"] {
        assert!(validate_relative_path(path).is_err(), "{path}");
    }
}

#[test]
fn locked_transaction_commits_without_polluting_subdirectories_with_target_locks() {
    let dir = tempdir().unwrap();
    let root = fs::canonicalize(dir.path()).unwrap();
    let nested_dir = root.join("src/nested");
    fs::create_dir_all(&nested_dir).unwrap();
    let target = nested_dir.join("hello.txt");
    fs::write(&target, "before").unwrap();

    let lock_path = root.join(".git/wanex-workspace-mutation.lock");
    let before_sha = hex_sha256(b"before");
    let after_sha = hex_sha256(b"after");
    let file_plan = json!({
        "metadata_policy": "platform-v1",
        "ordinal": 0,
        "path": "src/nested/hello.txt",
        "before_sha256": before_sha,
        "after_text": "after",
        "after_sha256": after_sha,
    });
    let commands = format!(
        "{}\n{}\n{}\n",
        json!({ "command": "prepare", "protocol": 4, "transaction_id": "tx_clean", "files": [&file_plan] }),
        json!({ "command": "commit", "protocol": 4, "transaction_id": "tx_clean", "files": [&file_plan], "ordinals": [0] }),
        json!({ "command": "cleanup", "protocol": 4, "transaction_id": "tx_clean", "files": [&file_plan] }),
    );
    let mut output = Vec::new();
    run_locked_transaction(
        &root,
        &lock_path,
        "tx_clean",
        Cursor::new(commands.into_bytes()),
        &mut output,
    )
    .unwrap();

    assert_eq!(fs::read_to_string(&target).unwrap(), "after");
    assert!(!nested_dir.join(".wanex").exists());
    assert!(!root.join(".wanex/locks/targets").exists());
}

#[cfg(any(target_os = "macos", windows))]
#[test]
fn locked_transaction_rejects_case_aliasing_targets_in_memory() {
    let dir = tempdir().unwrap();
    let root = fs::canonicalize(dir.path()).unwrap();
    let lock_path = root.join(".git/wanex-workspace-mutation.lock");
    let after_sha = hex_sha256(b"after");
    let command = format!(
        "{}\n",
        json!({
            "command": "prepare",
            "protocol": 4,
            "transaction_id": "tx_alias",
            "files": [
                { "metadata_policy": "platform-v1", "ordinal": 0, "path": "nested/Foo.txt", "after_text": "after", "after_sha256": after_sha },
                { "metadata_policy": "platform-v1", "ordinal": 1, "path": "nested/foo.txt", "after_text": "after", "after_sha256": after_sha }
            ]
        })
    );
    let mut output = Vec::new();
    let error = run_locked_transaction(
        &root,
        &lock_path,
        "tx_alias",
        Cursor::new(command.into_bytes()),
        &mut output,
    )
    .unwrap_err();
    assert!(error.to_string().contains("alias the same target"));
    assert!(!root.join("nested").exists());
}
