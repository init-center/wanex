use super::{
    query::validate_session_scope,
    repository::{require_session_tx, session_has_unfinished_work_tx},
};
use crate::{
    event_store::append_event_tx, EventScope, RenameSession, Result, SessionRecord, SessionScope,
    SessionStateTransition, SystemService, SystemServiceError,
};
use rusqlite::params;
use uuid::Uuid;

pub(super) fn normalize_session_title(title: &str) -> Result<String> {
    let normalized = title.trim();
    if normalized.is_empty() {
        return Err(SystemServiceError::InvalidInput(
            "session title must not be empty".to_string(),
        ));
    }
    if normalized.chars().count() > 200 {
        return Err(SystemServiceError::InvalidInput(
            "session title must not exceed 200 characters".to_string(),
        ));
    }
    Ok(normalized.to_string())
}

pub(super) fn validate_session_revision(session_id: &str, expected_revision: i64) -> Result<()> {
    if session_id.is_empty() {
        return Err(SystemServiceError::InvalidInput(
            "session_id must not be empty".to_string(),
        ));
    }
    if expected_revision <= 0 {
        return Err(SystemServiceError::InvalidInput(
            "expected_revision must be positive".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn require_session_revision(
    session: &SessionRecord,
    expected_revision: i64,
) -> Result<()> {
    if session.revision != expected_revision {
        return Err(session_revision_conflict(&session.id, expected_revision));
    }
    Ok(())
}

fn session_revision_conflict(session_id: &str, expected_revision: i64) -> SystemServiceError {
    SystemServiceError::Conflict(format!(
        "session revision changed: {session_id} expected {expected_revision}"
    ))
}

fn append_session_state_event_tx(
    tx: &rusqlite::Transaction<'_>,
    request: &SessionStateTransition,
    event_type: &str,
    status: &str,
    now: i64,
) -> Result<()> {
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        event_type,
        &EventScope {
            session_id: Some(request.session_id.clone()),
            ..EventScope::default()
        },
        &serde_json::json!({
            "sessionId": request.session_id,
            "status": status,
            "revision": request.expected_revision + 1
        }),
        now,
    )
}

impl SystemService {
    pub fn create_session(
        &self,
        id: Option<&str>,
        title: Option<&str>,
        kind: Option<&str>,
        scope: Option<&SessionScope>,
    ) -> Result<SessionRecord> {
        self.create_session_with_title_source(id, title, kind, scope, None)
    }

    pub fn create_session_with_title_source(
        &self,
        id: Option<&str>,
        title: Option<&str>,
        kind: Option<&str>,
        scope: Option<&SessionScope>,
        title_source: Option<&str>,
    ) -> Result<SessionRecord> {
        let source = title_source.unwrap_or(if title.is_some() { "user" } else { "fallback" });
        if source != "fallback" && source != "user" {
            return Err(SystemServiceError::InvalidInput(
                "invalid title source".into(),
            ));
        }
        let now = crate::util::now_ms();
        let id = id
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| format!("ses_{}", Uuid::now_v7()));
        let title = title.map(normalize_session_title).transpose()?;
        let kind = kind.unwrap_or("chat");
        validate_session_scope(scope)?;
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        tx.execute(
            "INSERT INTO session (
                id, title, kind, scope_kind, scope_id, status, revision,
                created_at, updated_at, archived_at
             ) VALUES (?, ?, ?, ?, ?, 'active', 1, ?, ?, NULL)",
            params![
                id,
                title,
                kind,
                scope.map(|value| value.kind.as_str()),
                scope.map(|value| value.id.as_str()),
                now,
                now
            ],
        )?;
        super::title::record_title_source(&tx, &id, source, 1)?;
        append_event_tx(
            &tx,
            &format!("evt_{}", Uuid::now_v7()),
            "session.created",
            &EventScope {
                session_id: Some(id.clone()),
                ..EventScope::default()
            },
            &serde_json::json!({
                "sessionId": id,
                "kind": kind,
                "scope": scope,
                "status": "active",
                "revision": 1
            }),
            now,
        )?;
        tx.commit()?;
        self.get_session(&id)?
            .ok_or_else(|| SystemServiceError::Invariant("created session not found".to_string()))
    }

    pub fn rename_session(&self, request: &RenameSession) -> Result<SessionRecord> {
        validate_session_revision(&request.session_id, request.expected_revision)?;
        let title = normalize_session_title(&request.title)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        let current = require_session_tx(&tx, &request.session_id)?;
        require_session_revision(&current, request.expected_revision)?;
        let updated = tx.execute(
            "UPDATE session
             SET title = ?, revision = revision + 1, updated_at = ?
             WHERE id = ? AND revision = ?",
            params![title, now, request.session_id, request.expected_revision],
        )?;
        if updated != 1 {
            return Err(session_revision_conflict(
                &request.session_id,
                request.expected_revision,
            ));
        }
        super::title::record_title_source(
            &tx,
            &request.session_id,
            "user",
            request.expected_revision + 1,
        )?;
        append_event_tx(
            &tx,
            &format!("evt_{}", Uuid::now_v7()),
            "session.renamed",
            &EventScope {
                session_id: Some(request.session_id.clone()),
                ..EventScope::default()
            },
            &serde_json::json!({
                "sessionId": request.session_id,
                "title": title,
                "revision": request.expected_revision + 1
            }),
            now,
        )?;
        let session = require_session_tx(&tx, &request.session_id)?;
        tx.commit()?;
        Ok(session)
    }

    pub fn archive_session(&self, request: &SessionStateTransition) -> Result<SessionRecord> {
        validate_session_revision(&request.session_id, request.expected_revision)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        let current = require_session_tx(&tx, &request.session_id)?;
        require_session_revision(&current, request.expected_revision)?;
        if current.status != "active" {
            return Err(SystemServiceError::Conflict(format!(
                "session is not active: {}",
                request.session_id
            )));
        }
        if session_has_unfinished_work_tx(&tx, &request.session_id)? {
            return Err(SystemServiceError::Conflict(format!(
                "session has unfinished work: {}",
                request.session_id
            )));
        }
        let updated = tx.execute(
            "UPDATE session
             SET status = 'archived', revision = revision + 1,
                 updated_at = ?, archived_at = ?
             WHERE id = ? AND status = 'active' AND revision = ?",
            params![now, now, request.session_id, request.expected_revision],
        )?;
        if updated != 1 {
            return Err(session_revision_conflict(
                &request.session_id,
                request.expected_revision,
            ));
        }
        append_session_state_event_tx(&tx, request, "session.archived", "archived", now)?;
        let session = require_session_tx(&tx, &request.session_id)?;
        tx.commit()?;
        Ok(session)
    }

    pub fn restore_session(&self, request: &SessionStateTransition) -> Result<SessionRecord> {
        validate_session_revision(&request.session_id, request.expected_revision)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        let current = require_session_tx(&tx, &request.session_id)?;
        require_session_revision(&current, request.expected_revision)?;
        if current.status != "archived" {
            return Err(SystemServiceError::Conflict(format!(
                "session is not archived: {}",
                request.session_id
            )));
        }
        let updated = tx.execute(
            "UPDATE session
             SET status = 'active', revision = revision + 1,
                 updated_at = ?, archived_at = NULL
             WHERE id = ? AND status = 'archived' AND revision = ?",
            params![now, request.session_id, request.expected_revision],
        )?;
        if updated != 1 {
            return Err(session_revision_conflict(
                &request.session_id,
                request.expected_revision,
            ));
        }
        append_session_state_event_tx(&tx, request, "session.restored", "active", now)?;
        let session = require_session_tx(&tx, &request.session_id)?;
        tx.commit()?;
        Ok(session)
    }
}
