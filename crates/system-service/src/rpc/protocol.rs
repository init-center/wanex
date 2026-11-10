use super::{STORAGE_RPC_SCHEMA, STORAGE_RPC_VERSION};
use crate::generated::storage_rpc::{
    ChannelStorageRpcCommand, ConnectorStorageRpcCommand, ContextStorageRpcCommand,
    DelegationStorageRpcCommand, MediaGenerationStorageRpcCommand, ObjectiveStorageRpcCommand,
    PlanStorageRpcCommand, PluginStorageRpcCommand, RuntimeStorageRpcCommand,
    SchedulerStorageRpcCommand, SessionsStorageRpcCommand, StorageRpcCommand,
    StorageRpcRequestEnvelope, TeamStorageRpcCommand, ToolsStorageRpcCommand,
    WorkspaceStorageRpcCommand, STORAGE_RPC_SCHEMA_SHA256,
};
use serde_json::Value;
use std::{collections::HashMap, sync::OnceLock};

static STORAGE_RPC_PRESENCE_SCHEMA: OnceLock<Result<StorageRpcPresenceSchema, String>> =
    OnceLock::new();

struct StorageRpcPresenceSchema {
    schema: Value,
    command_definitions: HashMap<String, String>,
}

pub(super) enum ParsedRequest {
    Describe {
        request_id: String,
    },
    Runtime {
        request_id: String,
        request: RuntimeStorageRpcCommand,
    },
    Sessions {
        request_id: String,
        request: SessionsStorageRpcCommand,
    },
    Context {
        request_id: String,
        request: ContextStorageRpcCommand,
    },
    Scheduler {
        request_id: String,
        request: SchedulerStorageRpcCommand,
    },
    Tools {
        request_id: String,
        request: ToolsStorageRpcCommand,
    },
    Workspace {
        request_id: String,
        request: WorkspaceStorageRpcCommand,
    },
    Plan {
        request_id: String,
        request: PlanStorageRpcCommand,
    },
    Objective {
        request_id: String,
        request: ObjectiveStorageRpcCommand,
    },
    Delegation {
        request_id: String,
        request: DelegationStorageRpcCommand,
    },
    Team {
        request_id: String,
        request: TeamStorageRpcCommand,
    },
    Plugin {
        request_id: String,
        request: PluginStorageRpcCommand,
    },
    Connector {
        request_id: String,
        request: ConnectorStorageRpcCommand,
    },
    Channel {
        request_id: String,
        request: ChannelStorageRpcCommand,
    },
    MediaGeneration {
        request_id: String,
        request: MediaGenerationStorageRpcCommand,
    },
}

pub(super) struct ProtocolFailure {
    pub(super) request_id: Option<String>,
    pub(super) code: &'static str,
    pub(super) message: String,
}

pub(super) fn protocol_descriptor() -> Value {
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
}

pub(super) fn parse_request_envelope(input: String) -> Result<ParsedRequest, ProtocolFailure> {
    let value: Value = serde_json::from_str(&input).map_err(|error| ProtocolFailure {
        request_id: None,
        code: "invalid_storage_rpc_envelope",
        message: error.to_string(),
    })?;
    let request_id = value
        .get("request_id")
        .and_then(Value::as_str)
        .map(str::to_owned);
    let version = value.get("storage_rpc_version").and_then(Value::as_i64);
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
    validate_storage_rpc_required_fields(&value, request_id.clone())?;
    let envelope =
        serde_json::from_value::<StorageRpcRequestEnvelope>(value.clone()).map_err(|error| {
            ProtocolFailure {
                request_id: request_id.clone(),
                code: "invalid_storage_rpc_envelope",
                message: error.to_string(),
            }
        })?;
    let request_id = String::from(envelope.request_id);
    match envelope.request {
        StorageRpcCommand::StorageRpcDescribeCommand(_) => {
            Ok(ParsedRequest::Describe { request_id })
        }
        StorageRpcCommand::RuntimeStorageRpcCommand(request) => Ok(ParsedRequest::Runtime {
            request_id,
            request,
        }),
        StorageRpcCommand::SessionsStorageRpcCommand(request) => Ok(ParsedRequest::Sessions {
            request_id,
            request,
        }),
        StorageRpcCommand::ContextStorageRpcCommand(request) => Ok(ParsedRequest::Context {
            request_id,
            request,
        }),
        StorageRpcCommand::SchedulerStorageRpcCommand(request) => Ok(ParsedRequest::Scheduler {
            request_id,
            request,
        }),
        StorageRpcCommand::ToolsStorageRpcCommand(request) => Ok(ParsedRequest::Tools {
            request_id,
            request,
        }),
        StorageRpcCommand::WorkspaceStorageRpcCommand(request) => Ok(ParsedRequest::Workspace {
            request_id,
            request,
        }),
        StorageRpcCommand::PlanStorageRpcCommand(request) => Ok(ParsedRequest::Plan {
            request_id,
            request,
        }),
        StorageRpcCommand::ObjectiveStorageRpcCommand(request) => Ok(ParsedRequest::Objective {
            request_id,
            request,
        }),
        StorageRpcCommand::DelegationStorageRpcCommand(request) => Ok(ParsedRequest::Delegation {
            request_id,
            request,
        }),
        StorageRpcCommand::TeamStorageRpcCommand(request) => Ok(ParsedRequest::Team {
            request_id,
            request,
        }),
        StorageRpcCommand::PluginStorageRpcCommand(request) => Ok(ParsedRequest::Plugin {
            request_id,
            request,
        }),
        StorageRpcCommand::ConnectorStorageRpcCommand(request) => Ok(ParsedRequest::Connector {
            request_id,
            request,
        }),
        StorageRpcCommand::ChannelStorageRpcCommand(request) => Ok(ParsedRequest::Channel {
            request_id,
            request,
        }),
        StorageRpcCommand::MediaGenerationStorageRpcCommand(request) => {
            Ok(ParsedRequest::MediaGeneration {
                request_id,
                request,
            })
        }
    }
}

fn validate_storage_rpc_required_fields(
    value: &Value,
    request_id: Option<String>,
) -> Result<(), ProtocolFailure> {
    let presence_schema = STORAGE_RPC_PRESENCE_SCHEMA.get_or_init(|| {
        let schema: Value = serde_json::from_str(STORAGE_RPC_SCHEMA)
            .map_err(|error| format!("embedded storage RPC schema is invalid JSON: {error}"))?;
        let definitions = schema
            .get("$defs")
            .and_then(Value::as_object)
            .ok_or_else(|| "embedded storage RPC schema has no $defs object".to_string())?;
        let command_definitions = definitions
            .iter()
            .filter_map(|(name, definition)| {
                let values = definition.pointer("/properties/command/enum")?.as_array()?;
                if values.len() != 1 {
                    return None;
                }
                values[0]
                    .as_str()
                    .map(|command| (command.to_string(), name.clone()))
            })
            .collect();
        Ok(StorageRpcPresenceSchema {
            schema,
            command_definitions,
        })
    });
    let presence_schema = presence_schema
        .as_ref()
        .map_err(|message| ProtocolFailure {
            request_id: request_id.clone(),
            code: "invalid_storage_rpc_envelope",
            message: message.clone(),
        })?;
    let Some(command) = value.pointer("/request/command").and_then(Value::as_str) else {
        return Ok(());
    };
    let Some(definition_name) = presence_schema.command_definitions.get(command) else {
        return Err(ProtocolFailure {
            request_id,
            code: "unknown_storage_rpc_command",
            message: format!("unknown storage RPC command: {command}"),
        });
    };
    let request = value
        .get("request")
        .expect("command presence requires a request object");
    let definition = presence_schema
        .schema
        .pointer(&format!("/$defs/{definition_name}"))
        .expect("indexed command definition must exist");
    validate_required_fields(request, definition, &presence_schema.schema, "request").map_err(
        |message| ProtocolFailure {
            request_id,
            code: "invalid_storage_rpc_envelope",
            message,
        },
    )
}

fn validate_required_fields(
    value: &Value,
    schema: &Value,
    root_schema: &Value,
    path: &str,
) -> Result<(), String> {
    if let Some(reference) = schema.get("$ref").and_then(Value::as_str) {
        let pointer = reference
            .strip_prefix('#')
            .ok_or_else(|| format!("unsupported non-local schema reference: {reference}"))?;
        let target = root_schema
            .pointer(pointer)
            .ok_or_else(|| format!("missing schema reference: {reference}"))?;
        return validate_required_fields(value, target, root_schema, path);
    }
    for keyword in ["oneOf", "anyOf"] {
        if let Some(branches) = schema.get(keyword).and_then(Value::as_array) {
            if let Some(branch) = branches
                .iter()
                .find(|branch| schema_shape_matches(value, branch, root_schema))
            {
                return validate_required_fields(value, branch, root_schema, path);
            }
            return Ok(());
        }
    }
    if schema.get("type").and_then(Value::as_str) == Some("object") {
        let Some(object) = value.as_object() else {
            return Ok(());
        };
        if let Some(required) = schema.get("required").and_then(Value::as_array) {
            for field in required.iter().filter_map(Value::as_str) {
                if !object.contains_key(field) {
                    return Err(format!("{path} is missing required field {field}"));
                }
            }
        }
        if let Some(properties) = schema.get("properties").and_then(Value::as_object) {
            for (field, field_schema) in properties {
                if let Some(field_value) = object.get(field) {
                    validate_required_fields(
                        field_value,
                        field_schema,
                        root_schema,
                        &format!("{path}.{field}"),
                    )?;
                }
            }
        }
    } else if schema.get("type").and_then(Value::as_str) == Some("array") {
        if let (Some(items), Some(values)) = (schema.get("items"), value.as_array()) {
            for (index, item) in values.iter().enumerate() {
                validate_required_fields(item, items, root_schema, &format!("{path}[{index}]"))?;
            }
        }
    }
    Ok(())
}

fn schema_shape_matches(value: &Value, schema: &Value, root_schema: &Value) -> bool {
    if let Some(reference) = schema.get("$ref").and_then(Value::as_str) {
        let Some(pointer) = reference.strip_prefix('#') else {
            return false;
        };
        return root_schema
            .pointer(pointer)
            .is_some_and(|target| schema_shape_matches(value, target, root_schema));
    }
    let type_matches = match schema.get("type").and_then(Value::as_str) {
        Some("null") => value.is_null(),
        Some("object") => value.is_object(),
        Some("array") => value.is_array(),
        Some("string") => value.is_string(),
        Some("integer") | Some("number") => value.is_number(),
        Some("boolean") => value.is_boolean(),
        _ => true,
    };
    if !type_matches {
        return false;
    }
    if let (Some(object), Some(properties)) = (
        value.as_object(),
        schema.get("properties").and_then(Value::as_object),
    ) {
        for (field, field_schema) in properties {
            let Some(field_value) = object.get(field) else {
                continue;
            };
            let resolved = if let Some(reference) = field_schema.get("$ref").and_then(Value::as_str)
            {
                reference
                    .strip_prefix('#')
                    .and_then(|pointer| root_schema.pointer(pointer))
                    .unwrap_or(field_schema)
            } else {
                field_schema
            };
            if resolved
                .get("enum")
                .and_then(Value::as_array)
                .is_some_and(|values| !values.contains(field_value))
            {
                return false;
            }
            if resolved
                .get("const")
                .is_some_and(|expected| expected != field_value)
            {
                return false;
            }
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn presence_validation_selects_const_discriminator_before_required_fields() {
        let schema = json!({"oneOf":[
            {"type":"object","required":["kind","graph_id"],"properties":{"kind":{"const":"agent_tasks"}}},
            {"type":"object","required":["kind","questions"],"properties":{"kind":{"enum":["user_input"]}}}
        ]});
        assert!(validate_required_fields(
            &json!({"kind":"user_input","questions":[]}),
            &schema,
            &schema,
            "request"
        )
        .is_ok());
        assert_eq!(
            validate_required_fields(&json!({"kind":"user_input"}), &schema, &schema, "request")
                .unwrap_err(),
            "request is missing required field questions"
        );
        assert_eq!(
            validate_required_fields(&json!({"kind":"agent_tasks"}), &schema, &schema, "request")
                .unwrap_err(),
            "request is missing required field graph_id"
        );
    }
}
