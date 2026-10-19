use super::scheduler::{RetryPolicy, SchedulerJobKind, SchedulerJobRecord};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DelegationGraphRecord {
    pub id: String,
    pub principal_id: String,
    pub title: Option<String>,
    pub state: String,
    pub metadata: Option<Value>,
    pub created_at: i64,
    pub updated_at: i64,
    pub closed_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DelegationGraphNodeRecord {
    pub id: String,
    pub graph_id: String,
    pub kind: String,
    pub principal_id: String,
    pub state: String,
    pub payload: Value,
    pub scheduler_job_id: Option<String>,
    pub metadata: Option<Value>,
    pub created_at: i64,
    pub updated_at: i64,
    pub started_at: Option<i64>,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DelegationGraphDependencyRecord {
    pub id: String,
    pub graph_id: String,
    pub from_node_id: String,
    pub to_node_id: String,
    pub kind: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PutDelegationGraph {
    pub id: Option<String>,
    pub principal_id: String,
    pub title: Option<String>,
    pub metadata: Option<Value>,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListDelegationGraphs {
    pub principal_id: Option<String>,
    pub state: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PutDelegationGraphNode {
    pub id: Option<String>,
    pub graph_id: String,
    pub kind: String,
    pub principal_id: String,
    pub payload: Value,
    pub metadata: Option<Value>,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GetDelegationGraphNode {
    pub node_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListDelegationGraphNodes {
    pub graph_id: String,
    pub state: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PutDelegationGraphDependency {
    pub id: Option<String>,
    pub graph_id: String,
    pub from_node_id: String,
    pub to_node_id: String,
    pub kind: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListDelegationGraphDependencies {
    pub graph_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateDelegationGraphState {
    pub graph_id: String,
    pub state: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct UpdateDelegationGraphNodeState {
    pub node_id: String,
    pub state: String,
    pub scheduler_job_id: Option<String>,
    pub metadata: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AttachDelegationGraphNodeJob {
    pub node_id: String,
    pub scheduler_job_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListReadyDelegationGraphNodes {
    pub graph_id: String,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MaterializeReadyDelegationGraphNode {
    pub graph_id: String,
    pub node_id: Option<String>,
    pub worker_id: String,
    pub job_id: Option<String>,
    pub job_kind: SchedulerJobKind,
    pub job_payload: Option<Value>,
    pub scheduled_at: Option<i64>,
    pub not_before: Option<i64>,
    pub priority: Option<i64>,
    pub max_attempts: Option<i64>,
    pub retry_policy: Option<RetryPolicy>,
    pub job_idempotency_key: Option<String>,
    pub budget_grant_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MaterializedDelegationGraphNode {
    pub node: DelegationGraphNodeRecord,
    pub job: SchedulerJobRecord,
}
