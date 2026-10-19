use crate::{
    event_store::append_event_tx,
    rows::{row_to_connector_credential, row_to_connector_registration, row_to_connector_session},
    ConnectorCredentialRecord, ConnectorRegistrationRecord, ConnectorSessionRecord, EventScope,
    Result,
};
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

pub(super) const CONNECTOR_REGISTRATION_SELECT: &str = "SELECT
    id, connector_id, plugin_id, plugin_version, state, metadata_json,
    created_at, updated_at, disabled_at
 FROM connector_registration";

pub(super) const CONNECTOR_CREDENTIAL_SELECT: &str = "SELECT
    id, connector_id, kind, secret_ref, state, metadata_json,
    created_at, updated_at, revoked_at
 FROM connector_credential";

pub(super) const CONNECTOR_SESSION_SELECT: &str = "SELECT
    id, connector_id, credential_id, state, owner_id, lease_token,
    lease_expires_at, metadata_json, last_error_json,
    created_at, updated_at, finished_at
 FROM connector_session";

pub(super) fn get_connector_credential_by_id_tx(
    tx: &rusqlite::Transaction<'_>,
    id: &str,
) -> Result<Option<ConnectorCredentialRecord>> {
    tx.query_row(
        &format!("{CONNECTOR_CREDENTIAL_SELECT} WHERE id = ?"),
        params![id],
        row_to_connector_credential,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_connector_credential_by_unique_tx(
    tx: &rusqlite::Transaction<'_>,
    connector_id: &str,
    kind: &str,
    secret_ref: &str,
) -> Result<Option<ConnectorCredentialRecord>> {
    tx.query_row(
        &format!(
            "{CONNECTOR_CREDENTIAL_SELECT}
             WHERE connector_id = ? AND kind = ? AND secret_ref = ?"
        ),
        params![connector_id, kind, secret_ref],
        row_to_connector_credential,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn collect_connector_credentials(
    rows: impl Iterator<Item = rusqlite::Result<ConnectorCredentialRecord>>,
) -> Result<Vec<ConnectorCredentialRecord>> {
    let mut records = Vec::new();
    for row in rows {
        records.push(row?);
    }
    Ok(records)
}

pub(super) fn get_connector_session_by_id_tx(
    tx: &rusqlite::Transaction<'_>,
    id: &str,
) -> Result<Option<ConnectorSessionRecord>> {
    tx.query_row(
        &format!("{CONNECTOR_SESSION_SELECT} WHERE id = ?"),
        params![id],
        row_to_connector_session,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_active_connector_session_by_connector_tx(
    tx: &rusqlite::Transaction<'_>,
    connector_id: &str,
    now: i64,
) -> Result<Option<ConnectorSessionRecord>> {
    tx.query_row(
        &format!(
            "{CONNECTOR_SESSION_SELECT}
             WHERE connector_id = ?
               AND state IN ('connecting', 'connected')
               AND lease_expires_at > ?
             ORDER BY updated_at DESC, id ASC
             LIMIT 1"
        ),
        params![connector_id, now],
        row_to_connector_session,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_connector_registration_by_id_tx(
    tx: &rusqlite::Transaction<'_>,
    id: &str,
) -> Result<Option<ConnectorRegistrationRecord>> {
    tx.query_row(
        &format!("{CONNECTOR_REGISTRATION_SELECT} WHERE id = ?"),
        params![id],
        row_to_connector_registration,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_connector_registration_by_connector_tx(
    tx: &rusqlite::Transaction<'_>,
    connector_id: &str,
) -> Result<Option<ConnectorRegistrationRecord>> {
    tx.query_row(
        &format!("{CONNECTOR_REGISTRATION_SELECT} WHERE connector_id = ?"),
        params![connector_id],
        row_to_connector_registration,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn collect_connector_registrations(
    rows: impl Iterator<Item = rusqlite::Result<ConnectorRegistrationRecord>>,
) -> Result<Vec<ConnectorRegistrationRecord>> {
    let mut records = Vec::new();
    for row in rows {
        records.push(row?);
    }
    Ok(records)
}

pub(super) fn collect_connector_sessions(
    rows: impl Iterator<Item = rusqlite::Result<ConnectorSessionRecord>>,
) -> Result<Vec<ConnectorSessionRecord>> {
    let mut records = Vec::new();
    for row in rows {
        records.push(row?);
    }
    Ok(records)
}

pub(super) fn append_connector_event_tx(
    tx: &rusqlite::Transaction<'_>,
    event_type: &str,
    payload: &serde_json::Value,
    occurred_at: i64,
) -> Result<()> {
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        event_type,
        &EventScope::default(),
        payload,
        occurred_at,
    )
}
