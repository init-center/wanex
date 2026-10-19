use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ConnectorRegistrationRecord {
    pub id: String,
    pub connector_id: String,
    pub plugin_id: String,
    pub plugin_version: String,
    pub state: String,
    pub metadata: Option<Value>,
    pub created_at: i64,
    pub updated_at: i64,
    pub disabled_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ConnectorCredentialRecord {
    pub id: String,
    pub connector_id: String,
    pub kind: String,
    pub secret_ref: String,
    pub state: String,
    pub metadata: Option<Value>,
    pub created_at: i64,
    pub updated_at: i64,
    pub revoked_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PutConnectorCredential {
    pub id: Option<String>,
    pub connector_id: String,
    pub kind: String,
    pub secret_ref: String,
    pub metadata: Option<Value>,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListConnectorCredentials {
    pub connector_id: Option<String>,
    pub state: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RevokeConnectorCredential {
    pub credential_id: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ConnectorSessionRecord {
    pub id: String,
    pub connector_id: String,
    pub credential_id: String,
    pub state: String,
    pub owner_id: String,
    pub lease_token: String,
    pub lease_expires_at: i64,
    pub metadata: Option<Value>,
    pub last_error: Option<Value>,
    pub created_at: i64,
    pub updated_at: i64,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StartConnectorSession {
    pub id: Option<String>,
    pub connector_id: String,
    pub credential_id: String,
    pub owner_id: String,
    pub lease_ms: i64,
    pub state: Option<String>,
    pub metadata: Option<Value>,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HeartbeatConnectorSession {
    pub session_id: String,
    pub owner_id: String,
    pub lease_token: String,
    pub lease_ms: i64,
    pub state: Option<String>,
    pub metadata: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FinishConnectorSession {
    pub session_id: String,
    pub owner_id: String,
    pub lease_token: String,
    pub state: String,
    pub metadata: Option<Value>,
    pub error: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListConnectorSessions {
    pub connector_id: Option<String>,
    pub state: Option<String>,
    pub owner_id: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PutConnectorRegistration {
    pub id: Option<String>,
    pub connector_id: String,
    pub plugin_id: String,
    pub version: Option<String>,
    pub metadata: Option<Value>,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListConnectorRegistrations {
    pub connector_id: Option<String>,
    pub plugin_id: Option<String>,
    pub state: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateConnectorRegistrationState {
    pub connector_id: String,
    pub state: String,
}
