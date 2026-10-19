use super::scheduler::{RetryPolicy, SchedulerJobRecord};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PluginManifestRecord {
    pub id: String,
    pub plugin_id: String,
    pub version: String,
    pub name: Option<String>,
    pub entry: Option<Value>,
    pub capabilities: Vec<String>,
    pub state: String,
    pub metadata: Option<Value>,
    pub created_at: i64,
    pub updated_at: i64,
    pub disabled_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PutPluginManifest {
    pub id: Option<String>,
    pub plugin_id: String,
    pub version: String,
    pub name: Option<String>,
    pub entry: Option<Value>,
    pub capabilities: Vec<String>,
    pub metadata: Option<Value>,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GetPluginManifest {
    pub plugin_id: String,
    pub version: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListPluginManifests {
    pub state: Option<String>,
    pub capability: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdatePluginManifestState {
    pub plugin_id: String,
    pub version: String,
    pub state: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SubmitPluginAction {
    pub plugin_id: String,
    pub version: String,
    pub action_id: String,
    pub principal_id: String,
    pub payload: Value,
    pub required_capability: Option<String>,
    pub job_id: Option<String>,
    pub job_idempotency_key: Option<String>,
    pub scheduled_at: Option<i64>,
    pub not_before: Option<i64>,
    pub priority: Option<i64>,
    pub max_attempts: Option<i64>,
    pub retry_policy: Option<RetryPolicy>,
    pub budget_grant_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PluginActionSubmission {
    pub manifest: PluginManifestRecord,
    pub job: SchedulerJobRecord,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PluginInstallRecord {
    pub id: String,
    pub plugin_id: String,
    pub version: String,
    pub state: String,
    pub layout: Value,
    pub trust: Value,
    pub install_root_dir: String,
    pub metadata: Option<Value>,
    pub installed_at: i64,
    pub updated_at: i64,
    pub disabled_at: Option<i64>,
    pub removed_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PutPluginInstall {
    pub id: Option<String>,
    pub plugin_id: String,
    pub version: String,
    pub layout: Value,
    pub trust: Value,
    pub install_root_dir: String,
    pub metadata: Option<Value>,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ActivatePluginInstall {
    pub manifest: PutPluginManifest,
    pub install: PutPluginInstall,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PluginInstallActivation {
    pub manifest: PluginManifestRecord,
    pub install: PluginInstallRecord,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GetPluginInstall {
    pub plugin_id: String,
    pub version: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListPluginInstalls {
    pub plugin_id: Option<String>,
    pub state: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdatePluginInstallState {
    pub plugin_id: String,
    pub version: String,
    pub expected_state: String,
    pub state: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GetPluginActionExecutionAdmission {
    pub plugin_id: String,
    pub version: String,
    pub required_capability: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PluginActionExecutionAdmission {
    pub manifest: PluginManifestRecord,
    pub install: PluginInstallRecord,
}
