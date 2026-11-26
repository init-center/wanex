use super::repository::{get_input_tx, get_turn_tx, require_session_tx};
use crate::{
    event_store::append_event_tx, EventScope, Result, SessionRecord, SystemService,
    SystemServiceError,
};
use rusqlite::{params, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

#[derive(Serialize, Deserialize)]
struct TitleState {
    source: String,
    session_revision: i64,
    attempt: Option<TitleAttempt>,
}

#[derive(Serialize, Deserialize)]
struct TitleAttempt {
    operation_id: String,
    state: String,
    history_revision_count: i64,
    input_id: String,
    input_digest: String,
}

fn key(session_id: &str) -> String {
    format!("session.title.{session_id}")
}

fn write(tx: &Transaction<'_>, session_id: &str, state: &TitleState) -> Result<()> {
    tx.execute(
        "INSERT INTO config_entry (key, value_json, revision, updated_at) VALUES (?, ?, 1, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json,
         revision = config_entry.revision + 1, updated_at = excluded.updated_at",
        params![
            key(session_id),
            serde_json::to_string(state)?,
            crate::util::now_ms()
        ],
    )?;
    Ok(())
}

pub(super) fn record_title_source(
    tx: &Transaction<'_>,
    session_id: &str,
    source: &str,
    revision: i64,
) -> Result<()> {
    write(
        tx,
        session_id,
        &TitleState {
            source: source.into(),
            session_revision: revision,
            attempt: None,
        },
    )
}

fn read(tx: &Transaction<'_>, session_id: &str) -> Result<Option<TitleState>> {
    let json: Option<String> = tx
        .query_row(
            "SELECT value_json FROM config_entry WHERE key = ?",
            [key(session_id)],
            |row| row.get(0),
        )
        .optional()?;
    json.map(|json| serde_json::from_str(&json).map_err(Into::into))
        .transpose()
}

fn input_digest(content: &serde_json::Value) -> Result<String> {
    Ok(format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(content)?)
    ))
}

fn history_revision_count(tx: &Transaction<'_>, session_id: &str) -> Result<i64> {
    tx.query_row("SELECT COUNT(*) FROM event_log WHERE scope_session_id = ? AND event_type = 'session.history.revised'", [session_id], |row| row.get(0)).map_err(Into::into)
}

impl SystemService {
    /// Claim before dispatch. A consumed or abandoned claim is never a replay permit.
    pub fn claim_session_title(
        &self,
        session_id: &str,
        input_id: &str,
        turn_id: &str,
        operation_id: &str,
        fallback_title: &str,
    ) -> Result<bool> {
        if operation_id.is_empty() || operation_id.len() > 200 {
            return Err(SystemServiceError::InvalidInput(
                "invalid title operation id".into(),
            ));
        }
        let fallback_title = super::lifecycle::normalize_session_title(fallback_title)?;
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        let session = require_session_tx(&tx, session_id)?;
        let Some(mut state) = read(&tx, session_id)? else {
            return Ok(false);
        };
        if session.kind != "agent"
            || session.scope.is_some()
            || session.status != "active"
            || state.source != "fallback"
            || state.attempt.is_some()
            || state.session_revision != session.revision
        {
            return Ok(false);
        }
        let turn = get_turn_tx(&tx, turn_id)?;
        if turn.session_id != session_id || turn.primary_input_id != input_id {
            return Ok(false);
        }
        let input = get_input_tx(&tx, input_id)?;
        let first: String = tx.query_row(
            "SELECT id FROM session_turn WHERE session_id = ? ORDER BY rowid LIMIT 1",
            [session_id],
            |row| row.get(0),
        )?;
        if turn.id != first
            || turn.regenerates_turn_id.is_some()
            || input.session_id != session_id
            || input.input_type != "user"
            || input.intent != "normal"
            || input
                .origin
                .as_ref()
                .and_then(|origin| origin.get("kind"))
                .and_then(|kind| kind.as_str())
                .is_some_and(|kind| kind != "interactive")
        {
            return Ok(false);
        }
        let history_revision_count = history_revision_count(&tx, session_id)?;
        if history_revision_count != 0 {
            return Ok(false);
        }
        if session.title.as_deref() != Some(fallback_title.as_str()) {
            tx.execute(
                "UPDATE session SET title = ?, revision = revision + 1 WHERE id = ?",
                params![fallback_title, session_id],
            )?;
            state.session_revision += 1;
        }
        state.attempt = Some(TitleAttempt {
            operation_id: operation_id.into(),
            state: "pending".into(),
            history_revision_count,
            input_id: input_id.into(),
            input_digest: input_digest(&input.content)?,
        });
        write(&tx, session_id, &state)?;
        tx.commit()?;
        Ok(true)
    }

    /// Title-only CAS: user rename/lifecycle changes revoke it; activity time never changes.
    pub fn finish_session_title(
        &self,
        session_id: &str,
        operation_id: &str,
        title: Option<&str>,
    ) -> Result<Option<SessionRecord>> {
        let title = title
            .map(super::lifecycle::normalize_session_title)
            .transpose()?;
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        let session = require_session_tx(&tx, session_id)?;
        let Some(mut state) = read(&tx, session_id)? else {
            return Ok(None);
        };
        if state.source != "fallback"
            || !state.attempt.as_ref().is_some_and(|attempt| {
                attempt.operation_id == operation_id && attempt.state == "pending"
            })
        {
            return Ok(None);
        }
        let attempt = state.attempt.as_ref().unwrap();
        let input = get_input_tx(&tx, &attempt.input_id)?;
        let accepted = title.is_some()
            && attempt.input_digest == input_digest(&input.content)?
            && state.attempt.as_ref().unwrap().history_revision_count
                == history_revision_count(&tx, session_id)?
            && session.status == "active"
            && session.revision == state.session_revision;
        state.attempt.as_mut().unwrap().state =
            if accepted { "completed" } else { "failed" }.into();
        if accepted {
            let title = title.unwrap();
            tx.execute("UPDATE session SET title = ?, revision = revision + 1 WHERE id = ? AND revision = ?", params![title, session_id, state.session_revision])?;
            state.source = "ai".into();
            state.session_revision += 1;
            append_event_tx(
                &tx,
                &format!("evt_{}", Uuid::now_v7()),
                "session.renamed",
                &EventScope {
                    session_id: Some(session_id.into()),
                    ..EventScope::default()
                },
                &serde_json::json!({ "sessionId": session_id, "title": title, "source": "ai", "revision": state.session_revision }),
                crate::util::now_ms(),
            )?;
        }
        write(&tx, session_id, &state)?;
        let result = if accepted {
            Some(require_session_tx(&tx, session_id)?)
        } else {
            None
        };
        tx.commit()?;
        Ok(result)
    }
}
