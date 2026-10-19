use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ContextEpochRecord {
    pub id: String,
    pub session_id: String,
    pub job_id: String,
    pub state: String,
    pub generation_state: String,
    pub generation_attempt: i64,
    pub max_provider_attempts: i64,
    pub previous_epoch_id: Option<String>,
    pub previous_summary_digest: Option<String>,
    pub source_head_sequence: i64,
    pub source_head_message_id: String,
    pub cut_sequence: i64,
    pub cut_message_id: String,
    pub retained_from_sequence: i64,
    pub retained_from_message_id: String,
    pub source_digest: String,
    pub policy: Value,
    pub policy_digest: String,
    pub model_endpoint: Value,
    pub request_digest: String,
    pub summary: Option<String>,
    pub summary_digest: Option<String>,
    pub usage: Option<Value>,
    pub error: Option<Value>,
    pub token_estimate_before: i64,
    pub token_estimate_after: i64,
    pub token_savings: i64,
    pub created_at: i64,
    pub activated_at: Option<i64>,
    pub finished_at: Option<i64>,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BeginContextEpoch {
    pub id: String,
    pub session_id: String,
    pub job_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub max_provider_attempts: i64,
    pub previous_epoch_id: Option<String>,
    pub previous_summary_digest: Option<String>,
    pub source_head_sequence: i64,
    pub source_head_message_id: String,
    pub cut_sequence: i64,
    pub cut_message_id: String,
    pub retained_from_sequence: i64,
    pub retained_from_message_id: String,
    pub source_digest: String,
    pub policy: Value,
    pub policy_digest: String,
    pub model_endpoint: Value,
    pub request_digest: String,
    pub token_estimate_before: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContextEpochMutationIdentity {
    pub epoch_id: String,
    pub job_id: String,
    pub worker_id: String,
    pub lease_token: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MarkContextEpochOutputObserved {
    pub epoch_id: String,
    pub job_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub generation_attempt: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FinishContextEpochGeneration {
    pub epoch_id: String,
    pub job_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub generation_attempt: i64,
    pub outcome: String,
    pub retryable: Option<bool>,
    pub summary: Option<String>,
    pub summary_digest: Option<String>,
    pub usage: Option<Value>,
    pub error: Option<Value>,
    pub token_estimate_after: Option<i64>,
    pub token_savings: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ActivateContextEpoch {
    pub epoch_id: String,
    pub job_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub expected_previous_epoch_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PruneContextEpochs {
    pub session_id: String,
    pub keep_last_superseded: Option<i64>,
    pub older_than_updated_at: Option<i64>,
    pub dry_run: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContextEpochPruneReceipt {
    pub session_id: String,
    pub scanned_count: i64,
    pub deleted_epoch_ids: Vec<String>,
    pub dry_run: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListContextEpochs {
    pub session_id: String,
    pub state: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GetActiveContextEpoch {
    pub session_id: String,
}
