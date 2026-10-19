use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SchedulerJobKind {
    #[serde(rename = "session.turn")]
    SessionTurn,
    #[serde(rename = "workspace.task")]
    WorkspaceTask,
    #[serde(rename = "team.delivery")]
    TeamDelivery,
    #[serde(rename = "team.delivery.outcome")]
    TeamDeliveryOutcome,
    #[serde(rename = "plugin.action")]
    PluginAction,
    #[serde(rename = "channel.delivery")]
    ChannelDelivery,
    #[serde(rename = "gateway.delivery")]
    GatewayDelivery,
    #[serde(rename = "memory.compaction")]
    MemoryCompaction,
    #[serde(rename = "resource.cleanup")]
    ResourceCleanup,
    #[serde(rename = "budget.grant_expire")]
    BudgetGrantExpire,
    #[serde(rename = "provider.retry")]
    ProviderRetry,
    #[serde(rename = "config.sync")]
    ConfigSync,
    #[serde(rename = "media.generate")]
    MediaGenerate,
}

impl SchedulerJobKind {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::SessionTurn => "session.turn",
            Self::WorkspaceTask => "workspace.task",
            Self::TeamDelivery => "team.delivery",
            Self::TeamDeliveryOutcome => "team.delivery.outcome",
            Self::PluginAction => "plugin.action",
            Self::ChannelDelivery => "channel.delivery",
            Self::GatewayDelivery => "gateway.delivery",
            Self::MemoryCompaction => "memory.compaction",
            Self::ResourceCleanup => "resource.cleanup",
            Self::BudgetGrantExpire => "budget.grant_expire",
            Self::ProviderRetry => "provider.retry",
            Self::ConfigSync => "config.sync",
            Self::MediaGenerate => "media.generate",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RetryStrategy {
    None,
    Fixed,
    Exponential,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RetryPolicy {
    pub strategy: RetryStrategy,
    pub initial_delay_ms: Option<i64>,
    pub max_delay_ms: Option<i64>,
}

impl Default for RetryPolicy {
    fn default() -> Self {
        Self {
            strategy: RetryStrategy::None,
            initial_delay_ms: None,
            max_delay_ms: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EnqueueJob {
    pub id: Option<String>,
    pub kind: SchedulerJobKind,
    pub queue: Option<String>,
    pub principal_id: String,
    pub payload: Value,
    pub scheduled_at: Option<i64>,
    pub not_before: Option<i64>,
    pub priority: Option<i64>,
    pub concurrency_key: Option<String>,
    pub max_attempts: Option<i64>,
    pub retry_policy: Option<RetryPolicy>,
    pub idempotency_key: Option<String>,
    pub budget_grant_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ClaimJob {
    pub worker_id: String,
    pub lease_ms: i64,
    pub kinds: Option<Vec<SchedulerJobKind>>,
    pub queues: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HeartbeatJob {
    pub job_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub lease_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CompleteJob {
    pub job_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub result: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FailJob {
    pub job_id: String,
    pub worker_id: String,
    pub lease_token: String,
    pub error: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CancelJob {
    pub job_id: String,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GetJob {
    pub job_id: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ListJobs {
    pub state: Option<String>,
    pub kind: Option<String>,
    pub limit: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SchedulerJobRecord {
    pub id: String,
    pub kind: String,
    pub queue: String,
    pub state: String,
    pub principal_id: String,
    pub payload: Value,
    pub scheduled_at: i64,
    pub not_before: Option<i64>,
    pub priority: i64,
    pub concurrency_key: Option<String>,
    pub attempt: i64,
    pub max_attempts: i64,
    pub retry_policy: RetryPolicy,
    pub idempotency_key: Option<String>,
    pub budget_grant_id: Option<String>,
    pub lease_owner: Option<String>,
    pub lease_token: Option<String>,
    pub lease_expires_at: Option<i64>,
    pub result: Option<Value>,
    pub last_error: Option<Value>,
    pub created_at: i64,
    pub updated_at: i64,
    pub finished_at: Option<i64>,
}
