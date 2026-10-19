use super::{
    authorization::require_active_connector_tx,
    repository::{
        append_connector_event_tx, collect_connector_sessions,
        get_active_connector_session_by_connector_tx, get_connector_credential_by_id_tx,
        get_connector_session_by_id_tx, CONNECTOR_SESSION_SELECT,
    },
    validation::{
        validate_existing_connector_session, validate_finish_connector_session,
        validate_heartbeat_connector_session, validate_optional_connector_session_state,
        validate_optional_filter, validate_start_connector_session,
    },
};
use crate::{
    rows::row_to_connector_session, ConnectorSessionRecord, FinishConnectorSession,
    HeartbeatConnectorSession, ListConnectorSessions, Result, StartConnectorSession, SystemService,
    SystemServiceError,
};
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

fn expire_stale_connector_sessions_tx(
    tx: &rusqlite::Transaction<'_>,
    connector_id: &str,
    now: i64,
) -> Result<()> {
    tx.execute(
        "UPDATE connector_session
         SET state = 'expired', updated_at = ?, finished_at = ?
         WHERE connector_id = ?
           AND state IN ('connecting', 'connected')
           AND lease_expires_at <= ?",
        params![now, now, connector_id, now],
    )?;
    Ok(())
}

fn require_owned_connector_session_tx(
    tx: &rusqlite::Transaction<'_>,
    session_id: &str,
    owner_id: &str,
    lease_token: &str,
    now: i64,
) -> Result<ConnectorSessionRecord> {
    let session = get_connector_session_by_id_tx(tx, session_id)?.ok_or_else(|| {
        SystemServiceError::Invariant(format!("connector session does not exist: {session_id}"))
    })?;
    if session.owner_id != owner_id || session.lease_token != lease_token {
        return Err(SystemServiceError::Invariant(
            "connector session lease owner mismatch".to_string(),
        ));
    }
    if !matches!(session.state.as_str(), "connecting" | "connected") {
        return Err(SystemServiceError::Invariant(format!(
            "connector session is not live: {}",
            session.state
        )));
    }
    if session.lease_expires_at <= now {
        tx.execute(
            "UPDATE connector_session
             SET state = 'expired', updated_at = ?, finished_at = ?
             WHERE id = ?",
            params![now, now, session.id],
        )?;
        return Err(SystemServiceError::Invariant(
            "connector session lease expired".to_string(),
        ));
    }
    Ok(session)
}

impl SystemService {
    pub fn start_connector_session(
        &self,
        request: &StartConnectorSession,
    ) -> Result<ConnectorSessionRecord> {
        validate_start_connector_session(request)?;
        let id = request
            .id
            .clone()
            .unwrap_or_else(|| format!("connses_{}", Uuid::now_v7()));
        let metadata_json = request
            .metadata
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let now = crate::util::now_ms();
        let lease_token = format!("lease_{}", Uuid::now_v7());
        let lease_expires_at = now + request.lease_ms;
        let state = request.state.as_deref().unwrap_or("connecting");
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        if let Some(idempotency_key) = &request.idempotency_key {
            let existing = tx
                .query_row(
                    &format!("{CONNECTOR_SESSION_SELECT} WHERE idempotency_key = ?"),
                    params![idempotency_key],
                    row_to_connector_session,
                )
                .optional()?;
            if let Some(record) = existing {
                validate_existing_connector_session(&record, request)?;
                tx.commit()?;
                return Ok(record);
            }
        }

        require_active_connector_tx(&tx, &request.connector_id)?;
        let credential = get_connector_credential_by_id_tx(&tx, &request.credential_id)?
            .ok_or_else(|| {
                SystemServiceError::Invariant(format!(
                    "connector credential does not exist: {}",
                    request.credential_id
                ))
            })?;
        if credential.connector_id != request.connector_id {
            return Err(SystemServiceError::Invariant(
                "connector credential belongs to another connector".to_string(),
            ));
        }
        if credential.state != "active" {
            return Err(SystemServiceError::Invariant(
                "connector credential is not active".to_string(),
            ));
        }
        expire_stale_connector_sessions_tx(&tx, &request.connector_id, now)?;
        if let Some(active) =
            get_active_connector_session_by_connector_tx(&tx, &request.connector_id, now)?
        {
            return Err(SystemServiceError::Invariant(format!(
                "connector session already active: {}",
                active.id
            )));
        }

        tx.execute(
            "INSERT INTO connector_session (
                id, connector_id, credential_id, state, owner_id, lease_token,
                lease_expires_at, metadata_json, last_error_json, idempotency_key,
                created_at, updated_at, finished_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL)",
            params![
                id,
                request.connector_id,
                request.credential_id,
                state,
                request.owner_id,
                lease_token,
                lease_expires_at,
                metadata_json,
                request.idempotency_key,
                now,
                now
            ],
        )?;
        append_connector_event_tx(
            &tx,
            "connector.session.started",
            &serde_json::json!({
                "connectorId": request.connector_id,
                "sessionId": id,
                "state": state
            }),
            now,
        )?;
        let record = get_connector_session_by_id_tx(&tx, &id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!("connector session insert missing: {id}"))
        })?;
        tx.commit()?;
        Ok(record)
    }

    pub fn heartbeat_connector_session(
        &self,
        request: &HeartbeatConnectorSession,
    ) -> Result<ConnectorSessionRecord> {
        validate_heartbeat_connector_session(request)?;
        let metadata_json = request
            .metadata
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let now = crate::util::now_ms();
        let lease_expires_at = now + request.lease_ms;
        let state = request.state.as_deref();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let existing = require_owned_connector_session_tx(
            &tx,
            &request.session_id,
            &request.owner_id,
            &request.lease_token,
            now,
        )?;
        tx.execute(
            "UPDATE connector_session
             SET state = COALESCE(?, state),
                 lease_expires_at = ?,
                 metadata_json = COALESCE(?, metadata_json),
                 updated_at = ?
             WHERE id = ?",
            params![state, lease_expires_at, metadata_json, now, existing.id],
        )?;
        let record =
            get_connector_session_by_id_tx(&tx, &request.session_id)?.ok_or_else(|| {
                SystemServiceError::Invariant(format!(
                    "connector session heartbeat missing: {}",
                    request.session_id
                ))
            })?;
        tx.commit()?;
        Ok(record)
    }

    pub fn finish_connector_session(
        &self,
        request: &FinishConnectorSession,
    ) -> Result<ConnectorSessionRecord> {
        validate_finish_connector_session(request)?;
        let metadata_json = request
            .metadata
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let error_json = request
            .error
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let existing = require_owned_connector_session_tx(
            &tx,
            &request.session_id,
            &request.owner_id,
            &request.lease_token,
            now,
        )?;
        tx.execute(
            "UPDATE connector_session
             SET state = ?,
                 metadata_json = COALESCE(?, metadata_json),
                 last_error_json = ?,
                 updated_at = ?,
                 finished_at = ?
             WHERE id = ?",
            params![
                request.state,
                metadata_json,
                error_json,
                now,
                now,
                existing.id
            ],
        )?;
        append_connector_event_tx(
            &tx,
            "connector.session.finished",
            &serde_json::json!({
                "connectorId": existing.connector_id,
                "sessionId": existing.id,
                "state": request.state
            }),
            now,
        )?;
        let record =
            get_connector_session_by_id_tx(&tx, &request.session_id)?.ok_or_else(|| {
                SystemServiceError::Invariant(format!(
                    "connector session finish missing: {}",
                    request.session_id
                ))
            })?;
        tx.commit()?;
        Ok(record)
    }

    pub fn list_connector_sessions(
        &self,
        request: &ListConnectorSessions,
    ) -> Result<Vec<ConnectorSessionRecord>> {
        validate_optional_filter("connector_id", request.connector_id.as_deref())?;
        validate_optional_filter("owner_id", request.owner_id.as_deref())?;
        validate_optional_connector_session_state(request.state.as_deref())?;
        let conn = self.connect()?;
        let limit = request.limit.unwrap_or(100).clamp(1, 1000);
        let mut stmt = conn.prepare(&format!(
            "{CONNECTOR_SESSION_SELECT}
             WHERE (?1 IS NULL OR connector_id = ?1)
               AND (?2 IS NULL OR state = ?2)
               AND (?3 IS NULL OR owner_id = ?3)
             ORDER BY updated_at DESC, id ASC
             LIMIT ?4"
        ))?;
        let records = collect_connector_sessions(stmt.query_map(
            params![request.connector_id, request.state, request.owner_id, limit],
            row_to_connector_session,
        )?)?;
        Ok(records)
    }
}
