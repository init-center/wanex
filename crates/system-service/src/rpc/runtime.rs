use super::wire::{
    decode_base64, encode_response, take_field, take_optional_field, take_request, take_str,
};
use base64::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use wanex_system_service::{
    ConfigMutationCondition, EventScope, IngestResource, ResourceCapability, ResourceSource,
    SystemService, SystemServiceError,
};

#[derive(Serialize)]
struct ResourceContentChunkWire {
    resource_id: String,
    sha256: String,
    total_size_bytes: u64,
    offset: u64,
    content_base64: String,
    eof: bool,
}

#[derive(Deserialize)]
struct AppendEventWire {
    id: String,
    #[serde(rename = "type")]
    event_type: String,
    scope: EventScope,
    payload: Value,
    #[serde(rename = "occurredAt")]
    occurred_at: i64,
}

#[derive(Deserialize)]
struct ConfigPutWire {
    key: String,
    value: Value,
}

#[derive(Deserialize)]
struct ConfigConditionWire {
    key: String,
    expected_revision: Option<u64>,
}

#[derive(Deserialize)]
struct IngestResourceWire {
    id: Option<String>,
    logical_path: Option<String>,
    content_base64: String,
    media_type: Option<String>,
    kind: Option<String>,
    origin: Option<String>,
    label: Option<String>,
    source: Option<ResourceSource>,
    metadata: Option<Value>,
    width: Option<i64>,
    height: Option<i64>,
    duration_ms: Option<i64>,
    expected_sha256: Option<String>,
}

pub(super) fn handle_runtime_request(
    service: &SystemService,
    command: &str,
    mut body: Map<String, Value>,
) -> Result<String, SystemServiceError> {
    match command {
        "prepare-image-resource" => {
            encode_response(service.prepare_image_resource(&take_request(&mut body)?)?)
        }
        "append-event" => {
            let event: AppendEventWire = take_field(&mut body, "event")?;
            let runtime_event = wanex_system_service::RuntimeEvent {
                id: event.id,
                event_type: event.event_type,
                scope: event.scope,
                payload: event.payload,
                occurred_at: event.occurred_at,
            };
            service.append_event(&runtime_event)?;
            Ok("null".to_string())
        }
        "query-events" => encode_response(service.query_events(take_field(&mut body, "query")?)?),
        "put-config" => {
            let key = take_str(&mut body, "key")?;
            let value: Value = take_field(&mut body, "value")?;
            service.put_config(&key, &value)?;
            Ok("null".to_string())
        }
        "apply-config-mutations" => {
            let puts: Vec<ConfigPutWire> = take_field(&mut body, "puts")?;
            let deletes: Vec<String> = take_field(&mut body, "deletes")?;
            let puts = puts
                .into_iter()
                .map(|entry| (entry.key, entry.value))
                .collect::<Vec<_>>();
            service.apply_config_mutations(&puts, &deletes)?;
            Ok("null".to_string())
        }
        "compare-and-apply-config-mutations" => {
            let conditions: Vec<ConfigConditionWire> = take_field(&mut body, "conditions")?;
            let puts: Vec<ConfigPutWire> = take_field(&mut body, "puts")?;
            let deletes: Vec<String> = take_field(&mut body, "deletes")?;
            let conditions = conditions
                .into_iter()
                .map(|condition| {
                    let expected_revision = condition
                        .expected_revision
                        .map(|revision| {
                            i64::try_from(revision).map_err(|_| {
                                SystemServiceError::InvalidInput(
                                    "config expected revision exceeds i64".to_string(),
                                )
                            })
                        })
                        .transpose()?;
                    Ok(ConfigMutationCondition {
                        key: condition.key,
                        expected_revision,
                    })
                })
                .collect::<Result<Vec<_>, SystemServiceError>>()?;
            let puts = puts
                .into_iter()
                .map(|entry| (entry.key, entry.value))
                .collect::<Vec<_>>();
            encode_response(service.compare_and_apply_config_mutations(
                &conditions,
                &puts,
                &deletes,
            )?)
        }
        "has-live-secret-reference" => {
            let secret_ref = take_str(&mut body, "secret_ref")?;
            if service.has_live_secret_reference(&secret_ref)? {
                Ok("true".to_string())
            } else {
                Ok("false".to_string())
            }
        }
        "get-config" => encode_response(service.get_config(&take_str(&mut body, "key")?)?),
        "get-config-entry" => {
            encode_response(service.get_config_entry(&take_str(&mut body, "key")?)?)
        }
        "list-config-entries" => {
            let prefix = take_str(&mut body, "prefix")?;
            let after_key: Option<String> = take_optional_field(&mut body, "after_key")?;
            let limit: Option<u64> = take_optional_field(&mut body, "limit")?;
            let limit = limit
                .map(|limit| {
                    u32::try_from(limit).map_err(|_| {
                        SystemServiceError::InvalidInput(
                            "config list limit exceeds u32".to_string(),
                        )
                    })
                })
                .transpose()?;
            encode_response(service.list_config_entries(&prefix, after_key.as_deref(), limit)?)
        }
        "write-atomic-file" => {
            let logical_path = take_str(&mut body, "logical_path")?;
            let content_base64 = take_str(&mut body, "content_base64")?;
            let expected_sha256: Option<String> =
                take_optional_field(&mut body, "expected_sha256")?;
            let content = decode_base64(&content_base64)?;
            encode_response(service.write_atomic_file(
                &logical_path,
                &content,
                expected_sha256.as_deref(),
            )?)
        }
        "ingest-resource" => {
            let request: IngestResourceWire = take_request(&mut body)?;
            let ingest = IngestResource {
                id: request.id,
                logical_path: request.logical_path,
                content: decode_base64(&request.content_base64)?,
                media_type: request.media_type,
                kind: request.kind,
                origin: request.origin,
                label: request.label,
                source: request.source,
                metadata: request.metadata,
                width: request.width,
                height: request.height,
                duration_ms: request.duration_ms,
                expected_sha256: request.expected_sha256,
            };
            encode_response(service.ingest_resource(&ingest)?)
        }
        "get-resource" => {
            encode_response(service.get_resource(&take_str(&mut body, "resource_id")?)?)
        }
        "read-resource-content" => {
            let resource_id = take_str(&mut body, "resource_id")?;
            let expected_sha256 = take_str(&mut body, "expected_sha256")?;
            let offset: u64 = take_field(&mut body, "offset")?;
            let limit: u64 = take_field(&mut body, "limit")?;
            let chunk =
                service.read_resource_content(&resource_id, &expected_sha256, offset, limit)?;
            match chunk {
                None => Ok("null".to_string()),
                Some(chunk) => encode_response(ResourceContentChunkWire {
                    resource_id: chunk.resource_id,
                    sha256: chunk.sha256,
                    total_size_bytes: chunk.total_size_bytes,
                    offset: chunk.offset,
                    content_base64: BASE64_STANDARD.encode(chunk.content),
                    eof: chunk.eof,
                }),
            }
        }
        "list-resources" => encode_response(service.list_resources(&take_request(&mut body)?)?),
        "create-resource-ticket" => {
            let principal_id = take_str(&mut body, "principal_id")?;
            let resource_id = take_str(&mut body, "resource_id")?;
            let capability: ResourceCapability = take_field(&mut body, "capability")?;
            let expires_at: i64 = take_field(&mut body, "expires_at")?;
            encode_response(service.create_resource_ticket(
                &principal_id,
                &resource_id,
                capability,
                expires_at,
            )?)
        }
        "cleanup-expired-resource-tickets" => {
            encode_response(service.cleanup_expired_resource_tickets(&take_request(&mut body)?)?)
        }
        "record-resource-provenance" => {
            encode_response(service.record_resource_provenance(&take_request(&mut body)?)?)
        }
        "list-resource-provenance" => {
            encode_response(service.list_resource_provenance(&take_request(&mut body)?)?)
        }
        "doctor" => encode_response(service.doctor()?),
        other => Err(SystemServiceError::Invariant(format!(
            "unhandled runtime RPC command: {other}"
        ))),
    }
}
