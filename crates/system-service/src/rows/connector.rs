use super::json::json_from_column;
use crate::{ConnectorCredentialRecord, ConnectorRegistrationRecord, ConnectorSessionRecord};

pub(crate) fn row_to_connector_registration(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ConnectorRegistrationRecord> {
    let metadata_json: Option<String> = row.get(5)?;
    let metadata = metadata_json
        .map(|raw| json_from_column(&raw, 5))
        .transpose()?;
    Ok(ConnectorRegistrationRecord {
        id: row.get(0)?,
        connector_id: row.get(1)?,
        plugin_id: row.get(2)?,
        plugin_version: row.get(3)?,
        state: row.get(4)?,
        metadata,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
        disabled_at: row.get(8)?,
    })
}

pub(crate) fn row_to_connector_credential(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ConnectorCredentialRecord> {
    let metadata_json: Option<String> = row.get(5)?;
    let metadata = metadata_json
        .map(|raw| json_from_column(&raw, 5))
        .transpose()?;
    Ok(ConnectorCredentialRecord {
        id: row.get(0)?,
        connector_id: row.get(1)?,
        kind: row.get(2)?,
        secret_ref: row.get(3)?,
        state: row.get(4)?,
        metadata,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
        revoked_at: row.get(8)?,
    })
}
pub(crate) fn row_to_connector_session(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ConnectorSessionRecord> {
    let metadata_json: Option<String> = row.get(7)?;
    let last_error_json: Option<String> = row.get(8)?;
    let metadata = metadata_json
        .map(|raw| json_from_column(&raw, 7))
        .transpose()?;
    let last_error = last_error_json
        .map(|raw| json_from_column(&raw, 8))
        .transpose()?;
    Ok(ConnectorSessionRecord {
        id: row.get(0)?,
        connector_id: row.get(1)?,
        credential_id: row.get(2)?,
        state: row.get(3)?,
        owner_id: row.get(4)?,
        lease_token: row.get(5)?,
        lease_expires_at: row.get(6)?,
        metadata,
        last_error,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
        finished_at: row.get(11)?,
    })
}
