use super::sessions::{SubmitSessionTurn, SubmitSessionTurnReceipt};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlanProposalReferenceRecord {
    pub kind: String,
    pub reference_id: String,
    pub role: Option<String>,
    pub metadata: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlanProposalContentRecord {
    pub title: String,
    pub summary: String,
    pub steps: Value,
    pub references: Vec<PlanProposalReferenceRecord>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlanProposalSourceRecord {
    pub session_id: String,
    pub head_sequence: i64,
    pub head_message_id: Option<String>,
    pub head_turn_id: Option<String>,
    pub analysis_input_digest: String,
    pub planning_request: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlanProposalGenerationRecord {
    pub endpoint_id: String,
    pub endpoint_digest: String,
    pub protocol_id: String,
    pub provider_id: String,
    pub model_id: String,
    pub generated_at: i64,
    pub output_digest: String,
    pub output: Value,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlanProposalExecutionBindingRecord {
    pub input_id: String,
    pub turn_id: String,
    pub job_id: String,
    pub execution_binding_digest: String,
    pub digest: String,
    pub bound_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlanProposalRecord {
    pub id: String,
    pub principal_id: String,
    pub revision: i64,
    pub source: PlanProposalSourceRecord,
    pub generation: PlanProposalGenerationRecord,
    pub title: String,
    pub summary: String,
    pub steps: Value,
    pub references: Vec<PlanProposalReferenceRecord>,
    pub state: String,
    pub execution: Option<PlanProposalExecutionBindingRecord>,
    pub created_at: i64,
    pub updated_at: i64,
    pub decided_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlanProposalOperationRecord {
    pub id: String,
    pub proposal_id: String,
    pub operation: String,
    pub actor_kind: String,
    pub actor_id: String,
    pub from_state: String,
    pub to_state: String,
    pub from_revision: i64,
    pub to_revision: i64,
    pub content: Option<PlanProposalContentRecord>,
    pub reason: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CreatePlanProposal {
    pub id: Option<String>,
    pub principal_id: String,
    pub source: PlanProposalSourceRecord,
    pub generation: PlanProposalGenerationRecord,
    pub content: PlanProposalContentRecord,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListPlanProposals {
    pub principal_id: Option<String>,
    pub source_session_id: Option<String>,
    pub state: Option<String>,
    pub reference_kind: Option<String>,
    pub reference_id: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RecordPlanProposalOperation {
    pub id: Option<String>,
    pub proposal_id: String,
    pub operation: String,
    pub expected_revision: i64,
    pub actor_kind: String,
    pub actor_id: String,
    pub content: Option<PlanProposalContentRecord>,
    pub reason: Option<String>,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExecuteApprovedPlan {
    pub proposal_id: String,
    pub expected_revision: i64,
    pub idempotency_key: String,
    pub turn: SubmitSessionTurn,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExecuteApprovedPlanReceipt {
    pub proposal: PlanProposalRecord,
    pub submission: SubmitSessionTurnReceipt,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListPlanProposalOperations {
    pub proposal_id: String,
}
