use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileRecord {
    pub resource_id: String,
    pub logical_path: String,
    pub absolute_path: PathBuf,
    pub size_bytes: u64,
    pub sha256: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ResourceSource {
    pub provider: Option<String>,
    pub provider_file_id: Option<String>,
    pub provider_operation_id: Option<String>,
    pub source_url: Option<String>,
    pub source_expires_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ResourceRecord {
    pub id: String,
    pub logical_path: String,
    pub kind: String,
    pub origin: String,
    pub state: String,
    pub media_type: Option<String>,
    pub label: Option<String>,
    pub size_bytes: i64,
    pub sha256: String,
    pub source: Option<ResourceSource>,
    pub metadata: Option<Value>,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub duration_ms: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResourceInputEvidence {
    #[serde(alias = "resourceId")]
    pub resource_id: String,
    pub sha256: String,
    #[serde(alias = "sizeBytes")]
    pub size_bytes: i64,
    pub kind: String,
    #[serde(alias = "mediaType")]
    pub media_type: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ResourceProvenanceCause {
    ImageNormalization {
        #[serde(alias = "normalizationKey")]
        normalization_key: String,
        policy: String,
    },
    ProviderOutput {
        #[serde(alias = "invocationId")]
        invocation_id: String,
        #[serde(alias = "partId")]
        part_id: String,
    },
    ToolExecution {
        #[serde(alias = "executionId")]
        execution_id: String,
        #[serde(alias = "sessionId")]
        session_id: String,
        #[serde(alias = "turnId")]
        turn_id: String,
        #[serde(alias = "sourceMessageId")]
        source_message_id: String,
        #[serde(alias = "toolCallId")]
        tool_call_id: String,
    },
    MediaGeneration {
        #[serde(alias = "operationId")]
        operation_id: String,
    },
    ImageQuestion {
        #[serde(alias = "descriptionKey")]
        description_key: String,
        #[serde(alias = "endpointDigest")]
        endpoint_digest: String,
        #[serde(alias = "promptVersion")]
        prompt_version: String,
        #[serde(alias = "questionDigest")]
        question_digest: String,
        #[serde(alias = "scopeKey")]
        scope_key: String,
    },
    /// A cached text description of one image, produced by an
    /// image-understanding endpoint for a model that cannot see images.
    ImageDescription {
        #[serde(alias = "descriptionKey")]
        description_key: String,
        #[serde(alias = "endpointDigest")]
        endpoint_digest: String,
        #[serde(alias = "promptVersion")]
        prompt_version: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResourceProvenanceRecord {
    pub id: String,
    pub resource: ResourceInputEvidence,
    pub cause: ResourceProvenanceCause,
    pub input_resources: Vec<ResourceInputEvidence>,
    pub digest: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecordResourceProvenance {
    pub resource: ResourceInputEvidence,
    pub cause: ResourceProvenanceCause,
    pub input_resources: Vec<ResourceInputEvidence>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListResourceProvenance {
    pub resource_id: Option<String>,
    pub cause_kind: Option<String>,
    pub cause_id: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImagePreparationMode {
    Normalize,
    Preserve,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PrepareImageResource {
    pub resource: ResourceInputEvidence,
    pub mode: ImagePreparationMode,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PreparedImageResource {
    pub resource: ResourceRecord,
    pub width: u32,
    pub height: u32,
    pub transformed: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IngestResource {
    pub id: Option<String>,
    pub logical_path: Option<String>,
    pub content: Vec<u8>,
    pub media_type: Option<String>,
    pub kind: Option<String>,
    pub origin: Option<String>,
    pub label: Option<String>,
    pub source: Option<ResourceSource>,
    pub metadata: Option<Value>,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub duration_ms: Option<i64>,
    pub expected_sha256: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResourceContentChunk {
    pub resource_id: String,
    pub sha256: String,
    pub total_size_bytes: u64,
    pub offset: u64,
    pub content: Vec<u8>,
    pub eof: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListResources {
    pub kind: Option<String>,
    pub origin: Option<String>,
    pub state: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResourceTicket {
    pub id: String,
    pub principal_id: String,
    pub resource_id: String,
    pub capability: ResourceCapability,
    pub expires_at: i64,
    pub revoked_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CleanupExpiredResourceTickets {
    pub now_ms: Option<i64>,
    pub limit: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResourceTicketCleanupReceipt {
    pub revoked_count: u32,
    pub revoked_ticket_ids: Vec<String>,
    pub now_ms: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ResourceCapability {
    Read,
    Write,
}

impl ResourceCapability {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Read => "read",
            Self::Write => "write",
        }
    }
}
