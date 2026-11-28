use super::support::{create_unsupported_store, schema_markers};
use serde_json::json;
use std::{
    sync::{mpsc, Arc, Barrier},
    time::Duration,
};
use tempfile::tempdir;
use wanex_system_service::{
    DoctorCheckState, SystemService, SystemServiceError, CURRENT_SCHEMA_VERSION,
};

#[test]
fn opens_baseline_idempotently_and_reports_doctor_status() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let reopened = SystemService::open(dir.path()).unwrap();

    let report = reopened.doctor().unwrap();

    assert_eq!(report.store_path, service.db_path());
    assert_eq!(report.schema_version, CURRENT_SCHEMA_VERSION);
    let conn = rusqlite::Connection::open(service.db_path()).unwrap();
    assert_eq!(
        schema_markers(&conn),
        vec![(CURRENT_SCHEMA_VERSION, "baseline".to_string())]
    );
    assert!(report
        .checks
        .iter()
        .any(|check| check.name == "sqlite.quick_check" && check.state == DoctorCheckState::Ok));
    assert!(report.checks.iter().any(|check| {
        check.name == "sqlite.journal_mode"
            && check.state == DoctorCheckState::Ok
            && check.message.eq_ignore_ascii_case("wal")
    }));
    assert!(report.checks.iter().any(|check| {
        check.name == "sqlite.busy_timeout_ms"
            && check.state == DoctorCheckState::Ok
            && check.message == "5000"
    }));
}

#[test]
fn opens_empty_store_concurrently_without_duplicate_baseline() {
    let dir = tempdir().unwrap();
    let barrier = Arc::new(Barrier::new(4));
    let workers = (0..4)
        .map(|_| {
            let root = dir.path().to_path_buf();
            let barrier = Arc::clone(&barrier);
            std::thread::spawn(move || {
                barrier.wait();
                SystemService::open(root)
                    .and_then(|service| service.doctor())
                    .map(|report| report.schema_version)
            })
        })
        .collect::<Vec<_>>();

    for worker in workers {
        assert_eq!(worker.join().unwrap().unwrap(), CURRENT_SCHEMA_VERSION);
    }
}

#[test]
fn opens_initialized_store_without_waiting_for_a_write_lock() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let holder_db_path = service.db_path().to_path_buf();
    let (lock_ready_tx, lock_ready_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let holder = std::thread::spawn(move || {
        let mut locked = rusqlite::Connection::open(holder_db_path).unwrap();
        let transaction = locked
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .unwrap();
        lock_ready_tx.send(()).unwrap();
        release_rx.recv().unwrap();
        transaction.rollback()
    });
    lock_ready_rx.recv().unwrap();

    let root = dir.path().to_path_buf();
    let (opened_tx, opened_rx) = mpsc::channel();
    let opener = std::thread::spawn(move || {
        opened_tx
            .send(SystemService::open(root).map(|_| ()))
            .unwrap();
    });
    let opened_while_locked = opened_rx.recv_timeout(Duration::from_secs(1));

    release_tx.send(()).unwrap();
    holder.join().unwrap().unwrap();
    opener.join().unwrap();
    assert!(
        matches!(opened_while_locked, Ok(Ok(()))),
        "opening an initialized store requested the active SQLite write lock: {opened_while_locked:?}"
    );
}

#[test]
fn waits_for_short_lived_sqlite_write_lock() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let writer_service = SystemService::open(dir.path()).unwrap();
    let holder_db_path = service.db_path().to_path_buf();
    let lock_ready = Arc::new(Barrier::new(2));
    let writer_started = Arc::new(Barrier::new(2));
    let holder_lock_ready = Arc::clone(&lock_ready);
    let holder_writer_started = Arc::clone(&writer_started);
    let holder = std::thread::spawn(move || {
        let mut locked = rusqlite::Connection::open(holder_db_path).unwrap();
        locked.busy_timeout(Duration::from_secs(5)).unwrap();
        let tx = locked
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .unwrap();
        tx.execute(
            "INSERT INTO config_entry (key, value_json, updated_at)
             VALUES ('lock.holder', '{}', 1)",
            [],
        )
        .unwrap();
        holder_lock_ready.wait();
        holder_writer_started.wait();
        std::thread::sleep(Duration::from_millis(100));
        tx.commit()
    });

    lock_ready.wait();
    let writer = std::thread::spawn(move || {
        writer_started.wait();
        writer_service.put_config("lock.waited", &json!({ "ok": true }))
    });
    holder.join().unwrap().unwrap();
    writer.join().unwrap().unwrap();

    assert_eq!(
        service.get_config("lock.waited").unwrap(),
        Some(json!({ "ok": true }))
    );
}

#[test]
fn rejects_unsupported_pre_release_store_schema() {
    let dir = tempdir().unwrap();
    create_unsupported_store(dir.path(), true);

    let error = SystemService::open(dir.path()).unwrap_err();
    assert!(matches!(
        error,
        SystemServiceError::Invariant(message)
            if message.contains("unsupported pre-release store schema")
    ));
}

#[test]
fn rejects_unmarked_non_empty_store() {
    let dir = tempdir().unwrap();
    create_unsupported_store(dir.path(), false);

    let error = SystemService::open(dir.path()).unwrap_err();
    assert!(matches!(
        error,
        SystemServiceError::Invariant(message)
            if message.contains("current baseline marker is missing")
    ));
}

#[test]
fn rejects_previous_baseline_without_changing_existing_data() {
    let dir = tempdir().unwrap();
    let old_root = dir.path().join("profiles/previous");
    let service = SystemService::open(&old_root).unwrap();
    service
        .put_config("preserved", &json!({"value": "keep"}))
        .unwrap();
    let conn = rusqlite::Connection::open(service.db_path()).unwrap();
    conn.execute("UPDATE schema_metadata SET version = 23", [])
        .unwrap();
    drop(service);

    let error = SystemService::open(&old_root).unwrap_err();
    assert!(error
        .to_string()
        .contains("unsupported pre-release store schema"));
    assert_eq!(schema_markers(&conn), vec![(23, "baseline".to_string())]);
    let before: String = conn
        .query_row(
            "SELECT value_json FROM config_entry WHERE key = 'preserved'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    let fresh = SystemService::open(dir.path().join("profiles/fresh")).unwrap();
    assert_eq!(fresh.doctor().unwrap().schema_version, 28);
    assert!(fresh.get_config("preserved").unwrap().is_none());
    let after: String = conn
        .query_row(
            "SELECT value_json FROM config_entry WHERE key = 'preserved'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(before, after);
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&after).unwrap(),
        json!({"value": "keep"})
    );
}
