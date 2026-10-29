use super::{
    scheduler::SchedulerJobRecord,
    sessions::{SessionMessageRecord, SessionTurnRecord, SubmitSessionTurnReceipt},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TeamConversationRecord {
    pub id: String,
    pub principal_id: String,
    pub title: Option<String>,
    pub mode: String,
    pub state: String,
    pub lead_participant_id: Option<String>,
    pub metadata: Option<Value>,
    pub created_at: i64,
    pub updated_at: i64,
    pub closed_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TeamParticipantRecord {
    pub id: String,
    pub conversation_id: String,
    pub principal_id: String,
    pub kind: String,
    pub display_name: Option<String>,
    pub role: Option<String>,
    pub agent_session_id: Option<String>,
    pub state: String,
    pub metadata: Option<Value>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TeamTarget {
    pub kind: String,
    pub participant_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TeamMessageRecord {
    pub id: String,
    pub conversation_id: String,
    pub author_participant_id: String,
    pub parent_message_id: Option<String>,
    pub discussion_round_id: Option<String>,
    pub kind: String,
    pub state: String,
    pub targets: Vec<TeamTarget>,
    pub content: Value,
    pub metadata: Option<Value>,
    pub idempotency_key: String,
    pub revision: i64,
    pub created_at: i64,
    pub updated_at: i64,
    pub visible_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TeamRoutingDecisionRecord {
    pub id: String,
    pub conversation_id: String,
    pub message_id: String,
    pub mode: String,
    pub outcome: String,
    pub lead_participant_id: Option<String>,
    pub actor_principal_id: String,
    pub reason: String,
    pub metadata: Option<Value>,
    pub idempotency_key: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TeamDiscussionRoundResult {
    pub expected: i64,
    pub responded: i64,
    pub passed: i64,
    pub failed: i64,
    pub cancelled: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TeamDiscussionRoundRecord {
    pub id: String,
    pub conversation_id: String,
    pub source_message_id: String,
    pub routing_decision_id: String,
    pub mode: String,
    pub state: String,
    pub expected_delivery_count: i64,
    pub outcome: Option<String>,
    pub result: Option<TeamDiscussionRoundResult>,
    pub idempotency_key: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub closed_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TeamDeliveryRecord {
    pub id: String,
    pub conversation_id: String,
    pub message_id: String,
    pub routing_decision_id: String,
    pub discussion_round_id: String,
    pub target_participant_id: String,
    pub role: String,
    pub trigger: String,
    pub state: String,
    pub target_session_id: String,
    pub dispatch_job_id: String,
    pub child_input_id: Option<String>,
    pub child_turn_id: Option<String>,
    pub child_turn_job_id: Option<String>,
    pub outcome_job_id: Option<String>,
    pub reply_message_id: Option<String>,
    pub participation_tool_execution_id: Option<String>,
    pub budget_grant_id: Option<String>,
    pub last_error: Option<Value>,
    pub idempotency_key: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub materialized_at: Option<i64>,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TeamDelegationOperationRecord {
    pub id: String,
    pub conversation_id: String,
    pub source_delivery_id: String,
    pub source_routing_decision_id: String,
    pub source_discussion_round_id: String,
    pub lead_participant_id: String,
    pub parent_session_id: String,
    pub parent_input_id: String,
    pub parent_turn_id: String,
    pub parent_session_attempt_id: String,
    pub parent_session_job_id: String,
    pub parent_tool_execution_id: String,
    pub parent_tool_invocation_attempt_id: String,
    pub parent_tool_call_id: String,
    pub delegation_graph_id: String,
    pub state: String,
    pub idempotency_key: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TeamDelegationTaskRecord {
    pub id: String,
    pub operation_id: String,
    pub graph_node_id: String,
    pub target_participant_id: String,
    pub target_session_id: String,
    pub prompt: String,
    pub child_input_id: String,
    pub child_turn_id: String,
    pub child_job_id: String,
    pub input_idempotency_key: String,
    pub job_idempotency_key: String,
    pub execution_binding: Value,
    pub execution_binding_digest: String,
    pub max_steps: Option<i64>,
    pub priority: Option<i64>,
    pub materialized_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RouteTeamMessageReceipt {
    pub message: TeamMessageRecord,
    pub decision: TeamRoutingDecisionRecord,
    pub round: Option<TeamDiscussionRoundRecord>,
    pub deliveries: Vec<TeamDeliveryRecord>,
    pub dispatch_jobs: Vec<SchedulerJobRecord>,
    pub created: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TeamDeliveryMaterializationContext {
    pub conversation: TeamConversationRecord,
    pub participant: TeamParticipantRecord,
    pub message: TeamMessageRecord,
    pub delivery: TeamDeliveryRecord,
    pub dispatch_job: SchedulerJobRecord,
    pub child_plan: TeamDeliveryChildTurnPlan,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TeamDeliveryChildTurnPlan {
    pub session_id: String,
    pub input_id: String,
    pub turn_id: String,
    pub job_id: String,
    pub principal_id: String,
    pub input_type: String,
    pub content: Value,
    pub origin: Value,
    pub intent: String,
    pub input_idempotency_key: String,
    pub job_idempotency_key: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MaterializeTeamDelivery {
    pub delivery_id: String,
    pub dispatch_job_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub execution_binding: Value,
    pub max_steps: Option<i64>,
    pub child_priority: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MaterializeTeamDeliveryReceipt {
    pub delivery: TeamDeliveryRecord,
    pub dispatch_job: SchedulerJobRecord,
    pub submission: SubmitSessionTurnReceipt,
    pub created: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FailTeamDeliveryMaterialization {
    pub delivery_id: String,
    pub dispatch_job_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub error: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FailTeamDeliveryMaterializationReceipt {
    pub delivery: TeamDeliveryRecord,
    pub dispatch_job: SchedulerJobRecord,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectTeamDeliveryOutcome {
    pub delivery_id: String,
    pub outcome_job_id: String,
    pub worker_id: String,
    pub lease_token: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProjectTeamDeliveryOutcomeReceipt {
    pub delivery: TeamDeliveryRecord,
    pub outcome_job: SchedulerJobRecord,
    pub child_turn: SessionTurnRecord,
    pub child_assistant_message: Option<SessionMessageRecord>,
    pub reply_message: Option<TeamMessageRecord>,
    pub created: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PutTeamConversation {
    pub id: Option<String>,
    pub principal_id: String,
    pub title: Option<String>,
    pub mode: Option<String>,
    pub metadata: Option<Value>,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListTeamConversations {
    pub principal_id: Option<String>,
    pub state: Option<String>,
    pub mode: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetTeamConversationLead {
    pub conversation_id: String,
    pub expected_lead_participant_id: Option<String>,
    pub lead_participant_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PutTeamParticipant {
    pub id: Option<String>,
    pub conversation_id: String,
    pub principal_id: String,
    pub kind: String,
    pub display_name: Option<String>,
    pub role: Option<String>,
    pub agent_session_id: Option<String>,
    pub metadata: Option<Value>,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListTeamParticipants {
    pub conversation_id: String,
    pub state: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AdmitTeamMessage {
    pub id: Option<String>,
    pub conversation_id: String,
    pub author_participant_id: String,
    pub parent_message_id: Option<String>,
    pub kind: Option<String>,
    pub targets: Vec<TeamTarget>,
    pub content: Value,
    pub metadata: Option<Value>,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListTeamMessages {
    pub conversation_id: String,
    pub state: Option<String>,
    pub after_created_at: Option<i64>,
    pub after_message_id: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RouteTeamDelivery {
    pub id: Option<String>,
    pub target_participant_id: String,
    pub role: String,
    pub trigger: String,
    pub budget_grant_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RouteTeamMessage {
    pub id: Option<String>,
    pub message_id: String,
    pub expected_revision: i64,
    pub expected_lead_participant_id: Option<String>,
    pub mode: String,
    pub outcome: String,
    pub actor_principal_id: String,
    pub reason: String,
    pub metadata: Option<Value>,
    pub idempotency_key: String,
    pub deliveries: Vec<RouteTeamDelivery>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListTeamRoutingDecisions {
    pub conversation_id: Option<String>,
    pub message_id: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListTeamDiscussionRounds {
    pub conversation_id: String,
    pub state: Option<String>,
    pub after_created_at: Option<i64>,
    pub after_round_id: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TeamConversationPageCursor {
    pub created_at: i64,
    pub message_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReadTeamConversationPage {
    pub conversation_id: String,
    pub before_created_at: Option<i64>,
    pub before_message_id: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TeamConversationPage {
    pub conversation: TeamConversationRecord,
    pub participants: Vec<TeamParticipantRecord>,
    pub messages: Vec<TeamMessageRecord>,
    pub routing_decisions: Vec<TeamRoutingDecisionRecord>,
    pub rounds: Vec<TeamDiscussionRoundRecord>,
    pub deliveries: Vec<TeamDeliveryRecord>,
    pub observed_at: i64,
    pub next_cursor: Option<TeamConversationPageCursor>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListTeamDeliveries {
    pub conversation_id: Option<String>,
    pub message_id: Option<String>,
    pub routing_decision_id: Option<String>,
    pub state: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateTeamConversationState {
    pub conversation_id: String,
    pub state: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateTeamParticipantState {
    pub participant_id: String,
    pub state: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProvisionTeamConversation {
    pub conversation: PutTeamConversation,
    pub participants: Vec<PutTeamParticipant>,
    pub lead_participant_id: Option<String>,
    pub admission_conditions: Vec<TeamAdmissionCondition>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TeamAdmissionCondition {
    pub key: String,
    pub expected_revision: i64,
}
