use super::{resources::ResourceInputEvidence, sessions::SessionMessageRecord};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProviderInvocationRecord {
    pub id: String,
    pub session_id: String,
    pub turn_id: String,
    pub attempt_id: String,
    pub input_id: String,
    pub job_id: String,
    pub step: i64,
    pub invocation_number: i64,
    pub execution_binding_digest: String,
    pub request_digest: String,
    pub input_resources: Vec<ResourceInputEvidence>,
    pub response_checkpoint: Option<Value>,
    pub response_digest: Option<String>,
    pub state: String,
    pub output_observed: bool,
    pub provider_request_id: Option<String>,
    pub assistant_message_id: Option<String>,
    pub error: Option<Value>,
    pub started_at: i64,
    pub updated_at: i64,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BeginProviderInvocation {
    pub id: Option<String>,
    pub session_id: String,
    pub turn_id: String,
    pub attempt_id: String,
    pub input_id: String,
    pub job_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub step: i64,
    pub invocation_number: i64,
    pub request_digest: String,
    pub input_resources: Vec<ResourceInputEvidence>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CheckpointProviderInvocation {
    pub session_id: String,
    pub turn_id: String,
    pub attempt_id: String,
    pub input_id: String,
    pub job_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub invocation_id: String,
    pub provider_request_id: Option<String>,
    pub response: Value,
    pub response_digest: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MarkProviderInvocationOutput {
    pub session_id: String,
    pub turn_id: String,
    pub attempt_id: String,
    pub input_id: String,
    pub job_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub invocation_id: String,
    pub provider_request_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FinishProviderInvocation {
    pub session_id: String,
    pub turn_id: String,
    pub attempt_id: String,
    pub input_id: String,
    pub job_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub invocation_id: String,
    pub outcome: String,
    pub assistant_message: Option<Value>,
    pub provider_state: Option<Value>,
    pub provider_request_id: Option<String>,
    pub error: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FinishProviderInvocationReceipt {
    pub invocation: ProviderInvocationRecord,
    pub assistant_message: Option<SessionMessageRecord>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListProviderInvocations {
    pub turn_id: Option<String>,
    pub session_id: Option<String>,
}
