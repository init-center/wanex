use super::repository::get_connector_registration_by_connector_tx;
use crate::{
    plugin::{get_manifest_by_plugin_tx, validate_plugin_capability},
    ConnectorRegistrationRecord, Result, SystemServiceError,
};

pub(crate) fn require_connector_capability_tx(
    tx: &rusqlite::Transaction<'_>,
    connector_id: &str,
    capability: &str,
) -> Result<ConnectorRegistrationRecord> {
    validate_plugin_capability(capability)?;
    let registration =
        get_connector_registration_by_connector_tx(tx, connector_id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!(
                "connector registration does not exist: {connector_id}"
            ))
        })?;
    if registration.state != "active" {
        return Err(SystemServiceError::Invariant(format!(
            "connector registration is not active: {connector_id}"
        )));
    }
    let manifest = get_manifest_by_plugin_tx(
        tx,
        &registration.plugin_id,
        Some(&registration.plugin_version),
    )?
    .ok_or_else(|| {
        SystemServiceError::Invariant(format!(
            "plugin manifest does not exist: {}@{}",
            registration.plugin_id, registration.plugin_version
        ))
    })?;
    if manifest.state != "registered" {
        return Err(SystemServiceError::Invariant(
            "plugin manifest is disabled".to_string(),
        ));
    }
    if !manifest.capabilities.iter().any(|item| item == capability) {
        return Err(SystemServiceError::Invariant(format!(
            "connector plugin capability not declared: {capability}"
        )));
    }
    Ok(registration)
}

pub(super) fn require_active_connector_tx(
    tx: &rusqlite::Transaction<'_>,
    connector_id: &str,
) -> Result<ConnectorRegistrationRecord> {
    let registration =
        get_connector_registration_by_connector_tx(tx, connector_id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!(
                "connector registration does not exist: {connector_id}"
            ))
        })?;
    if registration.state != "active" {
        return Err(SystemServiceError::Invariant(format!(
            "connector registration is not active: {connector_id}"
        )));
    }
    let manifest = get_manifest_by_plugin_tx(
        tx,
        &registration.plugin_id,
        Some(&registration.plugin_version),
    )?
    .ok_or_else(|| {
        SystemServiceError::Invariant(format!(
            "plugin manifest does not exist: {}@{}",
            registration.plugin_id, registration.plugin_version
        ))
    })?;
    if manifest.state != "registered" {
        return Err(SystemServiceError::Invariant(
            "plugin manifest is disabled".to_string(),
        ));
    }
    Ok(registration)
}
