use rusqlite::Connection;
use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::{ReadUsageSummary, SystemService};

#[test]
fn aggregates_provider_invocations_and_deduplicates_accounted_calls_by_model_and_day() {
    let dir = tempdir().expect("tempdir");
    let service = SystemService::open(dir.path()).expect("open service");
    let s1 = service
        .create_session(Some("ses_u1"), Some("Usage 1"), Some("agent"), None)
        .expect("create s1");
    let s2 = service
        .create_session(Some("ses_u2"), Some("Usage 2"), Some("agent"), None)
        .expect("create s2");

    // 2026-11-22 10:00:00 UTC and 2026-11-23 10:00:00 UTC
    let day1 = 1_795_341_600_000_i64;
    let day2 = 1_795_428_000_000_i64;

    let conn = Connection::open(service.db_path()).expect("open db");
    conn.pragma_update(None, "foreign_keys", "ON")
        .expect("enable fk");

    // Seed session_input + session_turn + session_attempt + provider_invocation for s1 on day1.
    conn.execute(
        "INSERT INTO session_input (id, session_id, principal_id, idempotency_key, input_type, intent, status, content_json, admitted_content_digest, origin_json, created_at, updated_at)
         VALUES ('inp_1', ?, 'user', 'ik_1', 'user', 'normal', 'completed', '[]', 'd', '{}', ?, ?)",
        rusqlite::params![s1.id, day1, day1],
    ).expect("insert input");
    let binding = json!({
        "modelEndpoint": {
            "connection": { "providerId": "anthropic" },
            "model": { "id": "claude-sonnet-4-5" }
        }
    });
    conn.execute(
        "INSERT INTO session_turn (id, session_id, primary_input_id, job_id, state, execution_binding_json, execution_binding_digest, max_steps, created_at, updated_at, finished_at)
         VALUES ('turn_1', ?, 'inp_1', 'job_1', 'succeeded', ?, 'd', 4, ?, ?, ?)",
        rusqlite::params![s1.id, binding.to_string(), day1, day1, day1],
    ).expect("insert turn");
    conn.execute(
        "INSERT INTO session_attempt (id, session_id, turn_id, input_id, job_id, attempt_number, worker_id, lease_token, state, started_at, updated_at, finished_at)
         VALUES ('att_1', ?, 'turn_1', 'inp_1', 'job_1', 1, 'worker_1', 'lease_1', 'succeeded', ?, ?, ?)",
        rusqlite::params![s1.id, day1, day1, day1],
    ).expect("insert attempt");
    let checkpoint = json!({
        "usage": {
            "inputTokens": 2000,
            "outputTokens": 500,
            "totalTokens": 2500,
            "cacheReadInputTokens": 800,
            "reasoningTokens": 120
        }
    });
    conn.execute(
        "INSERT INTO provider_invocation (id, session_id, turn_id, attempt_id, input_id, job_id, step, invocation_number, execution_binding_digest, request_digest, input_resources_json, response_checkpoint_json, state, output_observed, started_at, updated_at, finished_at)
         VALUES ('inv_1', ?, 'turn_1', 'att_1', 'inp_1', 'job_1', 1, 1, 'd', 'r', '[]', ?, 'completed', 1, ?, ?, ?)",
        rusqlite::params![s1.id, checkpoint.to_string(), day1, day1, day1],
    ).expect("insert invocation");

    // Seed two provider.call.accounted snapshots for the SAME callId on day2 (sequence 1 then 2);
    // only sequence 2 should count!
    for (seq, input_t, output_t) in [(1_i64, 100_i64, 10_i64), (2_i64, 1000_i64, 300_i64)] {
        let payload = json!({
            "callId": "call_aux_1",
            "purpose": "side_query",
            "protocolId": "openai-chat-completions",
            "providerId": "openai",
            "modelId": "gpt-4.1-mini",
            "state": if seq == 2 { "completed" } else { "started" },
            "startedAt": day2,
            "sequence": seq,
            "counts": {
                "inputTokens": input_t,
                "outputTokens": output_t,
                "totalTokens": input_t + output_t,
                "cacheReadTokens": 200
            }
        });
        conn.execute(
            "INSERT INTO event_log (id, event_type, scope_session_id, payload_json, occurred_at, created_at)
             VALUES (?, 'provider.call.accounted', ?, ?, ?, ?)",
            rusqlite::params![
                format!("evt_aux_{seq}"),
                s2.id,
                payload.to_string(),
                day2 + seq,
                day2 + seq
            ],
        )
        .expect("insert event");
    }

    let all = service
        .read_usage_summary(&ReadUsageSummary {
            since_ms: None,
            until_ms: None,
        })
        .expect("read all usage");
    assert_eq!(all.totals.requests, 2);
    assert_eq!(all.totals.sessions, 2);
    assert_eq!(all.totals.input_tokens, 3000);
    assert_eq!(all.totals.output_tokens, 800);
    assert_eq!(all.totals.total_tokens, 3800);
    assert_eq!(all.totals.cache_read_tokens, 1000);
    assert_eq!(all.totals.reasoning_tokens, 120);
    assert_eq!(all.by_model.len(), 2);
    assert_eq!(all.by_model[0].model_id, "claude-sonnet-4-5");
    assert_eq!(all.by_model[1].model_id, "gpt-4.1-mini");
    assert_eq!(all.by_day.len(), 2);
    assert_eq!(all.by_day[0].day, "2026-11-22");
    assert_eq!(all.by_day[1].day, "2026-11-23");

    // Time-window filter returns only day2.
    let recent = service
        .read_usage_summary(&ReadUsageSummary {
            since_ms: Some(day2 - 1_000),
            until_ms: None,
        })
        .expect("read recent usage");
    assert_eq!(recent.totals.requests, 1);
    assert_eq!(recent.totals.sessions, 1);
    assert_eq!(recent.totals.total_tokens, 1300);
    assert_eq!(recent.by_model.len(), 1);
    assert_eq!(recent.by_model[0].model_id, "gpt-4.1-mini");
}
