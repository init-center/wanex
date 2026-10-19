use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct EventScope {
    pub session_id: Option<String>,
    pub turn_id: Option<String>,
    pub attempt_id: Option<String>,
    pub input_id: Option<String>,
    pub message_id: Option<String>,
    pub resource_id: Option<String>,
    pub plan_proposal_id: Option<String>,
    pub objective_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RuntimeEvent {
    pub id: String,
    pub event_type: String,
    pub scope: EventScope,
    pub payload: Value,
    pub occurred_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QueryEvents {
    pub source_message_ids: Option<Vec<String>>,
    pub event_type: Option<String>,
    pub session_id: Option<String>,
    pub plan_proposal_id: Option<String>,
    pub objective_id: Option<String>,
    pub after_occurred_at: Option<i64>,
    pub after_event_id: Option<String>,
    pub limit: Option<u32>,
}
