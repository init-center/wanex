use super::{
    repository::{append_plugin_event_tx, get_install_by_plugin_tx, get_manifest_by_plugin_tx},
    validation::{validate_plugin_capability, validate_submit_plugin_action},
};
use crate::{
    scheduler::enqueue_job_tx, EnqueueJob, GetPluginActionExecutionAdmission,
    PluginActionExecutionAdmission, PluginActionSubmission, PluginInstallRecord,
    PluginManifestRecord, Result, SchedulerJobKind, SubmitPluginAction, SystemService,
    SystemServiceError,
};
use rusqlite::Transaction;

fn require_plugin_action_execution_admission_tx(
    tx: &Transaction<'_>,
    plugin_id: &str,
    version: &str,
    required_capability: Option<&str>,
) -> Result<PluginActionExecutionAdmission> {
    let manifest = get_manifest_by_plugin_tx(tx, plugin_id, Some(version))?.ok_or_else(|| {
        SystemServiceError::Invariant(format!(
            "plugin manifest does not exist: {plugin_id}@{version}"
        ))
    })?;
    if manifest.state != "registered" {
        return Err(SystemServiceError::Invariant(format!(
            "plugin manifest is not registered: {plugin_id}@{version}"
        )));
    }
    if let Some(capability) = required_capability {
        if !manifest.capabilities.iter().any(|item| item == capability) {
            return Err(SystemServiceError::Invariant(format!(
                "plugin capability not declared: {capability}"
            )));
        }
    }
    let install = get_install_by_plugin_tx(tx, plugin_id, Some(version))?.ok_or_else(|| {
        SystemServiceError::Invariant(format!(
            "plugin install does not exist: {plugin_id}@{version}"
        ))
    })?;
    validate_plugin_install_execution_trust(&manifest, &install)?;
    Ok(PluginActionExecutionAdmission { manifest, install })
}

fn validate_plugin_install_execution_trust(
    manifest: &PluginManifestRecord,
    install: &PluginInstallRecord,
) -> Result<()> {
    if install.plugin_id != manifest.plugin_id || install.version != manifest.version {
        return Err(SystemServiceError::Invariant(
            "plugin install identity does not match manifest".to_string(),
        ));
    }
    if install.state != "installed" {
        return Err(SystemServiceError::Invariant(format!(
            "plugin install is not installed: {}@{} is {}",
            install.plugin_id, install.version, install.state
        )));
    }
    let layout = install.layout.as_object().ok_or_else(|| {
        SystemServiceError::Invariant("plugin install layout must be an object".to_string())
    })?;
    if layout.get("pluginId").and_then(serde_json::Value::as_str)
        != Some(manifest.plugin_id.as_str())
        || layout.get("version").and_then(serde_json::Value::as_str)
            != Some(manifest.version.as_str())
    {
        return Err(SystemServiceError::Invariant(
            "plugin install layout identity does not match manifest".to_string(),
        ));
    }
    let trust = install.trust.as_object().ok_or_else(|| {
        SystemServiceError::Invariant("plugin install trust must be an object".to_string())
    })?;
    if trust.get("kind").and_then(serde_json::Value::as_str)
        != Some("wanex.plugin.package.trust.v1")
        || trust.get("pluginId").and_then(serde_json::Value::as_str)
            != Some(manifest.plugin_id.as_str())
        || trust.get("version").and_then(serde_json::Value::as_str)
            != Some(manifest.version.as_str())
    {
        return Err(SystemServiceError::Invariant(
            "plugin install trust identity does not match manifest".to_string(),
        ));
    }
    let source_kind = trust
        .get("source")
        .and_then(serde_json::Value::as_object)
        .and_then(|value| value.get("kind"))
        .and_then(serde_json::Value::as_str);
    if !matches!(
        source_kind,
        Some("local" | "registry" | "archive" | "git" | "builtin")
    ) {
        return Err(SystemServiceError::Invariant(
            "plugin install trust source is invalid".to_string(),
        ));
    }
    let trusted_root = trust
        .get("install")
        .and_then(serde_json::Value::as_object)
        .and_then(|value| value.get("rootDir"))
        .and_then(serde_json::Value::as_str);
    if trusted_root != Some(install.install_root_dir.as_str()) {
        return Err(SystemServiceError::Invariant(
            "plugin install trust root does not match install record".to_string(),
        ));
    }
    let decision = trust
        .get("decision")
        .and_then(serde_json::Value::as_object)
        .and_then(|value| value.get("status"))
        .and_then(serde_json::Value::as_str);
    if decision != Some("allow") {
        return Err(SystemServiceError::Invariant(
            "plugin install trust decision is not allow".to_string(),
        ));
    }
    if let Some(signature) = trust.get("signature") {
        let signature = signature.as_object().ok_or_else(|| {
            SystemServiceError::Invariant("plugin install signature must be an object".to_string())
        })?;
        if signature
            .get("kind")
            .and_then(serde_json::Value::as_str)
            .is_none_or(str::is_empty)
            || signature
                .get("verified")
                .and_then(serde_json::Value::as_bool)
                != Some(true)
        {
            return Err(SystemServiceError::Invariant(
                "plugin install signature is not verified".to_string(),
            ));
        }
    }
    Ok(())
}

impl SystemService {
    pub fn submit_plugin_action(
        &self,
        request: &SubmitPluginAction,
    ) -> Result<PluginActionSubmission> {
        validate_submit_plugin_action(request)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        let admission = require_plugin_action_execution_admission_tx(
            &tx,
            &request.plugin_id,
            &request.version,
            request.required_capability.as_deref(),
        )?;
        let manifest = admission.manifest;
        let job_idempotency_key = request.job_idempotency_key.clone().unwrap_or_else(|| {
            format!(
                "plugin:{}:{}:{}:job",
                manifest.plugin_id, manifest.version, request.action_id
            )
        });
        let job = enqueue_job_tx(
            &tx,
            &EnqueueJob {
                id: request.job_id.clone(),
                kind: SchedulerJobKind::PluginAction,
                queue: None,
                principal_id: request.principal_id.clone(),
                payload: serde_json::json!({
                    "pluginId": manifest.plugin_id,
                    "version": manifest.version,
                    "actionId": request.action_id,
                    "requiredCapability": request.required_capability,
                    "payload": request.payload
                }),
                scheduled_at: request.scheduled_at,
                not_before: request.not_before,
                priority: request.priority,
                concurrency_key: None,
                max_attempts: request.max_attempts,
                retry_policy: request.retry_policy.clone(),
                idempotency_key: Some(job_idempotency_key),
                budget_grant_id: request.budget_grant_id.clone(),
            },
            now,
        )?;
        append_plugin_event_tx(
            &tx,
            "plugin.action.submitted",
            &serde_json::json!({
                "pluginId": manifest.plugin_id,
                "version": manifest.version,
                "actionId": request.action_id,
                "jobId": job.id
            }),
            now,
        )?;
        tx.commit()?;
        Ok(PluginActionSubmission { manifest, job })
    }

    pub fn get_plugin_action_execution_admission(
        &self,
        request: &GetPluginActionExecutionAdmission,
    ) -> Result<PluginActionExecutionAdmission> {
        if request.plugin_id.is_empty()
            || request.version.is_empty()
            || request.required_capability.is_empty()
        {
            return Err(SystemServiceError::Invariant(
                "plugin action admission plugin/version/capability must not be empty".to_string(),
            ));
        }
        validate_plugin_capability(&request.required_capability)?;
        let mut conn = self.connect()?;
        let tx = conn.transaction()?;
        let admission = require_plugin_action_execution_admission_tx(
            &tx,
            &request.plugin_id,
            &request.version,
            Some(&request.required_capability),
        )?;
        tx.commit()?;
        Ok(admission)
    }
}
