use super::*;
use tempfile::tempdir;

fn event(conn: &Connection, id: &str, session: &str) {
    conn.execute("INSERT INTO event_log(id,event_type,scope_session_id,payload_json,occurred_at,created_at) VALUES (?,'provider.call.accounted',?,'{}',1,1)",params![id,session]).unwrap();
}

#[test]
fn source_clock_is_transactional_and_summary_survives_restart() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let mut conn = service.connect().unwrap();
    let empty = service
        .read_session_accounting("one", 1, false, None, None)
        .unwrap();
    assert_eq!(empty["hasUsage"], false);
    {
        let tx = conn.transaction().unwrap();
        event(&tx, "rollback", "one");
    }
    assert_eq!(
        service
            .read_session_accounting("one", 1, false, None, None)
            .unwrap(),
        empty
    );
    event(&conn, "first", "one");
    event(&conn, "foreign", "two");
    let snapshot = service
        .read_session_accounting("one", 1, true, None, None)
        .unwrap();
    assert_eq!(snapshot["changes"].as_array().unwrap().len(), 1);
    let seq = snapshot["revision"].as_i64().unwrap();
    assert!(service
        .checkpoint_session_accounting(
            "one",
            1,
            seq,
            0,
            &json!({"totalTokens":12}),
            &json!({"fold":1})
        )
        .unwrap());
    drop(conn);
    drop(service);
    let reopened = SystemService::open(dir.path()).unwrap();
    let summary = reopened
        .read_session_accounting("one", 1, false, None, None)
        .unwrap();
    assert_eq!(summary["checkpoint"]["summary"]["totalTokens"], 12);
    assert!(summary["checkpoint"].get("state").is_none());
    let current = reopened
        .read_session_accounting("one", 1, true, None, None)
        .unwrap();
    assert!(current["checkpoint"].get("state").is_none());
    assert!(current["changes"].as_array().unwrap().is_empty());
    assert!(reopened
        .read_session_accounting("one", 2, false, None, None)
        .unwrap()
        .get("checkpoint")
        .is_none());
    event(&reopened.connect().unwrap(), "second", "one");
    assert!(!reopened
        .checkpoint_session_accounting("one", 1, seq, 0, &Value::Null, &Value::Null)
        .unwrap());
    let delta = reopened
        .read_session_accounting("one", 1, true, None, None)
        .unwrap();
    assert_eq!(delta["changes"].as_array().unwrap().len(), 1);
    assert_eq!(delta["changes"][0]["id"], "second");
    assert!(reopened
        .read_session_accounting("one", 1, true, None, Some(seq))
        .unwrap()
        .get("changes")
        .is_none());
}

#[test]
fn pagination_and_rewrite_fences_do_not_drop_or_replay_sources() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let conn = service.connect().unwrap();
    for i in 0..600 {
        event(&conn, &format!("event-{i}"), "one");
    }
    let mut cursor = None;
    let mut count = 0;
    let mut expected = None;
    loop {
        let page = service
            .read_session_accounting("one", 1, true, cursor, expected)
            .unwrap();
        expected = page["revision"].as_i64();
        count += page["changes"].as_array().unwrap().len();
        if page["hasMore"] == false {
            break;
        }
        cursor = page["throughRevision"].as_i64();
    }
    assert_eq!(count, 600);
    assert!(service
        .checkpoint_session_accounting("one", 1, expected.unwrap(), 0, &json!(1), &json!(1))
        .unwrap());
    conn.execute("DELETE FROM event_log WHERE id='event-599'", [])
        .unwrap();
    let reset = service
        .read_session_accounting("one", 1, true, None, None)
        .unwrap();
    assert!(reset.get("checkpoint").is_none());
    assert!(reset["resetRevision"].as_i64().unwrap() > expected.unwrap());
    assert_eq!(reset["changes"].as_array().unwrap().len(), 256);
}

#[test]
fn installed_cache_bootstraps_existing_sources_once_and_rebuilds_after_loss() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let conn = service.connect().unwrap();
    event(&conn, "before", "one");
    conn.execute_batch("DROP TABLE session_accounting_format; DROP TABLE session_accounting_change; DROP TABLE session_accounting_checkpoint;").unwrap();
    drop(conn);
    drop(service);
    let service = SystemService::open(dir.path()).unwrap();
    let page = service
        .read_session_accounting("one", 1, true, None, None)
        .unwrap();
    assert_eq!(page["changes"].as_array().unwrap().len(), 1);
    let reopened = SystemService::open(dir.path()).unwrap();
    assert_eq!(
        page,
        reopened
            .read_session_accounting("one", 1, true, None, None)
            .unwrap()
    );
}
