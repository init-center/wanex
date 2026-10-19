use super::scheduler::{RetryPolicy, SchedulerJobRecord};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChannelBindingRecord {
    pub id: String,
    pub connector_id: String,
    pub channel_kind: String,
    pub channel_id: String,
    pub external_identity_id: String,
    pub principal_id: String,
    pub display_name: Option<String>,
    pub state: String,
    pub metadata: Option<Value>,
    pub created_at: i64,
    pub updated_at: i64,
    pub revoked_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PutChannelBinding {
    pub id: Option<String>,
    pub connector_id: String,
    pub channel_kind: String,
    pub channel_id: String,
    pub external_identity_id: String,
    pub principal_id: String,
    pub display_name: Option<String>,
    pub metadata: Option<Value>,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListChannelBindings {
    pub connector_id: Option<String>,
    pub channel_kind: Option<String>,
    pub channel_id: Option<String>,
    pub principal_id: Option<String>,
    pub external_identity_id: Option<String>,
    pub state: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RevokeChannelBinding {
    pub binding_id: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChannelInboundEventRecord {
    pub id: String,
    pub connector_id: String,
    pub channel_kind: String,
    pub channel_id: String,
    pub external_event_id: String,
    pub external_thread_id: Option<String>,
    pub sender_external_identity_id: String,
    pub principal_id: Option<String>,
    pub payload: Value,
    pub state: String,
    pub metadata: Option<Value>,
    pub received_at: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IngestChannelInboundEvent {
    pub id: Option<String>,
    pub connector_id: String,
    pub channel_kind: String,
    pub channel_id: String,
    pub external_event_id: String,
    pub external_thread_id: Option<String>,
    pub sender_external_identity_id: String,
    pub principal_id: Option<String>,
    pub payload: Value,
    pub metadata: Option<Value>,
    pub received_at: Option<i64>,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListChannelInboundEvents {
    pub connector_id: Option<String>,
    pub channel_kind: Option<String>,
    pub channel_id: Option<String>,
    pub state: Option<String>,
    pub after_received_at: Option<i64>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct UpdateChannelInboundEventState {
    pub event_id: String,
    pub state: String,
    pub metadata: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChannelDeliveryRecord {
    pub id: String,
    pub connector_id: String,
    pub channel_kind: String,
    pub channel_id: String,
    pub target_external_identity_id: Option<String>,
    pub external_thread_id: Option<String>,
    pub principal_id: String,
    pub payload: Value,
    pub state: String,
    pub metadata: Option<Value>,
    pub scheduler_job_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SubmitChannelDelivery {
    pub id: Option<String>,
    pub connector_id: String,
    pub channel_kind: String,
    pub channel_id: String,
    pub target_external_identity_id: Option<String>,
    pub external_thread_id: Option<String>,
    pub principal_id: String,
    pub payload: Value,
    pub metadata: Option<Value>,
    pub job_id: Option<String>,
    pub idempotency_key: Option<String>,
    pub scheduled_at: Option<i64>,
    pub not_before: Option<i64>,
    pub priority: Option<i64>,
    pub max_attempts: Option<i64>,
    pub retry_policy: Option<RetryPolicy>,
    pub budget_grant_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChannelDeliverySubmission {
    pub delivery: ChannelDeliveryRecord,
    pub job: SchedulerJobRecord,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CompleteChannelDelivery {
    pub delivery_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub result: Option<Value>,
    pub metadata: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FailChannelDelivery {
    pub delivery_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub error: Value,
    pub metadata: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChannelDeliveryAcknowledgement {
    pub delivery: ChannelDeliveryRecord,
    pub job: SchedulerJobRecord,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChannelProjectionRecord {
    pub id: String,
    pub inbound_event_id: String,
    pub target_kind: String,
    pub target_id: Option<String>,
    pub target_job_id: Option<String>,
    pub state: String,
    pub target: Value,
    pub metadata: Option<Value>,
    pub idempotency_key: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectChannelInboundEvent {
    pub id: Option<String>,
    pub inbound_event_id: String,
    pub target: Value,
    pub metadata: Option<Value>,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListChannelProjections {
    pub inbound_event_id: Option<String>,
    pub target_kind: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChannelProjectionReceipt {
    pub projection: ChannelProjectionRecord,
    pub job: Option<SchedulerJobRecord>,
}
