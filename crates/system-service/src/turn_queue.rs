use crate::{
    EventScope, RequestSessionTurnCancel, Result, SessionInputRecord, SessionTurnRecord,
    SystemService, SystemServiceError,
};
use rusqlite::{params, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReadSessionTurnQueue {
    pub session_id: String,
    pub lookup_turn_id: Option<String>,
    pub request_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MutateSessionTurnQueue {
    pub session_id: String,
    pub turn_id: String,
    pub input_id: String,
    pub job_id: String,
    pub expected_revision: i64,
    pub request_id: String,
    pub request_fingerprint: String,
    pub action: String,
    pub text: Option<String>,
    pub expected_turn_id: Option<String>,
    pub expected_attempt_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionTurnQueueItem {
    pub input: SessionInputRecord,
    pub turn: SessionTurnRecord,
    pub revision: i64,
    pub mutable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionTurnQueueSnapshot {
    pub items: Vec<SessionTurnQueueItem>,
    pub current: Option<SessionTurnRecord>,
    pub lookup: Option<SessionTurnQueueItem>,
    pub lookup_regeneratable: Option<bool>,
    pub receipt: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MutateSessionTurnQueueReceipt {
    pub status: String,
    pub item: Option<SessionTurnQueueItem>,
}

impl SystemService {
    pub fn read_session_turn_queue(
        &self,
        request: &ReadSessionTurnQueue,
    ) -> Result<SessionTurnQueueSnapshot> {
        require_identity(&request.session_id)?;
        for id in [&request.lookup_turn_id, &request.request_id]
            .into_iter()
            .flatten()
        {
            require_identity(id)?;
        }
        let mut conn = self.connect()?;
        let tx = conn.transaction()?;
        let ids = {
            let mut stmt = tx.prepare("SELECT t.id FROM session_turn t JOIN session_input i ON i.id=t.primary_input_id
                WHERE t.session_id=? AND t.state='queued' AND i.intent='follow_up' AND i.status='admitted'
                ORDER BY t.created_at,t.id LIMIT 32")?;
            let rows = stmt
                .query_map(params![request.session_id], |row| row.get::<_, String>(0))?
                .collect::<std::result::Result<Vec<_>, _>>()?;
            rows
        };
        let items = ids
            .iter()
            .map(|id| read_item(&tx, id))
            .collect::<Result<Vec<_>>>()?;
        let current_id: Option<String> = tx.query_row(
            "SELECT t.id FROM session_turn t JOIN session_input i ON i.id=t.primary_input_id WHERE t.session_id=? AND
             (t.state NOT IN ('succeeded','failed','cancelled','interrupted') OR t.current_attempt_id IS NOT NULL OR i.intent='normal')
             ORDER BY CASE WHEN t.state NOT IN ('succeeded','failed','cancelled','interrupted') THEN 0 ELSE 1 END,
             CASE WHEN t.state NOT IN ('succeeded','failed','cancelled','interrupted') THEN t.created_at ELSE -t.created_at END,
             t.id LIMIT 1",
            params![request.session_id], |row| row.get(0),
        ).optional()?;
        let current = current_id
            .as_deref()
            .map(|id| crate::sessions::get_turn_tx(&tx, id))
            .transpose()?;
        let lookup = if let Some(id) = &request.lookup_turn_id {
            let exists: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM session_turn WHERE id=? AND session_id=?)",
                params![id, request.session_id],
                |row| row.get(0),
            )?;
            if exists {
                Some(read_item(&tx, id)?)
            } else {
                None
            }
        } else {
            None
        };
        let receipt = if let Some(id) = &request.request_id {
            let event_id = queue_event_id(&request.session_id, id);
            let raw: Option<String> = tx
                .query_row(
                    "SELECT payload_json FROM event_log WHERE id=? AND scope_session_id=?",
                    params![event_id, request.session_id],
                    |row| row.get(0),
                )
                .optional()?;
            raw.map(|raw| serde_json::from_str::<Value>(&raw))
                .transpose()?
                .map(|value| json!({"fingerprint":value["fingerprint"],"value":value["receipt"]}))
        } else {
            None
        };
        let lookup_regeneratable = lookup
            .as_ref()
            .map(|item| {
                crate::sessions::regeneration_blocker_tx(&tx, &item.turn)
                    .map(|reason| reason.is_none())
            })
            .transpose()?;
        tx.commit()?;
        Ok(SessionTurnQueueSnapshot {
            items,
            current,
            lookup,
            lookup_regeneratable,
            receipt,
        })
    }

    pub fn mutate_session_turn_queue(
        &self,
        request: &MutateSessionTurnQueue,
    ) -> Result<MutateSessionTurnQueueReceipt> {
        for id in [
            &request.session_id,
            &request.turn_id,
            &request.input_id,
            &request.job_id,
            &request.request_id,
            &request.request_fingerprint,
        ] {
            require_identity(id)?;
        }
        if request.expected_revision < 1
            || !matches!(request.action.as_str(), "edit" | "remove" | "steer")
            || ((request.action == "edit") != request.text.is_some())
            || ((request.action == "steer")
                != (request.expected_turn_id.is_some() && request.expected_attempt_id.is_some()))
            || (request.action != "steer"
                && (request.expected_turn_id.is_some() || request.expected_attempt_id.is_some()))
        {
            return Err(SystemServiceError::InvalidInput(
                "invalid queue mutation".into(),
            ));
        }
        for id in [&request.expected_turn_id, &request.expected_attempt_id]
            .into_iter()
            .flatten()
        {
            require_identity(id)?;
        }
        if request.text.as_ref().is_some_and(|text| text.len() > 16384) {
            return Err(SystemServiceError::InvalidInput(
                "queue text exceeds 16384 bytes".into(),
            ));
        }
        let now = crate::util::now_ms();
        let request_digest = crate::util::digest_json(&serde_json::to_value(request)?);
        let event_id = queue_event_id(&request.session_id, &request.request_id);
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        let existing: Option<String> = tx
            .query_row(
                "SELECT payload_json FROM event_log WHERE id=?",
                params![event_id],
                |row| row.get(0),
            )
            .optional()?;
        if let Some(raw) = existing {
            let payload: Value = serde_json::from_str(&raw)?;
            if payload["requestDigest"] != request_digest {
                return Err(SystemServiceError::Conflict(
                    "queue request ID was reused".into(),
                ));
            }
            return Ok(serde_json::from_value(payload["receipt"].clone())?);
        }
        let receipt = mutate(&tx, request, now)?;
        crate::event_store::append_event_tx(
            &tx,
            &event_id,
            "session.turn.queue_changed",
            &EventScope {
                session_id: Some(request.session_id.clone()),
                turn_id: Some(request.turn_id.clone()),
                input_id: Some(request.input_id.clone()),
                ..EventScope::default()
            },
            &json!({"requestDigest":request_digest,"fingerprint":request.request_fingerprint,"action":request.action,"receipt":receipt}),
            now,
        )?;
        tx.commit()?;
        Ok(receipt)
    }
}

fn queue_event_id(session_id: &str, request_id: &str) -> String {
    format!(
        "evt_queue_{}",
        crate::util::digest_json(&json!([session_id, request_id]))
    )
}

fn mutate(
    tx: &Transaction<'_>,
    request: &MutateSessionTurnQueue,
    now: i64,
) -> Result<MutateSessionTurnQueueReceipt> {
    let item = read_item(tx, &request.turn_id)?;
    if item.turn.session_id != request.session_id
        || item.input.id != request.input_id
        || item.turn.job_id != request.job_id
    {
        return Err(SystemServiceError::Conflict(
            "queue item identity mismatch".into(),
        ));
    }
    let job = crate::scheduler::get_job_tx(tx, &request.job_id)?;
    let status = if item.turn.state != "queued"
        || item.turn.current_attempt_id.is_some()
        || item.input.status != "admitted"
        || item.input.intent != "follow_up"
        || !matches!(job.state.as_str(), "pending" | "ready")
        || job.attempt != 0
    {
        Some("not_queued")
    } else if item.revision != request.expected_revision {
        Some("revision_conflict")
    } else {
        None
    };
    if let Some(status) = status {
        return Ok(receipt(status, item));
    }
    if request.action == "edit" {
        let content = edit_text(&item.input.content, request.text.as_deref().unwrap())?;
        tx.execute("UPDATE session_input SET content_json=?,revision=revision+1,updated_at=MAX(updated_at+1,?) WHERE id=?",
            params![serde_json::to_string(&content)?,now,request.input_id])?;
        tx.execute(
            "UPDATE session_turn SET updated_at=MAX(updated_at+1,?) WHERE id=?",
            params![now, request.turn_id],
        )?;
    } else {
        if request.action == "steer" {
            if item
                .input
                .content
                .as_array()
                .is_none_or(|parts| parts.iter().any(|part| part["type"] != "text"))
            {
                return Ok(receipt("unsupported_content", item));
            }
            let active: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM session_turn t JOIN session_attempt a ON a.id=t.current_attempt_id
                WHERE t.id=? AND t.session_id=? AND t.state='running' AND a.id=? AND a.state='running')",
                params![request.expected_turn_id,request.session_id,request.expected_attempt_id],|row|row.get(0))?;
            if !active {
                return Ok(receipt("target_changed", item));
            }
            let pending:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM session_turn_control WHERE turn_id=? AND kind='steer' AND status='pending')",params![request.expected_turn_id],|row|row.get(0))?;
            if pending {
                return Ok(receipt("steering_pending", item));
            }
        }
        crate::turns::request_session_turn_cancel_tx(
            tx,
            &RequestSessionTurnCancel {
                session_id: request.session_id.clone(),
                turn_id: request.turn_id.clone(),
                input_id: request.input_id.clone(),
                job_id: request.job_id.clone(),
                reason: format!("queued message {}", request.action),
            },
            now,
        )?;
        if request.action == "steer" {
            accept_steering(tx, request, &item.input, now)?;
        }
        tx.execute(
            "UPDATE session_input SET revision=revision+1 WHERE id=?",
            params![request.input_id],
        )?;
    }
    Ok(receipt("applied", read_item(tx, &request.turn_id)?))
}

fn accept_steering(
    tx: &Transaction<'_>,
    request: &MutateSessionTurnQueue,
    input: &SessionInputRecord,
    now: i64,
) -> Result<()> {
    let control_id = format!("ctl_{}", uuid::Uuid::now_v7());
    tx.execute(
        "UPDATE session_input SET status='control_pending',updated_at=? WHERE id=?",
        params![now, input.id],
    )?;
    tx.execute("INSERT INTO session_turn_control (id,session_id,turn_id,attempt_id,input_id,principal_id,idempotency_key,kind,status,content_json,reason,origin_json,metadata_json,created_at,updated_at,applied_at)
        VALUES (?,?,?,?,?,?,?,'steer','pending',?,NULL,?,?,?, ?,NULL)",params![control_id,request.session_id,request.expected_turn_id,request.expected_attempt_id,input.id,input.principal_id,
        format!("queue-steer:{}:{}",request.session_id,request.request_id),serde_json::to_string(&input.content)?,input.origin.as_ref().map(serde_json::to_string).transpose()?,
        serde_json::to_string(&json!({"queuedTurnId":request.turn_id}))?,now,now])?;
    crate::event_store::append_event_tx(
        tx,
        &format!("evt_{}", uuid::Uuid::now_v7()),
        "session.turn.steer_accepted",
        &EventScope {
            session_id: Some(request.session_id.clone()),
            turn_id: request.expected_turn_id.clone(),
            attempt_id: request.expected_attempt_id.clone(),
            input_id: Some(input.id.clone()),
            ..EventScope::default()
        },
        &json!({"controlId":control_id,"inputId":input.id}),
        now,
    )
}

fn edit_text(content: &Value, text: &str) -> Result<Value> {
    let parts = content
        .as_array()
        .ok_or_else(|| SystemServiceError::InvalidInput("queue content must be Parts".into()))?;
    let mut output = Vec::new();
    let mut inserted = false;
    for part in parts {
        if part["type"] == "text" {
            if !inserted && !text.trim().is_empty() {
                let mut updated = part.clone();
                updated["text"] = json!(text);
                output.push(updated);
                inserted = true;
            }
        } else {
            output.push(part.clone());
        }
    }
    if !inserted && !text.trim().is_empty() {
        output.insert(
            0,
            json!({"id":format!("part_{}",uuid::Uuid::now_v7()),"type":"text","text":text}),
        );
    }
    if output.is_empty() {
        return Err(SystemServiceError::InvalidInput(
            "queued message must not be empty".into(),
        ));
    }
    Ok(json!(output))
}

fn read_item(tx: &Transaction<'_>, turn_id: &str) -> Result<SessionTurnQueueItem> {
    let turn = crate::sessions::get_turn_tx(tx, turn_id)?;
    let input = crate::sessions::get_input_tx(tx, &turn.primary_input_id)?;
    let revision = tx.query_row(
        "SELECT revision FROM session_input WHERE id=?",
        params![input.id],
        |row| row.get(0),
    )?;
    let job = crate::scheduler::get_job_tx(tx, &turn.job_id)?;
    let mutable = turn.state == "queued"
        && turn.current_attempt_id.is_none()
        && input.status == "admitted"
        && input.intent == "follow_up"
        && matches!(job.state.as_str(), "pending" | "ready")
        && job.attempt == 0;
    Ok(SessionTurnQueueItem {
        input,
        turn,
        revision,
        mutable,
    })
}
fn receipt(status: &str, item: SessionTurnQueueItem) -> MutateSessionTurnQueueReceipt {
    MutateSessionTurnQueueReceipt {
        status: status.into(),
        item: Some(item),
    }
}
fn require_identity(value: &str) -> Result<()> {
    if value.is_empty() || value.len() > 512 || value.trim() != value {
        return Err(SystemServiceError::InvalidInput(
            "invalid queue identity".into(),
        ));
    }
    Ok(())
}
