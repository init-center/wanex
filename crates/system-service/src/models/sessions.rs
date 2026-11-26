use super::scheduler::SchedulerJobRecord;
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionRecord {
    pub id: String,
    pub title: Option<String>,
    pub kind: String,
    pub scope: Option<SessionScope>,
    pub status: String,
    pub revision: i64,
    pub created_at: i64,
    pub updated_at: i64,
    pub archived_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub forked_from_session_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionScope {
    pub kind: String,
    pub id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionPageCursor {
    pub updated_at: i64,
    pub session_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RenameSession {
    pub session_id: String,
    pub title: String,
    pub expected_revision: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionStateTransition {
    pub session_id: String,
    pub expected_revision: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ForkSession {
    pub source_session_id: String,
    pub through_message_id: Option<String>,
    pub idempotency_key: String,
    pub title: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionForkProvenance {
    pub source_session_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_session_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_session_status: Option<String>,
    pub source_deleted: bool,
    pub source_message_id: String,
    pub source_sequence: i64,
    pub forked_message_count: i64,
    pub forked_at: i64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub siblings: Vec<SessionForkChildSummary>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionForkChildSummary {
    pub session_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    pub status: String,
    pub source_message_id: String,
    pub source_sequence: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ForkSessionReceipt {
    pub session: SessionRecord,
    pub fork: SessionForkProvenance,
    pub copied_message_count: i64,
    pub repeated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListSessions {
    pub unscoped_only: bool,
    pub kind: Option<String>,
    pub status: Option<String>,
    pub updated_before: Option<i64>,
    pub updated_after: Option<i64>,
    pub scope: Option<SessionScope>,
    pub before: Option<SessionPageCursor>,
    pub limit: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionInputRecord {
    pub id: String,
    pub session_id: String,
    pub principal_id: String,
    pub idempotency_key: String,
    pub input_type: String,
    pub content: Value,
    pub origin: Option<Value>,
    pub intent: String,
    pub run_control_policy: Option<String>,
    pub expected_turn_id: Option<String>,
    pub status: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AdmitSessionInput {
    pub id: Option<String>,
    pub session_id: String,
    pub principal_id: String,
    pub idempotency_key: String,
    pub input_type: Option<String>,
    pub content: Value,
    pub origin: Option<Value>,
    pub intent: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionMessageRecord {
    pub output_phase: Option<String>,
    pub id: String,
    pub session_id: String,
    pub sequence: i64,
    pub turn_id: String,
    pub attempt_id: Option<String>,
    pub input_id: Option<String>,
    pub role: String,
    pub status: String,
    pub content: Value,
    pub provider_state: Option<Value>,
    pub execution_binding_digest: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AppendSessionMessage {
    pub session_id: String,
    pub turn_id: String,
    pub attempt_id: String,
    pub input_id: String,
    pub job_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub idempotency_key: String,
    pub role: String,
    pub content: Value,
    pub provider_state: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SettleSessionTurn {
    pub session_id: String,
    pub turn_id: String,
    pub attempt_id: String,
    pub input_id: String,
    pub job_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub outcome: String,
    pub provider_invocation_id: Option<String>,
    pub assistant_message: Option<Value>,
    pub provider_state: Option<Value>,
    pub result: Option<Value>,
    pub error: Option<Value>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SettleSessionTurnReceipt {
    pub turn: SessionTurnRecord,
    pub attempt: SessionAttemptRecord,
    pub job: SchedulerJobRecord,
    pub assistant_message: Option<SessionMessageRecord>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RequestSessionTurnCancel {
    pub session_id: String,
    pub turn_id: String,
    pub input_id: String,
    pub job_id: String,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RequestSessionTurnCancelReceipt {
    pub status: String,
    pub turn: Option<SessionTurnRecord>,
    pub job: Option<SchedulerJobRecord>,
    pub cascade_job_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct InterruptSessionTurn {
    pub session_id: String,
    pub turn_id: String,
    pub attempt_id: String,
    pub reason: String,
    pub principal_id: Option<String>,
    pub idempotency_key: Option<String>,
    pub origin: Option<Value>,
    pub metadata: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InterruptSessionTurnReceipt {
    pub session_id: String,
    pub turn_id: String,
    pub attempt_id: String,
    pub durability: String,
    pub status: String,
    pub accepted_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SteerSessionTurn {
    pub session_id: String,
    pub principal_id: String,
    pub expected_turn_id: String,
    pub expected_attempt_id: String,
    pub idempotency_key: String,
    pub content: Value,
    pub origin: Option<Value>,
    pub metadata: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SteerSessionTurnReceipt {
    pub session_id: String,
    pub turn_id: String,
    pub attempt_id: String,
    pub durability: String,
    pub status: String,
    pub accepted_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionTurnControlRecord {
    pub id: String,
    pub session_id: String,
    pub turn_id: String,
    pub attempt_id: String,
    pub input_id: Option<String>,
    pub principal_id: Option<String>,
    pub idempotency_key: String,
    pub kind: String,
    pub status: String,
    pub content: Option<Value>,
    pub reason: Option<String>,
    pub origin: Option<Value>,
    pub metadata: Option<Value>,
    pub created_at: i64,
    pub updated_at: i64,
    pub applied_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ApplySessionTurnControl {
    pub session_id: String,
    pub turn_id: String,
    pub attempt_id: String,
    pub control_id: String,
    pub job_id: String,
    pub worker_id: String,
    pub lease_token: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ApplySessionTurnControlReceipt {
    pub control: SessionTurnControlRecord,
    pub effect: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListSessionTurnControls {
    pub session_id: String,
    pub turn_id: Option<String>,
    pub attempt_id: Option<String>,
    pub kind: Option<String>,
    pub status: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AdmissionReceipt {
    pub input_id: String,
    pub session_id: String,
    pub durability: String,
    pub status: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionHistoryRevisionRequest {
    pub source_message_id: String,
    pub expected_latest_turn_id: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SubmitSessionTurn {
    pub id: Option<String>,
    pub turn_id: Option<String>,
    pub session_id: String,
    pub principal_id: String,
    pub queue: Option<String>,
    pub idempotency_key: String,
    pub input_type: Option<String>,
    pub content: Value,
    pub origin: Option<Value>,
    pub intent: Option<String>,
    pub run_control_policy: Option<String>,
    pub expected_turn_id: Option<String>,
    pub job_id: Option<String>,
    pub job_idempotency_key: Option<String>,
    pub execution_binding: Value,
    pub max_steps: Option<i64>,
    pub regenerates_turn_id: Option<String>,
    pub history_revision: Option<SessionHistoryRevisionRequest>,
    pub scheduled_at: Option<i64>,
    pub not_before: Option<i64>,
    pub priority: Option<i64>,
    pub budget_grant_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SubmitSessionTurnReceipt {
    pub admission: AdmissionReceipt,
    pub turn: SessionTurnRecord,
    pub job: SchedulerJobRecord,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionTurnRecord {
    pub id: String,
    pub session_id: String,
    pub primary_input_id: String,
    pub job_id: String,
    pub state: String,
    pub execution_binding: Value,
    pub execution_binding_digest: String,
    pub max_steps: i64,
    pub current_attempt_id: Option<String>,
    pub regenerates_turn_id: Option<String>,
    pub cancel_requested_at: Option<i64>,
    pub cancel_reason: Option<String>,
    pub result: Option<Value>,
    pub error: Option<Value>,
    pub created_at: i64,
    pub updated_at: i64,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionAttemptRecord {
    pub id: String,
    pub session_id: String,
    pub turn_id: String,
    pub input_id: String,
    pub job_id: String,
    pub attempt_number: i64,
    pub worker_id: String,
    pub lease_token: String,
    pub state: String,
    pub error: Option<Value>,
    pub started_at: i64,
    pub updated_at: i64,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StartSessionTurnAttempt {
    pub session_id: String,
    pub turn_id: String,
    pub input_id: String,
    pub job_id: String,
    pub worker_id: String,
    pub lease_token: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StartSessionTurnAttemptReceipt {
    pub turn: SessionTurnRecord,
    pub attempt: SessionAttemptRecord,
    pub input_message: SessionMessageRecord,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListSessionTurns {
    pub session_id: String,
    pub state: Option<String>,
    pub before: Option<SessionTurnPageCursor>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionTurnPageCursor {
    pub created_at: i64,
    pub turn_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListSessionAttempts {
    pub turn_id: String,
}
