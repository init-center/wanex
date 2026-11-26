use rusqlite::{params, Connection};
use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::{
    ForkSession, IngestResource, ReadUsageSummary, SearchSessions, SessionStateTransition,
    SystemService, SystemServiceError,
};

fn seed_turn(
    conn: &Connection,
    session_id: &str,
    turn_id: &str,
    input_id: &str,
    job_id: &str,
    state: &str,
    ts: i64,
) {
    conn.execute(
        "INSERT INTO session_input (
            id, session_id, principal_id, idempotency_key, input_type, intent,
            status, content_json, admitted_content_digest, origin_json, created_at, updated_at
         ) VALUES (?, ?, 'user', ?, 'user', 'normal', 'completed', '[]', 'digest', '{}', ?, ?)",
        params![input_id, session_id, format!("ik_{input_id}"), ts, ts],
    )
    .expect("insert session_input");
    let binding = json!({
        "digest": "digest_v1",
        "createdAt": ts,
        "modelEndpoint": {
            "endpointId": "ep_1",
            "endpointDigest": "ed_1",
            "connection": { "providerId": "anthropic" },
            "protocol": { "id": "anthropic-messages" },
            "model": { "id": "claude-sonnet-4-5" }
        },
        "completion": {},
        "capabilityRoutes": [],
        "resources": [],
        "recovery": { "providerMaxAttempts": 1, "idempotentToolMaxAttempts": 1 }
    });
    conn.execute(
        "INSERT INTO session_turn (
            id, session_id, primary_input_id, job_id, state,
            execution_binding_json, execution_binding_digest, max_steps,
            created_at, updated_at, finished_at
         ) VALUES (?, ?, ?, ?, ?, ?, 'digest_v1', 8, ?, ?, ?)",
        params![
            turn_id,
            session_id,
            input_id,
            job_id,
            state,
            binding.to_string(),
            ts,
            ts,
            if state == "succeeded" { Some(ts) } else { None }
        ],
    )
    .expect("insert session_turn");
}

#[allow(clippy::too_many_arguments)]
fn seed_message(
    conn: &Connection,
    id: &str,
    session_id: &str,
    sequence: i64,
    turn_id: &str,
    input_id: Option<&str>,
    role: &str,
    content: serde_json::Value,
    idempotency_key: Option<&str>,
    ts: i64,
) {
    conn.execute(
        "INSERT INTO session_message (
            id, session_id, sequence, turn_id, attempt_id, input_id, role, status,
            content_json, provider_state_json, execution_binding_digest, idempotency_key,
            created_at, updated_at
         ) VALUES (?, ?, ?, ?, NULL, ?, ?, 'completed', ?, NULL, 'digest_v1', ?, ?, ?)",
        params![
            id,
            session_id,
            sequence,
            turn_id,
            input_id,
            role,
            content.to_string(),
            idempotency_key,
            ts,
            ts
        ],
    )
    .expect("insert session_message");
}

#[test]
fn forks_visible_prefix_excludes_revised_history_and_avoids_usage_double_counting() {
    let dir = tempdir().expect("tempdir");
    let service = SystemService::open(dir.path()).expect("open service");
    let source = service
        .create_session(Some("ses_src"), Some("Design Spec"), Some("agent"), None)
        .expect("create source session");
    let ts = 1_795_400_000_000_i64;

    let conn = Connection::open(service.db_path()).expect("open db");
    conn.pragma_update(None, "foreign_keys", "ON").expect("fk");

    seed_turn(
        &conn,
        &source.id,
        "turn_1",
        "inp_1",
        "job_1",
        "succeeded",
        ts,
    );
    seed_message(
        &conn,
        "msg_1",
        &source.id,
        1,
        "turn_1",
        Some("inp_1"),
        "user",
        json!([{"id": "p1", "type": "text", "text": "Hello Wanex branching"}]),
        Some("session.input.promoted:inp_1"),
        ts + 1,
    );
    seed_message(
        &conn,
        "msg_2",
        &source.id,
        2,
        "turn_1",
        Some("inp_1"),
        "assistant",
        json!([{"id": "p2", "type": "text", "text": "First settled reply"}]),
        Some("assistant:msg_2"),
        ts + 2,
    );

    // Revised/superseded turn (sequences 3..=4)
    seed_turn(
        &conn,
        &source.id,
        "turn_2",
        "inp_2",
        "job_2",
        "succeeded",
        ts + 10,
    );
    seed_message(
        &conn,
        "msg_3",
        &source.id,
        3,
        "turn_2",
        Some("inp_2"),
        "user",
        json!([{"id": "p3", "type": "text", "text": "Superseded question"}]),
        Some("session.input.promoted:inp_2"),
        ts + 11,
    );
    seed_message(
        &conn,
        "msg_4",
        &source.id,
        4,
        "turn_2",
        Some("inp_2"),
        "assistant",
        json!([{"id": "p4", "type": "text", "text": "Superseded answer"}]),
        Some("assistant:msg_4"),
        ts + 12,
    );
    conn.execute(
        "INSERT INTO event_log (id, event_type, scope_session_id, scope_turn_id, payload_json, occurred_at, created_at)
         VALUES ('evt_rev_1', 'session.history.revised', ?, 'turn_3', ?, ?, ?)",
        params![
            source.id,
            json!({"id":"evt_rev_1","sourceMessageId":"msg_3","replacementTurnId":"turn_3","fromSequence":3,"throughSequence":4,"fromTurnCreatedAt":ts+10,"throughTurnCreatedAt":ts+12}).to_string(),
            ts + 15,
            ts + 15,
        ],
    )
    .expect("insert revision event");

    // Replacement turn (sequences 5..=6) + later turn (7..=8)
    seed_turn(
        &conn,
        &source.id,
        "turn_3",
        "inp_3",
        "job_3",
        "succeeded",
        ts + 20,
    );
    seed_message(
        &conn,
        "msg_5",
        &source.id,
        5,
        "turn_3",
        Some("inp_3"),
        "user",
        json!([{"id": "p5", "type": "text", "text": "Compare architecture A vs B"}]),
        Some("session.input.promoted:inp_3"),
        ts + 21,
    );
    seed_message(
        &conn,
        "msg_6",
        &source.id,
        6,
        "turn_3",
        Some("inp_3"),
        "assistant",
        json!([{"id": "p6", "type": "text", "text": "Option A is clean and durable"}]),
        Some("assistant:msg_6"),
        ts + 22,
    );
    seed_turn(
        &conn,
        &source.id,
        "turn_4",
        "inp_4",
        "job_4",
        "succeeded",
        ts + 30,
    );
    seed_message(
        &conn,
        "msg_7",
        &source.id,
        7,
        "turn_4",
        Some("inp_4"),
        "user",
        json!([{"id": "p7", "type": "text", "text": "Later turn after fork point"}]),
        Some("session.input.promoted:inp_4"),
        ts + 31,
    );
    seed_message(
        &conn,
        "msg_8",
        &source.id,
        8,
        "turn_4",
        Some("inp_4"),
        "assistant",
        json!([{"id": "p8", "type": "text", "text": "Future spoiler answer"}]),
        Some("assistant:msg_8"),
        ts + 32,
    );

    // Seed provider_invocation and context_epoch on source
    conn.execute(
        "INSERT INTO session_attempt (id, session_id, turn_id, input_id, job_id, attempt_number, worker_id, lease_token, state, started_at, updated_at, finished_at)
         VALUES ('att_1', ?, 'turn_1', 'inp_1', 'job_1', 1, 'w1', 'l1', 'succeeded', ?, ?, ?)",
        params![source.id, ts, ts, ts],
    )
    .expect("insert attempt");
    conn.execute(
        "INSERT INTO provider_invocation (id, session_id, turn_id, attempt_id, input_id, job_id, step, invocation_number, execution_binding_digest, request_digest, input_resources_json, response_checkpoint_json, state, output_observed, started_at, updated_at, finished_at)
         VALUES ('inv_1', ?, 'turn_1', 'att_1', 'inp_1', 'job_1', 1, 1, 'digest_v1', 'r1', '[]', ?, 'completed', 1, ?, ?, ?)",
        params![
            source.id,
            json!({"usage":{"inputTokens":1200,"outputTokens":300,"totalTokens":1500}}).to_string(),
            ts,
            ts,
            ts
        ],
    )
    .expect("insert invocation");

    let usage_before = service
        .read_usage_summary(&ReadUsageSummary {
            since_ms: None,
            until_ms: None,
        })
        .expect("usage before");
    assert_eq!(usage_before.totals.total_tokens, 1500);

    // Fork through msg_6 (should copy msg_1, msg_2, msg_5, msg_6 -> renumbered 1..=4, skipping revised 3..=4 and future 7..=8)
    let receipt = service
        .fork_session(&ForkSession {
            source_session_id: source.id.clone(),
            through_message_id: Some("msg_6".into()),
            idempotency_key: "fork_key_1".into(),
            title: None,
        })
        .expect("fork session");

    assert!(!receipt.repeated);
    assert_eq!(receipt.copied_message_count, 4);
    assert_eq!(
        receipt.session.title.as_deref(),
        Some("Design Spec (Branch)")
    );
    assert_eq!(
        receipt.session.forked_from_session_id.as_deref(),
        Some("ses_src")
    );
    assert_eq!(receipt.fork.source_session_id, "ses_src");
    assert_eq!(receipt.fork.source_message_id, "msg_6");
    assert_eq!(receipt.fork.source_sequence, 6);
    assert_eq!(receipt.fork.forked_message_count, 4);
    assert!(!receipt.fork.source_deleted);

    let forked_messages = service
        .list_session_messages(&receipt.session.id)
        .expect("list forked messages");
    assert_eq!(forked_messages.len(), 4);
    let sequences: Vec<i64> = forked_messages.iter().map(|m| m.sequence).collect();
    assert_eq!(sequences, vec![1, 2, 3, 4]);
    let texts: Vec<&str> = forked_messages
        .iter()
        .map(|m| m.content[0]["text"].as_str().unwrap())
        .collect();
    assert_eq!(
        texts,
        vec![
            "Hello Wanex branching",
            "First settled reply",
            "Compare architecture A vs B",
            "Option A is clean and durable",
        ]
    );

    // Idempotent replay returns exact same session
    let replay = service
        .fork_session(&ForkSession {
            source_session_id: source.id.clone(),
            through_message_id: Some("msg_6".into()),
            idempotency_key: "fork_key_1".into(),
            title: None,
        })
        .expect("replay fork");
    assert!(replay.repeated);
    assert_eq!(replay.session.id, receipt.session.id);

    // Reusing key for different branch point fails with Conflict
    let conflict = service.fork_session(&ForkSession {
        source_session_id: source.id.clone(),
        through_message_id: Some("msg_2".into()),
        idempotency_key: "fork_key_1".into(),
        title: None,
    });
    assert!(matches!(conflict, Err(SystemServiceError::Conflict(_))));

    // Usage summary is NOT double-counted and forked session hasUsage == false
    let usage_after = service
        .read_usage_summary(&ReadUsageSummary {
            since_ms: None,
            until_ms: None,
        })
        .expect("usage after");
    assert_eq!(usage_after.totals, usage_before.totals);
    let accounting = service
        .read_session_accounting(&receipt.session.id, 1, false, None, None)
        .expect("forked accounting");
    assert_eq!(accounting["hasUsage"], json!(false));

    // Lineage is exposed on both source and child read_session_history
    let child_history = service
        .read_session_history(&receipt.session.id)
        .expect("child history");
    assert_eq!(child_history["fork"]["sourceSessionId"], json!("ses_src"));
    assert_eq!(child_history["fork"]["forkedMessageCount"], json!(4));
    assert_eq!(child_history["fork"]["sourceDeleted"], json!(false));

    let source_history = service
        .read_session_history(&source.id)
        .expect("source history");
    let children = source_history["childForks"].as_array().expect("childForks");
    assert_eq!(children.len(), 1);
    assert_eq!(children[0]["sessionId"], json!(receipt.session.id));
    assert_eq!(children[0]["sourceMessageId"], json!("msg_6"));

    // FTS5 search indexes forked session messages
    let hits = service
        .search_sessions(&SearchSessions {
            query: "Option A is clean".into(),
            include_archived: false,
            limit: Some(10),
            ..Default::default()
        })
        .expect("search sessions");
    assert!(hits.iter().any(|h| h.session_id == receipt.session.id));
}

#[test]
fn rejects_unfinished_session_and_mid_tool_call_boundaries() {
    let dir = tempdir().expect("tempdir");
    let service = SystemService::open(dir.path()).expect("open service");
    let source = service
        .create_session(Some("ses_tools"), Some("Tool Flow"), Some("agent"), None)
        .expect("create session");
    let ts = 1_795_400_100_000_i64;

    let conn = Connection::open(service.db_path()).expect("open db");
    conn.pragma_update(None, "foreign_keys", "ON").expect("fk");

    // 1. Running turn blocks fork
    seed_turn(&conn, &source.id, "turn_r", "inp_r", "job_r", "running", ts);
    seed_message(
        &conn,
        "msg_r1",
        &source.id,
        1,
        "turn_r",
        Some("inp_r"),
        "user",
        json!([{"id": "p1", "type": "text", "text": "Run tool"}]),
        Some("session.input.promoted:inp_r"),
        ts + 1,
    );
    let busy_err = service.fork_session(&ForkSession {
        source_session_id: source.id.clone(),
        through_message_id: None,
        idempotency_key: "fork_busy".into(),
        title: None,
    });
    assert!(matches!(busy_err, Err(SystemServiceError::Conflict(_))));

    // Settle turn_r with assistant(tool_call) -> tool(tool_result) -> assistant(final)
    conn.execute(
        "UPDATE session_turn SET state = 'succeeded', finished_at = ? WHERE id = 'turn_r'",
        params![ts + 10],
    )
    .expect("settle turn");
    seed_message(
        &conn,
        "msg_r2",
        &source.id,
        2,
        "turn_r",
        Some("inp_r"),
        "assistant",
        json!([{"id": "tc1", "type": "tool_call", "toolCallId": "call_1", "toolName": "read_file", "arguments": {}}]),
        Some("assistant:msg_r2"),
        ts + 2,
    );
    seed_message(
        &conn,
        "msg_r3",
        &source.id,
        3,
        "turn_r",
        Some("inp_r"),
        "tool",
        json!([{"id": "tr1", "type": "tool_result", "toolCallId": "call_1", "isError": false, "content": [{"type":"text","text":"ok"}]}]),
        Some("tool:msg_r3"),
        ts + 3,
    );
    seed_message(
        &conn,
        "msg_r4",
        &source.id,
        4,
        "turn_r",
        Some("inp_r"),
        "assistant",
        json!([{"id": "p4", "type": "text", "text": "Done reading"}]),
        Some("assistant:msg_r4"),
        ts + 4,
    );

    // Forking at msg_r2 (before tool_result) must fail!
    let mid_tool_err = service.fork_session(&ForkSession {
        source_session_id: source.id.clone(),
        through_message_id: Some("msg_r2".into()),
        idempotency_key: "fork_mid_tool".into(),
        title: None,
    });
    assert!(matches!(mid_tool_err, Err(SystemServiceError::Conflict(_))));

    // Forking at msg_r4 (after tool_result + final assistant text) succeeds!
    let ok = service
        .fork_session(&ForkSession {
            source_session_id: source.id.clone(),
            through_message_id: Some("msg_r4".into()),
            idempotency_key: "fork_settled_tool".into(),
            title: Some("Custom Tool Branch".into()),
        })
        .expect("fork settled tool turn");
    assert_eq!(ok.copied_message_count, 4);
    assert_eq!(ok.session.title.as_deref(), Some("Custom Tool Branch"));
}

#[test]
fn deleting_source_or_fork_preserves_shared_attachments_and_updates_lineage_cleanly() {
    let dir = tempdir().expect("tempdir");
    let service = SystemService::open(dir.path()).expect("open service");
    let source = service
        .create_session(
            Some("ses_att_src"),
            Some("Attachment Thread"),
            Some("agent"),
            None,
        )
        .expect("create source");
    let resource = service
        .ingest_resource(&IngestResource {
            id: Some("res_shared_1".into()),
            logical_path: Some("uploads/spec.txt".into()),
            content: b"shared spec content".to_vec(),
            kind: Some("file".into()),
            origin: Some("user_upload".into()),
            media_type: Some("text/plain".into()),
            label: Some("spec.txt".into()),
            source: None,
            metadata: None,
            width: None,
            height: None,
            duration_ms: None,
            expected_sha256: None,
        })
        .expect("ingest resource");

    let ts = 1_795_400_200_000_i64;
    let conn = Connection::open(service.db_path()).expect("open db");
    conn.pragma_update(None, "foreign_keys", "ON").expect("fk");

    seed_turn(
        &conn,
        &source.id,
        "turn_a1",
        "inp_a1",
        "job_a1",
        "succeeded",
        ts,
    );
    seed_message(
        &conn,
        "msg_a1",
        &source.id,
        1,
        "turn_a1",
        Some("inp_a1"),
        "user",
        json!([
            {"id": "p1", "type": "text", "text": "See attached"},
            {"id": "p2", "type": "resource", "resourceId": resource.id, "sha256": resource.sha256, "sizeBytes": resource.size_bytes, "kind": "file", "mediaType": "text/plain"}
        ]),
        Some("session.input.promoted:inp_a1"),
        ts + 1,
    );
    seed_message(
        &conn,
        "msg_a2",
        &source.id,
        2,
        "turn_a1",
        Some("inp_a1"),
        "assistant",
        json!([{"id": "p3", "type": "text", "text": "Reviewed spec.txt"}]),
        Some("assistant:msg_a2"),
        ts + 2,
    );

    let fork1 = service
        .fork_session(&ForkSession {
            source_session_id: source.id.clone(),
            through_message_id: None,
            idempotency_key: "fork_att_1".into(),
            title: Some("Branch 1".into()),
        })
        .expect("fork 1");
    let fork2 = service
        .fork_session(&ForkSession {
            source_session_id: source.id.clone(),
            through_message_id: None,
            idempotency_key: "fork_att_2".into(),
            title: Some("Branch 2".into()),
        })
        .expect("fork 2");

    // Sibling branch provenance is exposed on both forks before deletion
    let fork1_with_sibling = service
        .read_session_history(&fork1.session.id)
        .expect("fork1 history with sibling");
    let siblings = fork1_with_sibling["fork"]["siblings"]
        .as_array()
        .expect("fork1 siblings");
    assert_eq!(siblings.len(), 1);
    assert_eq!(siblings[0]["sessionId"], json!(fork2.session.id));
    assert_eq!(siblings[0]["title"], json!("Branch 2"));

    // Archive and delete fork2 -> source still has fork1, attachment stays intact!
    let archived_f2 = service
        .archive_session(&SessionStateTransition {
            session_id: fork2.session.id.clone(),
            expected_revision: fork2.session.revision,
        })
        .expect("archive fork2");
    service
        .delete_archived_session(&SessionStateTransition {
            session_id: archived_f2.id.clone(),
            expected_revision: archived_f2.revision,
        })
        .expect("delete fork2");

    let source_history = service
        .read_session_history(&source.id)
        .expect("source history after deleting fork2");
    assert_eq!(source_history["childForks"].as_array().unwrap().len(), 1);
    let kept_chunk = service
        .read_resource_content(&resource.id, &resource.sha256, 0, 1024)
        .expect("read shared resource after deleting fork2")
        .expect("shared resource present");
    assert_eq!(kept_chunk.content, b"shared spec content");

    // Archive and delete SOURCE -> succeeds with foreign_keys=ON, shared attachment STILL exists for fork1,
    // and fork1 reports sourceDeleted = true!
    let archived_src = service
        .archive_session(&SessionStateTransition {
            session_id: source.id.clone(),
            expected_revision: source.revision,
        })
        .expect("archive source");
    service
        .delete_archived_session(&SessionStateTransition {
            session_id: archived_src.id.clone(),
            expected_revision: archived_src.revision,
        })
        .expect("delete source");

    let survived_chunk = service
        .read_resource_content(&resource.id, &resource.sha256, 0, 1024)
        .expect("read shared resource after deleting source")
        .expect("shared resource preserved for fork1");
    assert_eq!(survived_chunk.content, b"shared spec content");
    let fork1_history = service
        .read_session_history(&fork1.session.id)
        .expect("fork1 history after source deleted");
    assert_eq!(fork1_history["fork"]["sourceDeleted"], json!(true));
    assert!(fork1_history["fork"].get("sourceSessionTitle").is_none());
}
