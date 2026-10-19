use crate::{
    PluginInstallRecord, PluginManifestRecord, PutPluginInstall, PutPluginManifest, Result,
    SubmitPluginAction, SystemServiceError,
};

pub(super) fn validate_put_manifest(request: &PutPluginManifest) -> Result<()> {
    if request.plugin_id.is_empty() || request.version.is_empty() {
        return Err(SystemServiceError::Invariant(
            "plugin id/version must not be empty".to_string(),
        ));
    }
    if request.id.as_deref() == Some("") || request.idempotency_key.as_deref() == Some("") {
        return Err(SystemServiceError::Invariant(
            "plugin manifest id/idempotency_key must not be empty".to_string(),
        ));
    }
    if request.capabilities.is_empty() {
        return Err(SystemServiceError::Invariant(
            "plugin manifest capabilities must not be empty".to_string(),
        ));
    }
    for capability in &request.capabilities {
        validate_plugin_capability(capability)?;
    }
    Ok(())
}

pub(super) fn validate_submit_plugin_action(request: &SubmitPluginAction) -> Result<()> {
    if request.plugin_id.is_empty()
        || request.version.is_empty()
        || request.action_id.is_empty()
        || request.principal_id.is_empty()
    {
        return Err(SystemServiceError::Invariant(
            "plugin action plugin/version/action/principal ids must not be empty".to_string(),
        ));
    }
    if let Some(capability) = &request.required_capability {
        validate_plugin_capability(capability)?;
    }
    Ok(())
}

pub(super) fn validate_put_plugin_install(request: &PutPluginInstall) -> Result<()> {
    if request.plugin_id.is_empty()
        || request.version.is_empty()
        || request.install_root_dir.is_empty()
    {
        return Err(SystemServiceError::Invariant(
            "plugin install plugin/version/root must not be empty".to_string(),
        ));
    }
    if request.id.as_deref() == Some("") || request.idempotency_key.as_deref() == Some("") {
        return Err(SystemServiceError::Invariant(
            "plugin install id/idempotency_key must not be empty".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn validate_existing_manifest(
    record: &PluginManifestRecord,
    request: &PutPluginManifest,
) -> Result<()> {
    let entry_matches = match (&record.entry, &request.entry) {
        (None, None) => true,
        (Some(left), Some(right)) => left == right,
        _ => false,
    };
    let metadata_matches = match (&record.metadata, &request.metadata) {
        (None, None) => true,
        (Some(left), Some(right)) => left == right,
        _ => false,
    };
    if record.plugin_id != request.plugin_id
        || record.version != request.version
        || record.name != request.name
        || record.capabilities != request.capabilities
        || !entry_matches
        || !metadata_matches
    {
        return Err(SystemServiceError::Invariant(format!(
            "plugin manifest already exists with different content: {}@{}",
            record.plugin_id, record.version
        )));
    }
    Ok(())
}

pub(super) fn validate_existing_install(
    record: &PluginInstallRecord,
    request: &PutPluginInstall,
) -> Result<()> {
    let metadata_matches = match (&record.metadata, &request.metadata) {
        (None, None) => true,
        (Some(left), Some(right)) => left == right,
        _ => false,
    };
    if record.plugin_id != request.plugin_id
        || record.version != request.version
        || record.layout != request.layout
        || record.trust != request.trust
        || record.install_root_dir != request.install_root_dir
        || !metadata_matches
    {
        return Err(SystemServiceError::Invariant(format!(
            "plugin install already exists with different content: {}@{}",
            record.plugin_id, record.version
        )));
    }
    Ok(())
}

pub(super) fn validate_manifest_state(state: &str) -> Result<()> {
    if !matches!(state, "registered" | "disabled") {
        return Err(SystemServiceError::Invariant(format!(
            "invalid plugin manifest state: {state}"
        )));
    }
    Ok(())
}

pub(super) fn validate_optional_manifest_state(state: Option<&str>) -> Result<()> {
    if let Some(state) = state {
        validate_manifest_state(state)?;
    }
    Ok(())
}

pub(super) fn validate_install_state(state: &str) -> Result<()> {
    if !matches!(state, "installed" | "disabled" | "removed") {
        return Err(SystemServiceError::Invariant(format!(
            "invalid plugin install state: {state}"
        )));
    }
    Ok(())
}

pub(super) fn validate_optional_install_state(state: Option<&str>) -> Result<()> {
    if let Some(state) = state {
        validate_install_state(state)?;
    }
    Ok(())
}

pub(crate) fn validate_plugin_capability(capability: &str) -> Result<()> {
    if !matches!(
        capability,
        "resource.read"
            | "resource.write"
            | "workspace.change.propose"
            | "delegation.graph.read"
            | "delegation.graph.write"
            | "team.conversation.read"
            | "team.conversation.write"
            | "channel.connect"
            | "channel.receive"
            | "channel.deliver"
            | "config.read"
            | "config.write"
            | "network.fetch"
    ) {
        return Err(SystemServiceError::Invariant(format!(
            "invalid plugin capability: {capability}"
        )));
    }
    Ok(())
}
