use crate::{
    ConnectorCredentialRecord, ConnectorRegistrationRecord, ConnectorSessionRecord,
    FinishConnectorSession, HeartbeatConnectorSession, PutConnectorCredential,
    PutConnectorRegistration, Result, StartConnectorSession, SystemServiceError,
};

pub(super) fn validate_put_connector_registration(
    request: &PutConnectorRegistration,
) -> Result<()> {
    validate_non_empty("connector_id", &request.connector_id)?;
    validate_non_empty("plugin_id", &request.plugin_id)?;
    validate_optional_filter("id", request.id.as_deref())?;
    validate_optional_filter("version", request.version.as_deref())?;
    validate_optional_filter("idempotency_key", request.idempotency_key.as_deref())?;
    Ok(())
}

pub(super) fn validate_put_connector_credential(request: &PutConnectorCredential) -> Result<()> {
    validate_non_empty("connector_id", &request.connector_id)?;
    validate_non_empty("kind", &request.kind)?;
    validate_non_empty("secret_ref", &request.secret_ref)?;
    validate_optional_filter("id", request.id.as_deref())?;
    validate_optional_filter("idempotency_key", request.idempotency_key.as_deref())?;
    Ok(())
}

pub(super) fn validate_existing_connector_credential(
    record: &ConnectorCredentialRecord,
    request: &PutConnectorCredential,
) -> Result<()> {
    if record.connector_id != request.connector_id
        || record.kind != request.kind
        || record.secret_ref != request.secret_ref
    {
        return Err(SystemServiceError::Invariant(
            "connector credential idempotency conflict".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn validate_existing_connector_session(
    record: &ConnectorSessionRecord,
    request: &StartConnectorSession,
) -> Result<()> {
    if record.connector_id != request.connector_id
        || record.credential_id != request.credential_id
        || record.owner_id != request.owner_id
    {
        return Err(SystemServiceError::Invariant(
            "connector session idempotency conflict".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn validate_start_connector_session(request: &StartConnectorSession) -> Result<()> {
    validate_non_empty("connector_id", &request.connector_id)?;
    validate_non_empty("credential_id", &request.credential_id)?;
    validate_non_empty("owner_id", &request.owner_id)?;
    validate_positive("lease_ms", request.lease_ms)?;
    validate_optional_filter("id", request.id.as_deref())?;
    validate_optional_filter("idempotency_key", request.idempotency_key.as_deref())?;
    if let Some(state) = &request.state {
        validate_live_connector_session_state(state)?;
    }
    Ok(())
}

pub(super) fn validate_heartbeat_connector_session(
    request: &HeartbeatConnectorSession,
) -> Result<()> {
    validate_non_empty("session_id", &request.session_id)?;
    validate_non_empty("owner_id", &request.owner_id)?;
    validate_non_empty("lease_token", &request.lease_token)?;
    validate_positive("lease_ms", request.lease_ms)?;
    if let Some(state) = &request.state {
        validate_live_connector_session_state(state)?;
    }
    Ok(())
}

pub(super) fn validate_finish_connector_session(request: &FinishConnectorSession) -> Result<()> {
    validate_non_empty("session_id", &request.session_id)?;
    validate_non_empty("owner_id", &request.owner_id)?;
    validate_non_empty("lease_token", &request.lease_token)?;
    if !matches!(request.state.as_str(), "disconnected" | "failed") {
        return Err(SystemServiceError::Invariant(format!(
            "invalid connector session finish state: {}",
            request.state
        )));
    }
    Ok(())
}

pub(super) fn validate_existing_connector_registration(
    record: &ConnectorRegistrationRecord,
    request: &PutConnectorRegistration,
) -> Result<()> {
    if record.connector_id != request.connector_id || record.plugin_id != request.plugin_id {
        return Err(SystemServiceError::Invariant(
            "connector registration idempotency conflict".to_string(),
        ));
    }
    if let Some(version) = &request.version {
        if record.plugin_version != *version {
            return Err(SystemServiceError::Invariant(
                "connector registration idempotency conflict".to_string(),
            ));
        }
    }
    Ok(())
}

fn validate_connector_credential_state(state: &str) -> Result<()> {
    if !matches!(state, "active" | "revoked") {
        return Err(SystemServiceError::Invariant(format!(
            "invalid connector credential state: {state}"
        )));
    }
    Ok(())
}

pub(super) fn validate_optional_connector_credential_state(state: Option<&str>) -> Result<()> {
    if let Some(state) = state {
        validate_connector_credential_state(state)?;
    }
    Ok(())
}

fn validate_live_connector_session_state(state: &str) -> Result<()> {
    if !matches!(state, "connecting" | "connected") {
        return Err(SystemServiceError::Invariant(format!(
            "invalid live connector session state: {state}"
        )));
    }
    Ok(())
}

fn validate_connector_session_state(state: &str) -> Result<()> {
    if !matches!(
        state,
        "connecting" | "connected" | "disconnected" | "expired" | "failed"
    ) {
        return Err(SystemServiceError::Invariant(format!(
            "invalid connector session state: {state}"
        )));
    }
    Ok(())
}

pub(super) fn validate_optional_connector_session_state(state: Option<&str>) -> Result<()> {
    if let Some(state) = state {
        validate_connector_session_state(state)?;
    }
    Ok(())
}

pub(super) fn validate_connector_registration_state(state: &str) -> Result<()> {
    if !matches!(state, "active" | "disabled") {
        return Err(SystemServiceError::Invariant(format!(
            "invalid connector registration state: {state}"
        )));
    }
    Ok(())
}

pub(super) fn validate_optional_connector_registration_state(state: Option<&str>) -> Result<()> {
    if let Some(state) = state {
        validate_connector_registration_state(state)?;
    }
    Ok(())
}

fn validate_positive(name: &str, value: i64) -> Result<()> {
    if value <= 0 {
        return Err(SystemServiceError::Invariant(format!(
            "connector {name} must be positive"
        )));
    }
    Ok(())
}

pub(super) fn validate_non_empty(name: &str, value: &str) -> Result<()> {
    if value.is_empty() {
        return Err(SystemServiceError::Invariant(format!(
            "connector {name} must not be empty"
        )));
    }
    Ok(())
}

pub(super) fn validate_optional_filter(name: &str, value: Option<&str>) -> Result<()> {
    if value == Some("") {
        return Err(SystemServiceError::Invariant(format!(
            "connector {name} must not be empty"
        )));
    }
    Ok(())
}
