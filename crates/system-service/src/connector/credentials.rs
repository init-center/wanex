use super::{
    authorization::require_active_connector_tx,
    repository::{
        append_connector_event_tx, collect_connector_credentials,
        get_connector_credential_by_id_tx, get_connector_credential_by_unique_tx,
        CONNECTOR_CREDENTIAL_SELECT,
    },
    validation::{
        validate_existing_connector_credential, validate_non_empty,
        validate_optional_connector_credential_state, validate_optional_filter,
        validate_put_connector_credential,
    },
};
use crate::{
    rows::row_to_connector_credential, ConnectorCredentialRecord, ListConnectorCredentials,
    PutConnectorCredential, Result, RevokeConnectorCredential, SystemService, SystemServiceError,
};
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

impl SystemService {
    pub fn put_connector_credential(
        &self,
        request: &PutConnectorCredential,
    ) -> Result<ConnectorCredentialRecord> {
        validate_put_connector_credential(request)?;
        let id = request
            .id
            .clone()
            .unwrap_or_else(|| format!("conncred_{}", Uuid::now_v7()));
        let metadata_json = request
            .metadata
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        require_active_connector_tx(&tx, &request.connector_id)?;

        if let Some(idempotency_key) = &request.idempotency_key {
            let existing = tx
                .query_row(
                    &format!("{CONNECTOR_CREDENTIAL_SELECT} WHERE idempotency_key = ?"),
                    params![idempotency_key],
                    row_to_connector_credential,
                )
                .optional()?;
            if let Some(record) = existing {
                validate_existing_connector_credential(&record, request)?;
                tx.commit()?;
                return Ok(record);
            }
        }

        if let Some(record) = get_connector_credential_by_unique_tx(
            &tx,
            &request.connector_id,
            &request.kind,
            &request.secret_ref,
        )? {
            validate_existing_connector_credential(&record, request)?;
            tx.commit()?;
            return Ok(record);
        }

        tx.execute(
            "INSERT INTO connector_credential (
                id, connector_id, kind, secret_ref, state, metadata_json,
                idempotency_key, created_at, updated_at, revoked_at
             ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, NULL)",
            params![
                id,
                request.connector_id,
                request.kind,
                request.secret_ref,
                metadata_json,
                request.idempotency_key,
                now,
                now
            ],
        )?;
        append_connector_event_tx(
            &tx,
            "connector.credential.put",
            &serde_json::json!({
                "connectorId": request.connector_id,
                "credentialId": id,
                "kind": request.kind
            }),
            now,
        )?;
        let record = get_connector_credential_by_id_tx(&tx, &id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!("connector credential insert missing: {id}"))
        })?;
        tx.commit()?;
        Ok(record)
    }

    pub fn list_connector_credentials(
        &self,
        request: &ListConnectorCredentials,
    ) -> Result<Vec<ConnectorCredentialRecord>> {
        validate_optional_filter("connector_id", request.connector_id.as_deref())?;
        validate_optional_connector_credential_state(request.state.as_deref())?;
        let conn = self.connect()?;
        let limit = request.limit.unwrap_or(100).clamp(1, 1000);
        let mut stmt = conn.prepare(&format!(
            "{CONNECTOR_CREDENTIAL_SELECT}
             WHERE (?1 IS NULL OR connector_id = ?1)
               AND (?2 IS NULL OR state = ?2)
             ORDER BY updated_at DESC, id ASC
             LIMIT ?3"
        ))?;
        let records = collect_connector_credentials(stmt.query_map(
            params![request.connector_id, request.state, limit],
            row_to_connector_credential,
        )?)?;
        Ok(records)
    }

    pub fn revoke_connector_credential(
        &self,
        request: &RevokeConnectorCredential,
    ) -> Result<ConnectorCredentialRecord> {
        validate_non_empty("credential_id", &request.credential_id)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let existing =
            get_connector_credential_by_id_tx(&tx, &request.credential_id)?.ok_or_else(|| {
                SystemServiceError::Invariant(format!(
                    "connector credential does not exist: {}",
                    request.credential_id
                ))
            })?;
        tx.execute(
            "UPDATE connector_credential
             SET state = 'revoked', updated_at = ?, revoked_at = ?
             WHERE id = ?",
            params![now, now, existing.id],
        )?;
        append_connector_event_tx(
            &tx,
            "connector.credential.revoked",
            &serde_json::json!({
                "connectorId": existing.connector_id,
                "credentialId": existing.id
            }),
            now,
        )?;
        let record =
            get_connector_credential_by_id_tx(&tx, &request.credential_id)?.ok_or_else(|| {
                SystemServiceError::Invariant(format!(
                    "connector credential revoke missing: {}",
                    request.credential_id
                ))
            })?;
        tx.commit()?;
        Ok(record)
    }
}
