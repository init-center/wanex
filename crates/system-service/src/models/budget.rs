use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BudgetScopeKind {
    Session,
    Turn,
    Objective,
    TeamRound,
    Plugin,
    Principal,
    ProviderModel,
}

impl BudgetScopeKind {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Session => "session",
            Self::Turn => "turn",
            Self::Objective => "objective",
            Self::TeamRound => "team_round",
            Self::Plugin => "plugin",
            Self::Principal => "principal",
            Self::ProviderModel => "provider_model",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BudgetWindowKind {
    Run,
    Session,
    Day,
    Month,
}

impl BudgetWindowKind {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Run => "run",
            Self::Session => "session",
            Self::Day => "day",
            Self::Month => "month",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct BudgetAmount {
    pub tokens: Option<i64>,
    pub cost_micros: Option<i64>,
    pub wall_time_ms: Option<i64>,
    pub tool_calls: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BudgetScopeRef {
    pub kind: BudgetScopeKind,
    pub owner_id: String,
    pub window_kind: Option<BudgetWindowKind>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReserveBudget {
    pub scope: BudgetScopeRef,
    pub limit: BudgetAmount,
    pub requested: BudgetAmount,
    pub principal_id: String,
    pub reason: String,
    pub idempotency_key: String,
    pub expires_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CommitBudget {
    pub grant_id: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RecordBudgetUsage {
    pub grant_id: String,
    pub usage: BudgetAmount,
    pub source: String,
    pub source_id: String,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BudgetUsageEntryRecord {
    pub id: String,
    pub grant_id: String,
    pub usage: BudgetAmount,
    pub source: String,
    pub source_id: String,
    pub idempotency_key: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RecordBudgetUsageReceipt {
    pub entry: BudgetUsageEntryRecord,
    pub created: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BudgetScopeRecord {
    pub id: String,
    pub kind: String,
    pub owner_id: String,
    pub limit: BudgetAmount,
    pub usage: BudgetAmount,
    pub window_kind: String,
    pub state: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BudgetGrantRecord {
    pub id: String,
    pub scope_id: String,
    pub principal_id: String,
    pub reason: String,
    pub requested: BudgetAmount,
    pub committed: Option<BudgetAmount>,
    pub state: String,
    pub idempotency_key: String,
    pub expires_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}
