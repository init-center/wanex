use super::{
    history::current_message_filter,
    lifecycle::normalize_session_title,
    repository::{require_session_tx, session_has_unfinished_work_tx},
};
use crate::{
    event_store::append_event_tx, EventScope, ForkSession, ForkSessionReceipt, Result,
    SessionForkChildSummary, SessionForkProvenance, SystemService, SystemServiceError,
};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

const FORK_SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS session_fork (
      session_id TEXT PRIMARY KEY REFERENCES session(id),
      source_session_id TEXT NOT NULL,
      source_message_id TEXT NOT NULL,
      source_sequence INTEGER NOT NULL,
      forked_message_count INTEGER NOT NULL,
      idempotency_key TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE(source_session_id, idempotency_key)
    );
    CREATE INDEX IF NOT EXISTS idx_session_fork_source
      ON session_fork(source_session_id, source_sequence, created_at, session_id);
";

struct RawMessageRow {
    id: String,
    turn_id: String,
    input_id: Option<String>,
    role: String,
    output_phase: Option<String>,
    status: String,
    content_json: String,
    provider_state_json: Option<String>,
    execution_binding_digest: String,
    idempotency_key: Option<String>,
    created_at: i64,
    updated_at: i64,
}

struct RawInputRow {
    principal_id: String,
    input_type: String,
    content_json: String,
    admitted_content_digest: String,
    revision: i64,
    origin_json: Option<String>,
    intent: String,
    run_control_policy: Option<String>,
    created_at: i64,
    updated_at: i64,
}

struct RawTurnRow {
    primary_input_id: String,
    state: String,
    execution_binding_json: String,
    execution_binding_digest: String,
    max_steps: i64,
    regenerates_turn_id: Option<String>,
    cancel_requested_at: Option<i64>,
    cancel_reason: Option<String>,
    result_json: Option<String>,
    error_json: Option<String>,
    created_at: i64,
    updated_at: i64,
    finished_at: Option<i64>,
}

fn fork_initialized(conn: &Connection) -> Result<bool> {
    Ok(conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_fork')",
        [],
        |row| row.get(0),
    )?)
}

impl SystemService {
    /// Additive lineage table for materialized conversation forks.
    /// Never bumps the authoritative baseline schema version.
    pub(crate) fn initialize_session_fork(&self) -> Result<()> {
        let mut conn = self.connect()?;
        if fork_initialized(&conn)? {
            return Ok(());
        }
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        if !fork_initialized(&tx)? {
            tx.execute_batch(FORK_SCHEMA)?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn fork_session(&self, request: &ForkSession) -> Result<ForkSessionReceipt> {
        validate_fork_request(request)?;
        let explicit_title = request
            .title
            .as_deref()
            .map(normalize_session_title)
            .transpose()?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;

        if let Some((existing_session_id, existing_source_message_id, existing_count)) = tx
            .query_row(
                "SELECT session_id, source_message_id, forked_message_count
                 FROM session_fork
                 WHERE source_session_id = ? AND idempotency_key = ?",
                params![request.source_session_id, request.idempotency_key],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i64>(2)?,
                    ))
                },
            )
            .optional()?
        {
            if let Some(requested_msg) = request.through_message_id.as_deref() {
                if requested_msg != existing_source_message_id {
                    return Err(SystemServiceError::Conflict(
                        "fork idempotency key was reused for a different branch point".into(),
                    ));
                }
            }
            let session = require_session_tx(&tx, &existing_session_id)?;
            let fork = read_fork_provenance_tx(&tx, &existing_session_id)?.ok_or_else(|| {
                SystemServiceError::Invariant("recorded session fork provenance missing".into())
            })?;
            tx.commit()?;
            return Ok(ForkSessionReceipt {
                session,
                fork,
                copied_message_count: existing_count,
                repeated: true,
            });
        }

        let source = require_session_tx(&tx, &request.source_session_id)?;
        if source.scope.is_some() {
            return Err(SystemServiceError::Conflict(
                "only ordinary conversations can be branched".into(),
            ));
        }

        let busy: bool = tx.query_row(
            "SELECT EXISTS(
               SELECT 1 FROM session_turn
               WHERE session_id = ?
                 AND state IN ('queued', 'running', 'waiting', 'cancel_requested', 'recovery_required')
             ) OR EXISTS(
               SELECT 1 FROM context_epoch
               WHERE session_id = ? AND state = 'building'
             )",
            params![source.id, source.id],
            |row| row.get(0),
        )?;
        if busy || session_has_unfinished_work_tx(&tx, &source.id)? {
            return Err(SystemServiceError::Conflict(
                "finish or resolve active session work before branching".into(),
            ));
        }

        let current_filter = current_message_filter(&tx, &source.id)?;
        let (target_message_id, target_sequence): (String, i64) = match request
            .through_message_id
            .as_deref()
        {
            Some(message_id) => tx
                .query_row(
                    &format!(
                        "SELECT id, sequence FROM session_message
                             WHERE id = ? AND session_id = ? AND {current_filter}"
                    ),
                    params![message_id, source.id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .optional()?
                .ok_or_else(|| {
                    SystemServiceError::Conflict(
                        "branch point message is not in current conversation history".into(),
                    )
                })?,
            None => tx
                .query_row(
                    &format!(
                        "SELECT id, sequence FROM session_message
                             WHERE session_id = ? AND {current_filter}
                             ORDER BY sequence DESC LIMIT 1"
                    ),
                    params![source.id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .optional()?
                .ok_or_else(|| {
                    SystemServiceError::Conflict("conversation has no messages to branch".into())
                })?,
        };

        let prefix = load_visible_prefix_tx(&tx, &source.id, &current_filter, target_sequence)?;
        if prefix.is_empty() {
            return Err(SystemServiceError::Conflict(
                "conversation has no messages to branch".into(),
            ));
        }
        validate_prefix_boundary(&prefix)?;

        let (new_title, title_source) = match explicit_title {
            Some(title) => (Some(title), "user"),
            None => match source
                .title
                .as_deref()
                .map(str::trim)
                .filter(|t| !t.is_empty())
            {
                Some(src_title) => (Some(default_branch_title(src_title)), "user"),
                None => (None, "fallback"),
            },
        };

        let new_session_id = format!("ses_{}", Uuid::now_v7());
        tx.execute(
            "INSERT INTO session (
                id, title, kind, scope_kind, scope_id, status, revision,
                created_at, updated_at, archived_at
             ) VALUES (?, ?, ?, NULL, NULL, 'active', 1, ?, ?, NULL)",
            params![new_session_id, new_title, source.kind, now, now],
        )?;
        super::title::record_title_source(&tx, &new_session_id, title_source, 1)?;

        let mut turn_id_map: HashMap<String, String> = HashMap::new();
        let mut input_id_map: HashMap<String, String> = HashMap::new();
        let mut ordered_turn_ids: Vec<String> = Vec::new();
        let mut seen_turns: HashSet<String> = HashSet::new();

        for message in &prefix {
            if seen_turns.insert(message.turn_id.clone()) {
                ordered_turn_ids.push(message.turn_id.clone());
            }
        }

        for old_turn_id in &ordered_turn_ids {
            let turn = load_raw_turn_tx(&tx, old_turn_id)?;
            let mut turn_input_ids: Vec<String> = vec![turn.primary_input_id.clone()];
            for message in prefix.iter().filter(|m| &m.turn_id == old_turn_id) {
                if let Some(input_id) = &message.input_id {
                    if !turn_input_ids.iter().any(|existing| existing == input_id) {
                        turn_input_ids.push(input_id.clone());
                    }
                }
            }

            for old_input_id in turn_input_ids {
                if input_id_map.contains_key(&old_input_id) {
                    continue;
                }
                let input = load_raw_input_tx(&tx, &old_input_id)?;
                let new_input_id = format!("inp_{}", Uuid::now_v7());
                tx.execute(
                    "INSERT INTO session_input (
                        id, session_id, principal_id, idempotency_key, input_type,
                        content_json, admitted_content_digest, revision, origin_json,
                        intent, run_control_policy, expected_turn_id, status,
                        created_at, updated_at
                     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'completed', ?, ?)",
                    params![
                        new_input_id,
                        new_session_id,
                        input.principal_id,
                        format!("fork:{old_input_id}"),
                        input.input_type,
                        input.content_json,
                        input.admitted_content_digest,
                        input.revision,
                        input.origin_json,
                        input.intent,
                        input.run_control_policy,
                        input.created_at,
                        input.updated_at,
                    ],
                )?;
                input_id_map.insert(old_input_id, new_input_id);
            }

            let new_primary_input_id = input_id_map
                .get(&turn.primary_input_id)
                .ok_or_else(|| {
                    SystemServiceError::Invariant("cloned primary session input missing".into())
                })?
                .clone();
            let primary_principal_id: String = tx.query_row(
                "SELECT principal_id FROM session_input WHERE id = ?",
                params![new_primary_input_id],
                |row| row.get(0),
            )?;
            let new_turn_id = format!("turn_{}", Uuid::now_v7());
            let new_job_id = format!("job_fork_{}", Uuid::now_v7());
            let job_state = match turn.state.as_str() {
                "failed" => "failed",
                "cancelled" | "interrupted" => "cancelled",
                _ => "succeeded",
            };
            let retry_policy_json = json!({
                "strategy": "none",
                "maxAttempts": 1,
                "baseDelayMs": 0,
                "maxDelayMs": 0
            })
            .to_string();
            let job_payload_json = json!({
                "sessionId": new_session_id,
                "turnId": new_turn_id,
                "inputId": new_primary_input_id
            })
            .to_string();
            tx.execute(
                "INSERT INTO scheduler_job (
                    id, kind, queue, state, principal_id, payload_json,
                    scheduled_at, not_before, priority, concurrency_key,
                    attempt, max_attempts, retry_policy_json, idempotency_key,
                    budget_grant_id, lease_owner, lease_token, lease_expires_at,
                    result_json, last_error_json, created_at, updated_at, finished_at
                 ) VALUES (?, 'session.turn', 'default', ?, ?, ?, ?, NULL, 0, ?, 1, 1, ?, ?, NULL, NULL, NULL, NULL, ?, ?, ?, ?, ?)",
                params![
                    new_job_id,
                    job_state,
                    primary_principal_id,
                    job_payload_json,
                    turn.created_at,
                    format!("session:{new_session_id}"),
                    retry_policy_json,
                    format!("fork:{new_job_id}"),
                    turn.result_json,
                    turn.error_json,
                    turn.created_at,
                    turn.updated_at,
                    turn.finished_at.or(Some(turn.updated_at)),
                ],
            )?;
            let mapped_regenerates = turn
                .regenerates_turn_id
                .as_deref()
                .and_then(|id| turn_id_map.get(id).cloned());
            tx.execute(
                "INSERT INTO session_turn (
                    id, session_id, primary_input_id, job_id, state,
                    execution_binding_json, execution_binding_digest, max_steps,
                    current_attempt_id, regenerates_turn_id, cancel_requested_at,
                    cancel_reason, result_json, error_json, created_at, updated_at, finished_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)",
                params![
                    new_turn_id,
                    new_session_id,
                    new_primary_input_id,
                    new_job_id,
                    turn.state,
                    turn.execution_binding_json,
                    turn.execution_binding_digest,
                    turn.max_steps,
                    mapped_regenerates,
                    turn.cancel_requested_at,
                    turn.cancel_reason,
                    turn.result_json,
                    turn.error_json,
                    turn.created_at,
                    turn.updated_at,
                    turn.finished_at,
                ],
            )?;
            turn_id_map.insert(old_turn_id.clone(), new_turn_id);
        }

        for (index, message) in prefix.iter().enumerate() {
            let new_message_id = format!("msg_{}", Uuid::now_v7());
            let new_sequence = (index + 1) as i64;
            let new_turn_id = turn_id_map.get(&message.turn_id).ok_or_else(|| {
                SystemServiceError::Invariant("cloned session turn missing".into())
            })?;
            let new_input_id = message
                .input_id
                .as_deref()
                .and_then(|id| input_id_map.get(id).cloned());
            let new_idempotency_key = rewrite_message_idempotency_key(
                &message.id,
                message.idempotency_key.as_deref(),
                message.input_id.as_deref(),
                new_input_id.as_deref(),
            );
            tx.execute(
                "INSERT INTO session_message (
                    id, session_id, sequence, turn_id, attempt_id, input_id,
                    role, output_phase, status, content_json, provider_state_json,
                    execution_binding_digest, idempotency_key, created_at, updated_at
                 ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                params![
                    new_message_id,
                    new_session_id,
                    new_sequence,
                    new_turn_id,
                    new_input_id,
                    message.role,
                    message.output_phase,
                    message.status,
                    message.content_json,
                    message.provider_state_json,
                    message.execution_binding_digest,
                    new_idempotency_key,
                    message.created_at,
                    message.updated_at,
                ],
            )?;
        }

        let copied_message_count = prefix.len() as i64;
        tx.execute(
            "INSERT INTO session_fork (
                session_id, source_session_id, source_message_id,
                source_sequence, forked_message_count, idempotency_key, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?)",
            params![
                new_session_id,
                source.id,
                target_message_id,
                target_sequence,
                copied_message_count,
                request.idempotency_key,
                now,
            ],
        )?;

        append_event_tx(
            &tx,
            &format!("evt_{}", Uuid::now_v7()),
            "session.created",
            &EventScope {
                session_id: Some(new_session_id.clone()),
                ..EventScope::default()
            },
            &json!({
                "sessionId": new_session_id,
                "kind": source.kind,
                "scope": Value::Null,
                "status": "active",
                "revision": 1,
                "forkedFromSessionId": source.id,
            }),
            now,
        )?;
        append_event_tx(
            &tx,
            &format!("evt_{}", Uuid::now_v7()),
            "session.forked",
            &EventScope {
                session_id: Some(new_session_id.clone()),
                ..EventScope::default()
            },
            &json!({
                "sessionId": new_session_id,
                "sourceSessionId": source.id,
                "sourceMessageId": target_message_id,
                "sourceSequence": target_sequence,
                "forkedMessageCount": copied_message_count,
            }),
            now,
        )?;

        let session = require_session_tx(&tx, &new_session_id)?;
        let fork = read_fork_provenance_tx(&tx, &new_session_id)?.ok_or_else(|| {
            SystemServiceError::Invariant("created session fork provenance missing".into())
        })?;
        tx.commit()?;

        Ok(ForkSessionReceipt {
            session,
            fork,
            copied_message_count,
            repeated: false,
        })
    }
}

pub(crate) fn read_fork_provenance_tx(
    conn: &Connection,
    session_id: &str,
) -> Result<Option<SessionForkProvenance>> {
    let base = conn
        .query_row(
            "SELECT f.source_session_id, s.id, s.title, s.status,
                    f.source_message_id, f.source_sequence, f.forked_message_count, f.created_at
             FROM session_fork AS f
             LEFT JOIN session AS s ON s.id = f.source_session_id
             WHERE f.session_id = ?",
            params![session_id],
            |row| {
                let existing_source_id: Option<String> = row.get(1)?;
                Ok(SessionForkProvenance {
                    source_session_id: row.get(0)?,
                    source_session_title: row.get(2)?,
                    source_session_status: row.get(3)?,
                    source_deleted: existing_source_id.is_none(),
                    source_message_id: row.get(4)?,
                    source_sequence: row.get(5)?,
                    forked_message_count: row.get(6)?,
                    forked_at: row.get(7)?,
                    siblings: Vec::new(),
                })
            },
        )
        .optional()?;
    let Some(mut provenance) = base else {
        return Ok(None);
    };
    let mut stmt = conn.prepare(
        "SELECT f.session_id, s.title, s.status, f.source_message_id, f.source_sequence, f.created_at
         FROM session_fork AS f
         JOIN session AS s ON s.id = f.session_id
         WHERE f.source_session_id = ?
           AND f.source_message_id = ?
           AND f.session_id <> ?
         ORDER BY f.created_at ASC, f.session_id ASC",
    )?;
    let rows = stmt.query_map(
        params![
            provenance.source_session_id,
            provenance.source_message_id,
            session_id
        ],
        |row| {
            Ok(SessionForkChildSummary {
                session_id: row.get(0)?,
                title: row.get(1)?,
                status: row.get(2)?,
                source_message_id: row.get(3)?,
                source_sequence: row.get(4)?,
                created_at: row.get(5)?,
            })
        },
    )?;
    for row in rows {
        provenance.siblings.push(row?);
    }
    Ok(Some(provenance))
}

pub(crate) fn list_child_forks_tx(
    conn: &Connection,
    session_id: &str,
) -> Result<Vec<SessionForkChildSummary>> {
    let mut stmt = conn.prepare(
        "SELECT f.session_id, s.title, s.status, f.source_message_id, f.source_sequence, f.created_at
         FROM session_fork AS f
         JOIN session AS s ON s.id = f.session_id
         WHERE f.source_session_id = ?
         ORDER BY f.source_sequence ASC, f.created_at ASC, f.session_id ASC",
    )?;
    let rows = stmt.query_map(params![session_id], |row| {
        Ok(SessionForkChildSummary {
            session_id: row.get(0)?,
            title: row.get(1)?,
            status: row.get(2)?,
            source_message_id: row.get(3)?,
            source_sequence: row.get(4)?,
            created_at: row.get(5)?,
        })
    })?;
    let mut result = Vec::new();
    for row in rows {
        result.push(row?);
    }
    Ok(result)
}

pub(crate) fn provenance_to_camel_json(provenance: &SessionForkProvenance) -> Value {
    let mut object = serde_json::Map::new();
    object.insert(
        "sourceSessionId".into(),
        json!(provenance.source_session_id),
    );
    if let Some(title) = &provenance.source_session_title {
        object.insert("sourceSessionTitle".into(), json!(title));
    }
    if let Some(status) = &provenance.source_session_status {
        object.insert("sourceSessionStatus".into(), json!(status));
    }
    object.insert("sourceDeleted".into(), json!(provenance.source_deleted));
    object.insert(
        "sourceMessageId".into(),
        json!(provenance.source_message_id),
    );
    object.insert("sourceSequence".into(), json!(provenance.source_sequence));
    object.insert(
        "forkedMessageCount".into(),
        json!(provenance.forked_message_count),
    );
    object.insert("forkedAt".into(), json!(provenance.forked_at));
    if !provenance.siblings.is_empty() {
        object.insert(
            "siblings".into(),
            json!(provenance
                .siblings
                .iter()
                .map(child_fork_to_camel_json)
                .collect::<Vec<_>>()),
        );
    }
    Value::Object(object)
}

pub(crate) fn child_fork_to_camel_json(child: &SessionForkChildSummary) -> Value {
    let mut object = serde_json::Map::new();
    object.insert("sessionId".into(), json!(child.session_id));
    if let Some(title) = &child.title {
        object.insert("title".into(), json!(title));
    }
    object.insert("status".into(), json!(child.status));
    object.insert("sourceMessageId".into(), json!(child.source_message_id));
    object.insert("sourceSequence".into(), json!(child.source_sequence));
    object.insert("createdAt".into(), json!(child.created_at));
    Value::Object(object)
}

fn validate_fork_request(request: &ForkSession) -> Result<()> {
    if request.source_session_id.trim().is_empty() {
        return Err(SystemServiceError::InvalidInput(
            "source_session_id must not be empty".into(),
        ));
    }
    let key = request.idempotency_key.trim();
    if key.is_empty() || key.chars().count() > 200 {
        return Err(SystemServiceError::InvalidInput(
            "fork idempotency_key must contain 1 to 200 characters".into(),
        ));
    }
    if request
        .through_message_id
        .as_deref()
        .is_some_and(|id| id.trim().is_empty())
    {
        return Err(SystemServiceError::InvalidInput(
            "through_message_id must not be empty when provided".into(),
        ));
    }
    Ok(())
}

fn load_visible_prefix_tx(
    tx: &Transaction<'_>,
    session_id: &str,
    current_filter: &str,
    through_sequence: i64,
) -> Result<Vec<RawMessageRow>> {
    let mut stmt = tx.prepare(&format!(
        "SELECT id, turn_id, input_id, role, output_phase, status,
                content_json, provider_state_json, execution_binding_digest,
                idempotency_key, created_at, updated_at
         FROM session_message
         WHERE session_id = ? AND {current_filter} AND sequence <= ?
         ORDER BY sequence ASC"
    ))?;
    let rows = stmt.query_map(params![session_id, through_sequence], |row| {
        Ok(RawMessageRow {
            id: row.get(0)?,
            turn_id: row.get(1)?,
            input_id: row.get(2)?,
            role: row.get(3)?,
            output_phase: row.get(4)?,
            status: row.get(5)?,
            content_json: row.get(6)?,
            provider_state_json: row.get(7)?,
            execution_binding_digest: row.get(8)?,
            idempotency_key: row.get(9)?,
            created_at: row.get(10)?,
            updated_at: row.get(11)?,
        })
    })?;
    let mut result = Vec::new();
    for row in rows {
        result.push(row?);
    }
    Ok(result)
}

fn validate_prefix_boundary(prefix: &[RawMessageRow]) -> Result<()> {
    if let Some(last) = prefix.last() {
        if last.status == "partial" {
            return Err(SystemServiceError::Conflict(
                "cannot branch from an incomplete message".into(),
            ));
        }
    }
    let mut expected_tool_calls: HashSet<(String, String)> = HashSet::new();
    let mut observed_tool_results: HashSet<(String, String)> = HashSet::new();

    for message in prefix {
        let parts: Value = serde_json::from_str(&message.content_json)?;
        for part in parts.as_array().into_iter().flatten() {
            match part.get("type").and_then(Value::as_str) {
                Some("tool_call") if message.role == "assistant" => {
                    if let Some(call_id) = part.get("toolCallId").and_then(Value::as_str) {
                        expected_tool_calls.insert((message.turn_id.clone(), call_id.to_string()));
                    }
                }
                Some("tool_result") if message.role == "tool" => {
                    if let Some(call_id) = part.get("toolCallId").and_then(Value::as_str) {
                        observed_tool_results
                            .insert((message.turn_id.clone(), call_id.to_string()));
                    }
                }
                _ => {}
            }
        }
    }

    if expected_tool_calls
        .iter()
        .any(|call| !observed_tool_results.contains(call))
    {
        return Err(SystemServiceError::Conflict(
            "cannot branch in the middle of an unfinished tool call".into(),
        ));
    }
    Ok(())
}

fn load_raw_turn_tx(tx: &Transaction<'_>, turn_id: &str) -> Result<RawTurnRow> {
    tx.query_row(
        "SELECT primary_input_id, state, execution_binding_json, execution_binding_digest,
                max_steps, regenerates_turn_id, cancel_requested_at, cancel_reason,
                result_json, error_json, created_at, updated_at, finished_at
         FROM session_turn WHERE id = ?",
        params![turn_id],
        |row| {
            Ok(RawTurnRow {
                primary_input_id: row.get(0)?,
                state: row.get(1)?,
                execution_binding_json: row.get(2)?,
                execution_binding_digest: row.get(3)?,
                max_steps: row.get(4)?,
                regenerates_turn_id: row.get(5)?,
                cancel_requested_at: row.get(6)?,
                cancel_reason: row.get(7)?,
                result_json: row.get(8)?,
                error_json: row.get(9)?,
                created_at: row.get(10)?,
                updated_at: row.get(11)?,
                finished_at: row.get(12)?,
            })
        },
    )
    .map_err(Into::into)
}

fn load_raw_input_tx(tx: &Transaction<'_>, input_id: &str) -> Result<RawInputRow> {
    tx.query_row(
        "SELECT principal_id, input_type, content_json, admitted_content_digest,
                revision, origin_json, intent, run_control_policy, created_at, updated_at
         FROM session_input WHERE id = ?",
        params![input_id],
        |row| {
            Ok(RawInputRow {
                principal_id: row.get(0)?,
                input_type: row.get(1)?,
                content_json: row.get(2)?,
                admitted_content_digest: row.get(3)?,
                revision: row.get(4)?,
                origin_json: row.get(5)?,
                intent: row.get(6)?,
                run_control_policy: row.get(7)?,
                created_at: row.get(8)?,
                updated_at: row.get(9)?,
            })
        },
    )
    .map_err(Into::into)
}

fn rewrite_message_idempotency_key(
    old_message_id: &str,
    old_key: Option<&str>,
    old_input_id: Option<&str>,
    new_input_id: Option<&str>,
) -> String {
    if let (Some(old_key), Some(old_in), Some(new_in)) = (old_key, old_input_id, new_input_id) {
        if old_key == format!("session.input.promoted:{old_in}") {
            return format!("session.input.promoted:{new_in}");
        }
        if old_key == format!("session.steer.promoted:{old_in}") {
            return format!("session.steer.promoted:{new_in}");
        }
    }
    format!("fork:{old_message_id}")
}

fn default_branch_title(source_title: &str) -> String {
    const SUFFIX: &str = " (Branch)";
    const MAX_CHARS: usize = 200;
    let suffix_chars = SUFFIX.chars().count();
    let max_base = MAX_CHARS.saturating_sub(suffix_chars);
    let base: String = source_title.trim().chars().take(max_base).collect();
    format!("{}{SUFFIX}", base.trim_end())
}
