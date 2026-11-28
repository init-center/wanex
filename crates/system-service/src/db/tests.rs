use super::*;
use serde_json::json;
use tempfile::tempdir;

#[test]
fn reused_connection_observes_external_commits_without_retaining_a_read_snapshot() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let writer = SystemService::open(dir.path()).unwrap();
    // A temporary table identifies this connection without relying on timing.
    service
        .connect()
        .unwrap()
        .execute_batch("CREATE TEMP TABLE connection_marker (value INTEGER)")
        .unwrap();
    assert_eq!(service.get_config("fresh").unwrap(), None);
    writer.put_config("fresh", &json!(1)).unwrap();
    assert_eq!(service.get_config("fresh").unwrap(), Some(json!(1)));
    writer.put_config("fresh", &json!(2)).unwrap();
    assert_eq!(service.get_config("fresh").unwrap(), Some(json!(2)));
    assert_eq!(
        service
            .connect()
            .unwrap()
            .query_row("SELECT COUNT(*) FROM connection_marker", [], |row| row
                .get::<_, i64>(0))
            .unwrap(),
        0
    );
}

#[test]
fn abandoned_transaction_is_rolled_back_and_its_lock_is_released() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    {
        let conn = service.connect().unwrap();
        conn.execute_batch(
            "BEGIN IMMEDIATE;
             INSERT INTO config_entry (key, value_json, revision, updated_at)
             VALUES ('uncommitted', '1', 1, 1)",
        )
        .unwrap();
        assert!(!conn.is_autocommit());
    }
    assert_eq!(service.get_config("uncommitted").unwrap(), None);
    // A different service must be able to acquire the write lock immediately.
    let writer = SystemService::open(dir.path()).unwrap();
    writer.put_config("committed", &json!(true)).unwrap();
    assert_eq!(service.get_config("committed").unwrap(), Some(json!(true)));
}

#[test]
fn nested_borrowers_do_not_share_a_transaction_or_hold_the_pool_mutex() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let first = service.connect().unwrap();
    first.execute_batch("BEGIN").unwrap();
    let mut second = service.connect().unwrap();
    assert!(second.is_autocommit());
    let transaction = second.transaction().unwrap();
    transaction.rollback().unwrap();
    assert!(!first.is_autocommit());
    first.execute_batch("ROLLBACK").unwrap();
}

#[test]
fn connection_applies_wal_normal_sync_foreign_keys_and_resets_busy_timeout() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    {
        let conn = service
            .connect_with_busy_timeout(Duration::from_millis(1))
            .unwrap();
        assert_eq!(
            conn.query_row("PRAGMA busy_timeout", [], |row| row.get::<_, i64>(0))
                .unwrap(),
            1
        );
        assert_eq!(
            conn.query_row("PRAGMA foreign_keys", [], |row| row.get::<_, i64>(0))
                .unwrap(),
            1
        );
        // PRAGMA synchronous = NORMAL maps to 1 in SQLite.
        assert_eq!(
            conn.query_row("PRAGMA synchronous", [], |row| row.get::<_, i64>(0))
                .unwrap(),
            1
        );
        let journal_mode: String = conn
            .query_row("PRAGMA journal_mode", [], |row| row.get(0))
            .unwrap();
        assert_eq!(journal_mode.to_ascii_lowercase(), "wal");
    }
    let conn = service.connect().unwrap();
    assert_eq!(
        conn.query_row("PRAGMA busy_timeout", [], |row| row.get::<_, i64>(0))
            .unwrap(),
        5000
    );
    assert_eq!(
        conn.query_row("PRAGMA foreign_keys", [], |row| row.get::<_, i64>(0))
            .unwrap(),
        1
    );
}
