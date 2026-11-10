use super::{
    delegation::{
        DelegationGraphDependencyRecord, DelegationGraphNodeRecord, DelegationGraphRecord,
    },
    media_generation::MediaGenerationOperationRecord,
    scheduler::SchedulerJobRecord,
    sessions::{SessionAttemptRecord, SessionTurnRecord},
    team::{TeamDelegationOperationRecord, TeamDelegationTaskRecord},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DeferredToolOperation {
    UserInput {},
    MediaGeneration {
        binding: Value,
        priority: Option<i64>,
    },
    TeamDelegation {
        operation_id: String,
        conversation_id: String,
        source_delivery_id: String,
        lead_participant_id: String,
        graph_id: String,
        tasks: Vec<DeferredTeamDelegationTask>,
    },
    AgentTasks {
        graph_id: String,
        tasks: Vec<DeferredAgentTask>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DeferredAgentTask {
    pub id: String,
    pub access: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workspace: Option<DeferredAgentWorkspace>,
    pub name: String,
    pub prompt: String,
    pub session_id: String,
    pub input_id: String,
    pub turn_id: String,
    pub job_id: String,
    pub execution_binding: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DeferredAgentWorkspace {
    pub task_id: String,
    pub workspace_id: String,
    pub root_identity: crate::WorkspaceTaskRootIdentity,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DeferredTeamDelegationTask {
    pub id: String,
    pub graph_node_id: String,
    pub target_participant_id: String,
    pub target_session_id: String,
    pub prompt: String,
    pub depends_on_task_ids: Vec<String>,
    pub child_input_id: String,
    pub child_turn_id: String,
    pub child_job_id: String,
    pub input_idempotency_key: String,
    pub job_idempotency_key: String,
    pub execution_binding: Value,
    pub max_steps: Option<i64>,
    pub priority: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DeferToolExecution {
    pub session_id: String,
    pub turn_id: String,
    pub session_attempt_id: String,
    pub input_id: String,
    pub source_message_id: String,
    pub session_job_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub tool_execution_id: String,
    pub tool_invocation_attempt_id: String,
    pub tool_call_id: String,
    pub operation: DeferredToolOperation,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DeferredToolOperationReceipt {
    UserInput {},
    AgentTasks {
        graph: Box<DelegationGraphRecord>,
        nodes: Vec<DelegationGraphNodeRecord>,
        jobs: Vec<SchedulerJobRecord>,
    },
    MediaGeneration {
        record: Box<MediaGenerationOperationRecord>,
        job: Box<SchedulerJobRecord>,
    },
    TeamDelegation {
        record: Box<TeamDelegationOperationRecord>,
        tasks: Vec<TeamDelegationTaskRecord>,
        graph: Box<DelegationGraphRecord>,
        nodes: Vec<DelegationGraphNodeRecord>,
        dependencies: Vec<DelegationGraphDependencyRecord>,
        jobs: Vec<SchedulerJobRecord>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ResolveToolUserInput {
    pub session_id: String,
    pub turn_id: String,
    pub input_id: String,
    pub job_id: String,
    pub execution_id: String,
    pub source_message_id: String,
    pub tool_call_id: String,
    pub expected_created_at: i64,
    pub response: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DeferToolExecutionReceipt {
    pub turn: SessionTurnRecord,
    pub session_attempt: SessionAttemptRecord,
    pub session_job: SchedulerJobRecord,
    pub tool_execution: ToolExecutionRecord,
    pub tool_invocation_attempt: ToolExecutionAttemptRecord,
    pub operation: DeferredToolOperationReceipt,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolActivityPresentationDetail {
    pub label: String,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolActivityPresentation {
    pub summary: String,
    pub action: Option<String>,
    pub targets: Option<Vec<String>>,
    pub details: Option<Vec<ToolActivityPresentationDetail>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolActivityEvidence {
    pub call: ToolActivityPresentation,
    pub result: Option<ToolActivityPresentation>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolActivityRecord {
    pub session_id: String,
    pub turn_id: String,
    pub source_message_id: String,
    pub tool_call_id: String,
    pub tool_name: String,
    pub state: String,
    pub activity: Option<ToolActivityEvidence>,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolExecutionRecord {
    pub id: String,
    pub session_id: String,
    pub turn_id: String,
    pub input_id: String,
    pub source_message_id: String,
    pub principal_id: String,
    pub tool_call_id: String,
    pub tool_name: String,
    pub input: Value,
    pub descriptor: Value,
    pub permission: Value,
    pub activity: Option<ToolActivityEvidence>,
    pub state: String,
    pub current_invocation_attempt_id: Option<String>,
    pub attempt_count: i64,
    pub idempotency_key: String,
    pub approval_revision: i64,
    pub recovery_revision: i64,
    pub recovery: Option<Value>,
    pub content: Option<Vec<ToolResultContentPart>>,
    pub content_digest: Option<String>,
    pub is_error: Option<bool>,
    pub error: Option<Value>,
    pub created_at: i64,
    pub finished_at: Option<i64>,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ToolResultContentPart {
    Text {
        text: String,
    },
    Json {
        value: Value,
    },
    Resource {
        resource_id: String,
        sha256: String,
        size_bytes: i64,
        kind: String,
        media_type: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolExecutionAttemptRecord {
    pub id: String,
    pub execution_id: String,
    pub session_attempt_id: String,
    pub job_id: String,
    pub worker_id: String,
    pub attempt_number: i64,
    pub state: String,
    pub error: Option<Value>,
    pub started_at: i64,
    pub updated_at: i64,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BeginToolExecution {
    pub session_id: String,
    pub turn_id: String,
    pub attempt_id: String,
    pub input_id: String,
    pub source_message_id: String,
    pub job_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub principal_id: String,
    pub tool_call_id: String,
    pub tool_name: String,
    pub input: Value,
    pub descriptor: Value,
    pub permission: Value,
    pub call_presentation: Option<ToolActivityPresentation>,
    pub state: String,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BeginToolExecutionReceipt {
    pub execution: ToolExecutionRecord,
    pub invocation_attempt: Option<ToolExecutionAttemptRecord>,
    pub approval_suspension: Option<ToolExecutionApprovalSuspensionReceipt>,
    pub created: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolExecutionApprovalSuspensionReceipt {
    pub execution: ToolExecutionRecord,
    pub turn: SessionTurnRecord,
    pub attempt: SessionAttemptRecord,
    pub job: SchedulerJobRecord,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FinishToolExecution {
    pub session_id: String,
    pub turn_id: String,
    pub session_attempt_id: String,
    pub input_id: String,
    pub job_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub execution_id: String,
    pub invocation_attempt_id: String,
    pub state: String,
    pub content: Option<Vec<ToolResultContentPart>>,
    pub content_digest: Option<String>,
    pub is_error: Option<bool>,
    pub result_presentation: Option<ToolActivityPresentation>,
    pub error: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RequireToolExecutionRecovery {
    pub session_id: String,
    pub turn_id: String,
    pub session_attempt_id: String,
    pub input_id: String,
    pub job_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub execution_id: String,
    pub invocation_attempt_id: String,
    pub evidence: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RequireToolExecutionRecoveryReceipt {
    pub execution: ToolExecutionRecord,
    pub turn: SessionTurnRecord,
    pub attempt: SessionAttemptRecord,
    pub job: SchedulerJobRecord,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ResolveToolExecutionRecovery {
    pub execution_id: String,
    pub expected_recovery_revision: i64,
    pub decision: String,
    pub principal_id: String,
    pub reason: String,
    pub idempotency_key: String,
    pub content: Option<Vec<ToolResultContentPart>>,
    pub content_digest: Option<String>,
    pub error: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolExecutionRecoveryDecisionRecord {
    pub id: String,
    pub execution_id: String,
    pub recovery_revision: i64,
    pub decision: String,
    pub principal_id: String,
    pub reason: String,
    pub idempotency_key: String,
    pub content: Option<Vec<ToolResultContentPart>>,
    pub content_digest: Option<String>,
    pub error: Option<Value>,
    pub action: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ResolveToolExecutionRecoveryReceipt {
    pub execution: ToolExecutionRecord,
    pub recovery_decision: ToolExecutionRecoveryDecisionRecord,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolveToolExecutionApproval {
    pub execution_id: String,
    pub expected_approval_revision: i64,
    pub decision: String,
    pub principal_id: String,
    pub reason: String,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ToolExecutionApprovalDecisionRecord {
    pub id: String,
    pub execution_id: String,
    pub approval_revision: i64,
    pub decision: String,
    pub principal_id: String,
    pub reason: String,
    pub idempotency_key: String,
    pub action: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ResolveToolExecutionApprovalReceipt {
    pub execution: ToolExecutionRecord,
    pub approval_decision: ToolExecutionApprovalDecisionRecord,
    pub turn: SessionTurnRecord,
    pub job: SchedulerJobRecord,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListToolExecutionAttempts {
    pub execution_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GetToolExecutionByCall {
    pub turn_id: String,
    pub source_message_id: String,
    pub tool_call_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListToolExecutions {
    pub session_id: Option<String>,
    pub turn_id: Option<String>,
    pub state: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListToolActivities {
    pub session_id: String,
    pub source_message_ids: Vec<String>,
}
