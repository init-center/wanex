use rusqlite::Connection;
use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::{SearchSessions, SessionScope, SessionStateTransition, SystemService};

#[allow(clippy::too_many_arguments)]
fn seed_message_with_origin(
    db_path: &std::path::Path,
    id: &str,
    session_id: &str,
    sequence: i64,
    role: &str,
    content: serde_json::Value,
    created_at: i64,
    principal_id: &str,
    origin: serde_json::Value,
) {
    let conn = Connection::open(db_path).expect("open sqlite db");
    conn.pragma_update(None, "foreign_keys", "ON")
        .expect("enable foreign_keys");
    let input_id = format!("inp_{id}");
    let turn_id = format!("turn_{id}");
    let job_id = format!("job_{id}");
    conn.execute(
        "INSERT INTO session_input (
            id, session_id, principal_id, idempotency_key, input_type, intent,
            status, content_json, admitted_content_digest, origin_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'user', 'normal', 'completed', ?, 'digest', ?, ?, ?)",
        rusqlite::params![
            input_id,
            session_id,
            principal_id,
            input_id,
            content.to_string(),
            origin.to_string(),
            created_at,
            created_at
        ],
    )
    .expect("insert session_input");
    conn.execute(
        "INSERT INTO session_turn (
            id, session_id, primary_input_id, job_id, state,
            execution_binding_json, execution_binding_digest, max_steps,
            created_at, updated_at, finished_at
        ) VALUES (?, ?, ?, ?, 'succeeded', '{}', 'digest', 4, ?, ?, ?)",
        rusqlite::params![
            turn_id, session_id, input_id, job_id, created_at, created_at, created_at
        ],
    )
    .expect("insert session_turn");
    conn.execute(
        "INSERT INTO session_message (
            id, session_id, sequence, turn_id, attempt_id, input_id, role,
            status, content_json, provider_state_json, execution_binding_digest,
            idempotency_key, created_at, updated_at, output_phase
        ) VALUES (?, ?, ?, ?, NULL, ?, ?, 'completed', ?, NULL, 'digest', NULL, ?, ?, NULL)",
        rusqlite::params![
            id,
            session_id,
            sequence,
            turn_id,
            input_id,
            role,
            content.to_string(),
            created_at,
            created_at
        ],
    )
    .expect("insert session_message");
}

fn seed_message(
    db_path: &std::path::Path,
    id: &str,
    session_id: &str,
    sequence: i64,
    role: &str,
    content: serde_json::Value,
    created_at: i64,
) {
    seed_message_with_origin(
        db_path,
        id,
        session_id,
        sequence,
        role,
        content,
        created_at,
        "wanex-app-user",
        json!({}),
    );
}

#[test]
fn searches_titles_and_messages_across_english_code_cjk_and_archived_sessions() {
    let dir = tempdir().expect("tempdir");
    let service = SystemService::open(dir.path()).expect("open service");

    let active = service
        .create_session(
            Some("ses_active"),
            Some("SQLite 定时任务设计"),
            Some("agent"),
            None,
        )
        .expect("create active session");
    let archived = service
        .create_session(
            Some("ses_archived"),
            Some("Legacy Billing Notes"),
            Some("agent"),
            None,
        )
        .expect("create archived session");
    let child = service
        .create_session(
            Some("ses_child"),
            Some("Child Worker"),
            Some("agent"),
            Some(&SessionScope {
                kind: "agent_task".into(),
                id: "graph_1".into(),
            }),
        )
        .expect("create child session");

    seed_message(
        service.db_path(),
        "msg_1",
        &active.id,
        1,
        "user",
        json!([{ "type": "text", "text": "帮我优化 window-state.ts 的多显示器边界裁剪和 FTS5 索引" }]),
        1_000,
    );
    seed_message(
        service.db_path(),
        "msg_2",
        &active.id,
        2,
        "tool",
        json!([{ "type": "text", "text": "INTERNAL_SECRET_TOOL_NOISE_999" }]),
        1_001,
    );
    seed_message(
        service.db_path(),
        "msg_3",
        &archived.id,
        1,
        "assistant",
        json!([{ "type": "text", "text": "Invoice reconciliation finished for Q4-2026: \"status=ok\"." }]),
        2_000,
    );
    seed_message(
        service.db_path(),
        "msg_4",
        &child.id,
        1,
        "assistant",
        json!([{ "type": "text", "text": "window-state.ts child worker output" }]),
        2_001,
    );

    let archived = service
        .archive_session(&SessionStateTransition {
            session_id: archived.id.clone(),
            expected_revision: archived.revision,
        })
        .expect("archive session");

    // 1. Code identifier with hyphen via FTS5 trigram excludes child sessions and tool noise.
    let hits = service
        .search_sessions(&SearchSessions {
            query: "window-state.ts".into(),
            include_archived: true,
            limit: Some(10),
            ..Default::default()
        })
        .expect("search code token");
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].session_id, active.id);
    assert_eq!(hits[0].matched_in, "message");
    assert_eq!(hits[0].source_kind.as_deref(), Some("desktop"));
    assert_eq!(hits[0].match_count, Some(1));
    assert!(hits[0]
        .snippet
        .as_deref()
        .unwrap_or("")
        .contains("window-state.ts"));

    // 2. Tool messages are never indexed.
    let tool_hits = service
        .search_sessions(&SearchSessions {
            query: "INTERNAL_SECRET_TOOL_NOISE_999".into(),
            include_archived: true,
            limit: Some(10),
            ..Default::default()
        })
        .expect("search tool noise");
    assert!(tool_hits.is_empty());

    // 3. CJK 3+ char FTS5 trigram, 2-char short query, and multi-term mixed query all match cleanly.
    let cjk_long = service
        .search_sessions(&SearchSessions {
            query: "多显示器".into(),
            include_archived: false,
            limit: Some(10),
            ..Default::default()
        })
        .expect("search cjk 4 chars");
    assert_eq!(cjk_long.len(), 1);
    assert_eq!(cjk_long[0].session_id, active.id);

    let cjk_short = service
        .search_sessions(&SearchSessions {
            query: "索引".into(),
            include_archived: false,
            limit: Some(10),
            ..Default::default()
        })
        .expect("search cjk 2 chars");
    assert_eq!(cjk_short.len(), 1);
    assert_eq!(cjk_short[0].session_id, active.id);

    let multi_mixed = service
        .search_sessions(&SearchSessions {
            query: "多显示器 索引 FTS5".into(),
            include_archived: false,
            limit: Some(10),
            ..Default::default()
        })
        .expect("search multi-term mixed short + trigram");
    assert_eq!(multi_mixed.len(), 1);
    assert_eq!(multi_mixed[0].session_id, active.id);

    // 4. Multi-word title match works even when words are not adjacent.
    let title_hits = service
        .search_sessions(&SearchSessions {
            query: "sqlite 设计".into(),
            include_archived: true,
            limit: Some(10),
            ..Default::default()
        })
        .expect("search multi-word title");
    assert_eq!(title_hits.len(), 1);
    assert_eq!(title_hits[0].matched_in, "title");

    // 5. Archived sessions respect include_archived, archived_only, and quoted phrases safely.
    let excluded = service
        .search_sessions(&SearchSessions {
            query: "\"status=ok\"".into(),
            include_archived: false,
            limit: Some(10),
            ..Default::default()
        })
        .expect("search archived excluded");
    assert!(excluded.is_empty());

    let included = service
        .search_sessions(&SearchSessions {
            query: "\"status=ok\"".into(),
            include_archived: true,
            limit: Some(10),
            ..Default::default()
        })
        .expect("search archived included");
    assert_eq!(included.len(), 1);
    assert_eq!(included[0].session_id, archived.id);
    assert_eq!(included[0].status, "archived");

    let archived_only = service
        .search_sessions(&SearchSessions {
            query: "reconciliation".into(),
            include_archived: false,
            archived_only: Some(true),
            limit: Some(10),
            ..Default::default()
        })
        .expect("search archived_only");
    assert_eq!(archived_only.len(), 1);
    assert_eq!(archived_only[0].session_id, archived.id);

    // 6. Deleting an archived session synchronously purges its indexed search docs and metadata.
    service
        .delete_archived_session(&SessionStateTransition {
            session_id: archived.id.clone(),
            expected_revision: archived.revision,
        })
        .expect("delete archived session");

    let after_delete = service
        .search_sessions(&SearchSessions {
            query: "reconciliation".into(),
            include_archived: true,
            limit: Some(10),
            ..Default::default()
        })
        .expect("search after delete");
    assert!(after_delete.is_empty());

    let conn = Connection::open(service.db_path()).expect("open db");
    let remaining_docs: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM session_search_doc WHERE session_id = ?",
            rusqlite::params![archived.id],
            |row| row.get(0),
        )
        .expect("count search docs");
    let remaining_meta: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM session_search_meta WHERE session_id = ?",
            rusqlite::params![archived.id],
            |row| row.get(0),
        )
        .expect("count search meta");
    assert_eq!(remaining_docs, 0);
    assert_eq!(remaining_meta, 0);
}

#[test]
fn supports_structured_filters_match_counts_filter_browse_and_v1_upgrade() {
    let dir = tempdir().expect("tempdir");
    let service = SystemService::open(dir.path()).expect("open service");

    let desktop_default = service
        .create_session(
            Some("ses_desk"),
            Some("Deploy Checklist"),
            Some("agent"),
            None,
        )
        .expect("create desktop session");
    let tg_reviewer = service
        .create_session(
            Some("ses_tg"),
            Some("Telegram Code Review"),
            Some("agent"),
            None,
        )
        .expect("create telegram session");
    let wx_writer = service
        .create_session(
            Some("ses_wx"),
            Some("WeChat Weekly Draft"),
            Some("agent"),
            None,
        )
        .expect("create wechat session");

    seed_message_with_origin(
        service.db_path(),
        "m_desk_1",
        &desktop_default.id,
        1,
        "user",
        json!([{ "type": "text", "text": "Please review deploy pipeline rollback steps." }]),
        10_000,
        "wanex-app-user",
        json!({ "kind": "interactive", "sourceRef": "assistant", "metadata": {} }),
    );
    seed_message_with_origin(
        service.db_path(),
        "m_desk_2",
        &desktop_default.id,
        2,
        "assistant",
        json!([{ "type": "text", "text": "The deploy checklist includes verifying rollback hooks." }]),
        10_500,
        "wanex-app-user",
        json!({ "kind": "interactive", "sourceRef": "assistant", "metadata": {} }),
    );
    seed_message_with_origin(
        service.db_path(),
        "m_tg_1",
        &tg_reviewer.id,
        1,
        "user",
        json!([{ "type": "text", "text": "Check deploy latency on staging cluster." }]),
        20_000,
        "channel:ch_telegram_1:chat_42",
        json!({ "kind": "interactive", "sourceRef": "assistant", "metadata": { "assistantId": "asst_reviewer", "assistantRevision": 1 } }),
    );
    seed_message_with_origin(
        service.db_path(),
        "m_tg_2",
        &tg_reviewer.id,
        2,
        "assistant",
        json!([{ "type": "text", "text": "Staging deploy latency spiked after connection pool changes." }]),
        20_500,
        "channel:ch_telegram_1:chat_42",
        json!({ "kind": "interactive", "sourceRef": "assistant", "metadata": { "assistantId": "asst_reviewer", "assistantRevision": 1 } }),
    );
    seed_message_with_origin(
        service.db_path(),
        "m_wx_1",
        &wx_writer.id,
        1,
        "user",
        json!([{ "type": "text", "text": "帮我整理本周 deploy 发布周报" }]),
        30_000,
        "channel:ch_wechat_9:peer_7",
        json!({ "kind": "interactive", "sourceRef": "assistant", "metadata": { "assistantId": "asst_writer", "assistantRevision": 2 } }),
    );

    // 1. Multi-hit session reports exact match_count and metadata.
    let all_deploy = service
        .search_sessions(&SearchSessions {
            query: "deploy".into(),
            include_archived: true,
            limit: Some(10),
            ..Default::default()
        })
        .expect("search all deploy");
    assert_eq!(all_deploy.len(), 3);
    let tg_hit = all_deploy
        .iter()
        .find(|h| h.session_id == tg_reviewer.id)
        .unwrap();
    assert_eq!(tg_hit.assistant_id.as_deref(), Some("asst_reviewer"));
    assert_eq!(tg_hit.source_kind.as_deref(), Some("channel"));
    assert_eq!(tg_hit.channel_id.as_deref(), Some("ch_telegram_1"));
    assert_eq!(tg_hit.match_count, Some(2));

    // 2. Role filter restricts strictly to matching speaker messages (no title-only fallback).
    let assistant_only = service
        .search_sessions(&SearchSessions {
            query: "deploy".into(),
            role: Some("assistant".into()),
            limit: Some(10),
            ..Default::default()
        })
        .expect("search assistant role");
    assert_eq!(assistant_only.len(), 2);
    assert!(assistant_only
        .iter()
        .all(|hit| hit.message_role.as_deref() == Some("assistant")));

    // 3. Time range filter restricts message timestamps precisely.
    let time_window = service
        .search_sessions(&SearchSessions {
            query: "deploy".into(),
            since_ms: Some(15_000),
            until_ms: Some(25_000),
            limit: Some(10),
            ..Default::default()
        })
        .expect("search time window");
    assert_eq!(time_window.len(), 1);
    assert_eq!(time_window[0].session_id, tg_reviewer.id);

    // 4. Assistant filter supports both explicit assistant IDs and "default".
    let default_only = service
        .search_sessions(&SearchSessions {
            query: "deploy".into(),
            assistant_id: Some("default".into()),
            limit: Some(10),
            ..Default::default()
        })
        .expect("search default assistant");
    assert_eq!(default_only.len(), 1);
    assert_eq!(default_only[0].session_id, desktop_default.id);

    let reviewer_only = service
        .search_sessions(&SearchSessions {
            query: "deploy".into(),
            assistant_id: Some("asst_reviewer".into()),
            limit: Some(10),
            ..Default::default()
        })
        .expect("search custom assistant");
    assert_eq!(reviewer_only.len(), 1);
    assert_eq!(reviewer_only[0].session_id, tg_reviewer.id);

    // 5. Source kind and specific channel_id filters.
    let channels_only = service
        .search_sessions(&SearchSessions {
            query: "deploy".into(),
            source_kind: Some("channel".into()),
            limit: Some(10),
            ..Default::default()
        })
        .expect("search channel source");
    assert_eq!(channels_only.len(), 2);

    let wechat_only = service
        .search_sessions(&SearchSessions {
            query: "".into(),
            channel_id: Some("ch_wechat_9".into()),
            limit: Some(10),
            ..Default::default()
        })
        .expect("filter-only browse by channel_id");
    assert_eq!(wechat_only.len(), 1);
    assert_eq!(wechat_only[0].session_id, wx_writer.id);
    assert_eq!(wechat_only[0].channel_id.as_deref(), Some("ch_wechat_9"));

    // 6. Empty query without filters still fails closed.
    let empty_err = service
        .search_sessions(&SearchSessions {
            query: "   ".into(),
            ..Default::default()
        })
        .expect_err("empty query without filters must fail");
    assert!(empty_err.to_string().contains("1 to 200"));

    // 7. Invalid role/source/time range fail closed.
    assert!(service
        .search_sessions(&SearchSessions {
            query: "deploy".into(),
            role: Some("tool".into()),
            ..Default::default()
        })
        .is_err());
    assert!(service
        .search_sessions(&SearchSessions {
            query: "deploy".into(),
            source_kind: Some("ftp".into()),
            ..Default::default()
        })
        .is_err());
    assert!(service
        .search_sessions(&SearchSessions {
            query: "deploy".into(),
            since_ms: Some(50_000),
            until_ms: Some(10_000),
            ..Default::default()
        })
        .is_err());

    // 8. Simulate an existing format v1 DB and verify transparent upgrade to v2 on reopen.
    {
        let conn = Connection::open(service.db_path()).expect("open db");
        conn.execute_batch(
            "DROP TABLE session_search_meta;
             DELETE FROM session_search_format;
             INSERT INTO session_search_format(version) VALUES (1);",
        )
        .expect("simulate v1 db");
    }
    let reopened = SystemService::open(dir.path()).expect("reopen triggers v2 upgrade");
    let upgraded_hits = reopened
        .search_sessions(&SearchSessions {
            query: "".into(),
            channel_id: Some("ch_telegram_1".into()),
            limit: Some(10),
            ..Default::default()
        })
        .expect("search after v1->v2 upgrade");
    assert_eq!(upgraded_hits.len(), 1);
    assert_eq!(upgraded_hits[0].session_id, tg_reviewer.id);
}
