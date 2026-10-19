use super::wire::{decode_base64, project_wire};
use crate::generated::storage_rpc::RuntimeStorageRpcCommand;
use base64::prelude::*;
use serde_json::Value;
use wanex_system_service::{
    CleanupExpiredResourceTickets, ConfigMutationCondition, IngestResource, ListResourceProvenance,
    ListResources, QueryEvents, RecordResourceProvenance, ResourceCapability, RuntimeEvent,
    SystemService, SystemServiceError,
};

pub(super) fn handle_runtime_request(
    service: &SystemService,
    request: RuntimeStorageRpcCommand,
) -> Result<Value, SystemServiceError> {
    match request {
        RuntimeStorageRpcCommand::PrepareImageResourceCommand(command) => {
            let request: wanex_system_service::PrepareImageResource =
                project_wire(command.request)?;
            serde_json::to_value(service.prepare_image_resource(&request)?).map_err(Into::into)
        }
        RuntimeStorageRpcCommand::AppendEventCommand(command) => {
            let event = command.event;
            let runtime_event = RuntimeEvent {
                id: event.id,
                event_type: event.type_,
                scope: project_wire(event.scope)?,
                payload: project_wire(event.payload)?,
                occurred_at: event.occurred_at,
            };
            service.append_event(&runtime_event)?;
            Ok(Value::Null)
        }
        RuntimeStorageRpcCommand::QueryEventsCommand(command) => {
            let query: QueryEvents = project_wire(command.query)?;
            serde_json::to_value(service.query_events(query)?).map_err(Into::into)
        }
        RuntimeStorageRpcCommand::PutConfigCommand(command) => {
            let value = project_wire(command.value)?;
            service.put_config(&command.key, &value)?;
            Ok(Value::Null)
        }
        RuntimeStorageRpcCommand::ApplyConfigMutationsCommand(command) => {
            let puts = command
                .puts
                .into_iter()
                .map(|entry| {
                    let value: Value = project_wire(entry.value)?;
                    Ok((String::from(entry.key), value))
                })
                .collect::<Result<Vec<_>, SystemServiceError>>()?;
            let deletes = command
                .deletes
                .into_iter()
                .map(String::from)
                .collect::<Vec<_>>();
            service.apply_config_mutations(&puts, &deletes)?;
            Ok(Value::Null)
        }
        RuntimeStorageRpcCommand::CompareAndApplyConfigMutationsCommand(command) => {
            let conditions = command
                .conditions
                .into_iter()
                .map(|condition| {
                    let expected_revision = condition
                        .expected_revision
                        .0
                        .map(|revision| {
                            i64::try_from(revision.get()).map_err(|_| {
                                SystemServiceError::InvalidInput(
                                    "config expected revision exceeds i64".to_string(),
                                )
                            })
                        })
                        .transpose()?;
                    Ok(ConfigMutationCondition {
                        key: String::from(condition.key),
                        expected_revision,
                    })
                })
                .collect::<Result<Vec<_>, SystemServiceError>>()?;
            let puts = command
                .puts
                .into_iter()
                .map(|entry| {
                    let value: Value = project_wire(entry.value)?;
                    Ok((String::from(entry.key), value))
                })
                .collect::<Result<Vec<_>, SystemServiceError>>()?;
            let deletes = command
                .deletes
                .into_iter()
                .map(String::from)
                .collect::<Vec<_>>();
            serde_json::to_value(service.compare_and_apply_config_mutations(
                &conditions,
                &puts,
                &deletes,
            )?)
            .map_err(Into::into)
        }
        RuntimeStorageRpcCommand::HasLiveSecretReferenceCommand(command) => Ok(Value::Bool(
            service.has_live_secret_reference(&String::from(command.secret_ref))?,
        )),
        RuntimeStorageRpcCommand::GetConfigCommand(command) => {
            serde_json::to_value(service.get_config(&command.key)?).map_err(Into::into)
        }
        RuntimeStorageRpcCommand::GetConfigEntryCommand(command) => {
            serde_json::to_value(service.get_config_entry(&command.key)?).map_err(Into::into)
        }
        RuntimeStorageRpcCommand::ListConfigEntriesCommand(command) => {
            let limit = command
                .limit
                .map(|limit| {
                    u32::try_from(limit.get()).map_err(|_| {
                        SystemServiceError::InvalidInput(
                            "config list limit exceeds u32".to_string(),
                        )
                    })
                })
                .transpose()?;
            serde_json::to_value(service.list_config_entries(
                &command.prefix,
                command.after_key.0.as_deref(),
                limit,
            )?)
            .map_err(Into::into)
        }
        RuntimeStorageRpcCommand::WriteAtomicFileCommand(command) => {
            let content = decode_base64(&command.content_base64)?;
            serde_json::to_value(service.write_atomic_file(
                &command.logical_path,
                &content,
                command.expected_sha256.0.as_deref(),
            )?)
            .map_err(Into::into)
        }
        RuntimeStorageRpcCommand::IngestResourceCommand(command) => {
            let request = command.request;
            let ingest = IngestResource {
                id: request.id.0,
                logical_path: request.logical_path.0,
                content: decode_base64(&request.content_base64)?,
                media_type: request.media_type.0,
                kind: request.kind.0.map(|value| value.to_string()),
                origin: request.origin.0.map(|value| value.to_string()),
                label: request.label.0,
                source: project_wire(request.source)?,
                metadata: project_wire(request.metadata)?,
                width: request.width.0,
                height: request.height.0,
                duration_ms: request.duration_ms.0,
                expected_sha256: request.expected_sha256.0,
            };
            serde_json::to_value(service.ingest_resource(&ingest)?).map_err(Into::into)
        }
        RuntimeStorageRpcCommand::GetResourceCommand(command) => {
            serde_json::to_value(service.get_resource(&command.resource_id)?).map_err(Into::into)
        }
        RuntimeStorageRpcCommand::ReadResourceContentCommand(command) => {
            let chunk = service.read_resource_content(
                &command.resource_id,
                &command.expected_sha256,
                command.offset,
                command.limit.get(),
            )?;
            match chunk {
                None => Ok(Value::Null),
                Some(chunk) => Ok(serde_json::json!({
                    "resource_id": chunk.resource_id,
                    "sha256": chunk.sha256,
                    "total_size_bytes": chunk.total_size_bytes,
                    "offset": chunk.offset,
                    "content_base64": BASE64_STANDARD.encode(chunk.content),
                    "eof": chunk.eof
                })),
            }
        }
        RuntimeStorageRpcCommand::ListResourcesCommand(command) => {
            let request: ListResources = project_wire(command.request)?;
            serde_json::to_value(service.list_resources(&request)?).map_err(Into::into)
        }
        RuntimeStorageRpcCommand::CreateResourceTicketCommand(command) => {
            let capability: ResourceCapability = project_wire(command.capability)?;
            serde_json::to_value(service.create_resource_ticket(
                &command.principal_id,
                &command.resource_id,
                capability,
                command.expires_at,
            )?)
            .map_err(Into::into)
        }
        RuntimeStorageRpcCommand::CleanupExpiredResourceTicketsCommand(command) => {
            let request: CleanupExpiredResourceTickets = project_wire(command.request)?;
            serde_json::to_value(service.cleanup_expired_resource_tickets(&request)?)
                .map_err(Into::into)
        }
        RuntimeStorageRpcCommand::RecordResourceProvenanceCommand(command) => {
            let request: RecordResourceProvenance = project_wire(command.request)?;
            serde_json::to_value(service.record_resource_provenance(&request)?).map_err(Into::into)
        }
        RuntimeStorageRpcCommand::ListResourceProvenanceCommand(command) => {
            let request: ListResourceProvenance = project_wire(command.request)?;
            serde_json::to_value(service.list_resource_provenance(&request)?).map_err(Into::into)
        }
        RuntimeStorageRpcCommand::DoctorCommand(_) => {
            serde_json::to_value(service.doctor()?).map_err(Into::into)
        }
    }
}
