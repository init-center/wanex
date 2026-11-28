use super::STORAGE_RPC_VERSION;
use crate::generated::storage_rpc::{
    validate_storage_rpc_command, StorageRpcDomain, STORAGE_RPC_SCHEMA_SHA256,
};
use serde_json::{Map, Value};

pub(super) struct ParsedRequest {
    pub(super) request_id: String,
    pub(super) domain: StorageRpcDomain,
    pub(super) command: String,
    pub(super) body: Map<String, Value>,
}

pub(super) struct ProtocolFailure {
    pub(super) request_id: Option<String>,
    pub(super) code: &'static str,
    pub(super) message: String,
}

pub(super) fn protocol_descriptor_json() -> String {
    serde_json::json!({
        "selected_version": STORAGE_RPC_VERSION,
        "supported_versions": [STORAGE_RPC_VERSION],
        "service_version": env!("CARGO_PKG_VERSION"),
        "schema_sha256": STORAGE_RPC_SCHEMA_SHA256,
        "capabilities": [
            "storage.runtime",
            "storage.sessions",
            "storage.context",
            "storage.scheduler",
            "storage.tools",
            "storage.workspace",
            "storage.plan",
            "storage.objective",
            "storage.delegation",
            "storage.team",
            "storage.plugin",
            "storage.connector",
            "storage.channel",
            "storage.media_generation"
        ]
    })
    .to_string()
}

pub(super) fn parse_request_envelope(input: String) -> Result<ParsedRequest, ProtocolFailure> {
    let value: Value = serde_json::from_str(&input).map_err(|error| ProtocolFailure {
        request_id: None,
        code: "invalid_storage_rpc_envelope",
        message: error.to_string(),
    })?;
    let mut object = match value {
        Value::Object(map) => map,
        _ => {
            return Err(ProtocolFailure {
                request_id: None,
                code: "invalid_storage_rpc_envelope",
                message: "storage RPC envelope must be a JSON object".to_string(),
            });
        }
    };
    let request_id = object
        .get("request_id")
        .and_then(Value::as_str)
        .map(str::to_owned);
    let version = object.get("storage_rpc_version").and_then(Value::as_i64);
    if version != Some(STORAGE_RPC_VERSION) {
        return Err(ProtocolFailure {
            request_id,
            code: "unsupported_storage_rpc_version",
            message: format!(
                "unsupported storage RPC version: {}",
                version.map_or_else(|| "missing".to_string(), |item| item.to_string())
            ),
        });
    }
    for key in object.keys() {
        if !matches!(
            key.as_str(),
            "storage_rpc_version" | "request_id" | "request"
        ) {
            return Err(ProtocolFailure {
                request_id,
                code: "invalid_storage_rpc_envelope",
                message: format!("unknown field `{key}` in storage RPC envelope"),
            });
        }
    }
    let Some(request_id) = request_id.filter(|id| !id.is_empty()) else {
        return Err(ProtocolFailure {
            request_id: None,
            code: "invalid_storage_rpc_envelope",
            message: "storage RPC request_id must be a non-empty string".to_string(),
        });
    };
    let Some(request_value) = object.remove("request") else {
        return Err(ProtocolFailure {
            request_id: Some(request_id),
            code: "invalid_storage_rpc_envelope",
            message: "missing field `request`".to_string(),
        });
    };
    let Some(command) = request_value
        .get("command")
        .and_then(Value::as_str)
        .map(str::to_owned)
    else {
        return Err(ProtocolFailure {
            request_id: Some(request_id),
            code: "invalid_storage_rpc_envelope",
            message: "storage RPC request must contain a string command".to_string(),
        });
    };
    let domain = validate_storage_rpc_command(&command, &request_value)
        .map_err(|message| ProtocolFailure {
            request_id: Some(request_id.clone()),
            code: "invalid_storage_rpc_envelope",
            message,
        })?
        .ok_or_else(|| ProtocolFailure {
            request_id: Some(request_id.clone()),
            code: "unknown_storage_rpc_command",
            message: format!("unknown storage RPC command: {command}"),
        })?;
    let Value::Object(body) = request_value else {
        return Err(ProtocolFailure {
            request_id: Some(request_id),
            code: "invalid_storage_rpc_envelope",
            message: "storage RPC request must be a JSON object".to_string(),
        });
    };
    Ok(ParsedRequest {
        request_id,
        domain,
        command,
        body,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_required_nullable_unknown_field_and_unknown_command() {
        let ok = parse_request_envelope(
            serde_json::json!({
                "storage_rpc_version": 1,
                "request_id": "req_1",
                "request": { "command": "doctor" }
            })
            .to_string(),
        );
        assert!(ok.is_ok());

        let unknown = parse_request_envelope(
            serde_json::json!({
                "storage_rpc_version": 1,
                "request_id": "req_2",
                "request": { "command": "nonexistent-command" }
            })
            .to_string(),
        );
        assert_eq!(
            unknown.err().map(|e| e.code),
            Some("unknown_storage_rpc_command")
        );

        let extra_field = parse_request_envelope(
            serde_json::json!({
                "storage_rpc_version": 1,
                "request_id": "req_3",
                "request": { "command": "doctor", "unexpected": true }
            })
            .to_string(),
        );
        assert_eq!(
            extra_field.err().map(|e| e.code),
            Some("invalid_storage_rpc_envelope")
        );

        let missing_required_nullable = parse_request_envelope(
            serde_json::json!({
                "storage_rpc_version": 1,
                "request_id": "req_4",
                "request": {
                    "command": "write-atomic-file",
                    "logical_path": "a.txt",
                    "content_base64": "YQ=="
                }
            })
            .to_string(),
        );
        assert_eq!(
            missing_required_nullable.err().map(|e| e.code),
            Some("invalid_storage_rpc_envelope")
        );
    }
}
