use super::scheduler::SchedulerJobRecord;
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MediaGenerationOperationRecord {
    pub id: String,
    pub job_id: String,
    pub principal_id: String,
    pub idempotency_key: String,
    pub conversation: Option<MediaGenerationConversationRelation>,
    pub state: String,
    pub binding: Value,
    pub dispatch_attempt: i64,
    pub external_operation_id: Option<String>,
    pub provider_checkpoint: Option<Value>,
    pub poll_count: i64,
    pub consecutive_poll_failures: i64,
    pub next_poll_at: Option<i64>,
    pub last_poll_error: Option<Value>,
    pub output_references: Vec<Value>,
    pub output_resource_ids: Vec<String>,
    pub progress: Option<Value>,
    pub error: Option<Value>,
    pub cancel_requested_at: Option<i64>,
    pub cancel_reason: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MediaGenerationConversationRelation {
    pub session_id: String,
    pub turn_id: String,
    pub source_message_id: String,
    pub tool_execution_id: String,
    pub tool_call_id: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SubmitMediaGenerationOperation {
    pub id: Option<String>,
    pub job_id: Option<String>,
    pub principal_id: String,
    pub idempotency_key: String,
    pub binding: Value,
    pub priority: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MediaGenerationOperationSubmission {
    pub operation: MediaGenerationOperationRecord,
    pub job: SchedulerJobRecord,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BeginMediaGenerationOperation {
    pub operation_id: String,
    pub worker_id: String,
    pub lease_token: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MediaGenerationBeginReceipt {
    pub operation: MediaGenerationOperationRecord,
    pub job: SchedulerJobRecord,
    pub action: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AcceptMediaGenerationOperation {
    pub operation_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub external_operation_id: String,
    pub provider_checkpoint: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SuspendMediaGenerationOperation {
    pub operation_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub delay_ms: i64,
    pub outcome: String,
    pub provider_checkpoint: Option<Value>,
    pub progress: Option<Value>,
    pub error: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MediaGenerationSuspendReceipt {
    pub operation: MediaGenerationOperationRecord,
    pub job: SchedulerJobRecord,
    pub action: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RecordMediaGenerationOutputs {
    pub operation_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub poll_outcome: String,
    pub output_references: Vec<Value>,
    pub progress: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CompleteMediaGenerationOperation {
    pub operation_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub poll_outcome: String,
    pub output_resource_ids: Vec<String>,
    pub result: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SettleMediaGenerationOperation {
    pub operation_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub poll_outcome: String,
    pub outcome: String,
    pub error: Option<Value>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RequestMediaGenerationCancel {
    pub operation_id: String,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GetMediaGenerationOperation {
    pub operation_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListMediaGenerationOperations {
    pub principal_id: Option<String>,
    pub state: Option<String>,
    pub limit: Option<i64>,
}
