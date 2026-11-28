use super::wire::{decode_base64, encode_response, project_wire};
use crate::generated::storage_rpc::RuntimeStorageRpcCommand;
use base64::prelude::*;
use serde::Serialize;
use wanex_system_service::{
    CleanupExpiredResourceTickets, ConfigMutationCondition, IngestResource, ListResourceProvenance,
    ListResources, QueryEvents, RecordResourceProvenance, ResourceCapability, RuntimeEvent,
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

pub(super) fn handle_runtime_request(
    service: &SystemService,
    request: RuntimeStorageRpcCommand,
) -> Result<String, SystemServiceError> {
    match request {
        RuntimeStorageRpcCommand::PrepareImageResourceCommand(command) => {
            let request: wanex_system_service::PrepareImageResource =
                project_wire(command.request)?;
            encode_response(service.prepare_image_resource(&request)?)
        }
        RuntimeStorageRpcCommand::AppendEventCommand(command) => {
            let event = command.event;
            let runtime_event = RuntimeEvent {
                id: event.id,
                event_type: event.type_,
                scope: project_wire(event.scope)?,
                payload: event.payload,
                occurred_at: event.occurred_at,
            };
            service.append_event(&runtime_event)?;
            Ok("null".to_string())
        }
        RuntimeStorageRpcCommand::QueryEventsCommand(command) => {
            let query: QueryEvents = project_wire(command.query)?;
            encode_response(service.query_events(query)?)
        }
        RuntimeStorageRpcCommand::PutConfigCommand(command) => {
            service.put_config(&command.key, &command.value)?;
            Ok("null".to_string())
        }
        RuntimeStorageRpcCommand::ApplyConfigMutationsCommand(command) => {
            let puts = command
                .puts
                .into_iter()
                .map(|entry| (String::from(entry.key), entry.value))
                .collect::<Vec<_>>();
            let deletes = command
                .deletes
                .into_iter()
                .map(String::from)
                .collect::<Vec<_>>();
            service.apply_config_mutations(&puts, &deletes)?;
            Ok("null".to_string())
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
                .map(|entry| (String::from(entry.key), entry.value))
                .collect::<Vec<_>>();
            let deletes = command
                .deletes
                .into_iter()
                .map(String::from)
                .collect::<Vec<_>>();
            encode_response(service.compare_and_apply_config_mutations(
                &conditions,
                &puts,
                &deletes,
            )?)
        }
        RuntimeStorageRpcCommand::HasLiveSecretReferenceCommand(command) => {
            if service.has_live_secret_reference(&String::from(command.secret_ref))? {
                Ok("true".to_string())
            } else {
                Ok("false".to_string())
            }
        }
        RuntimeStorageRpcCommand::GetConfigCommand(command) => {
            encode_response(service.get_config(&command.key)?)
        }
        RuntimeStorageRpcCommand::GetConfigEntryCommand(command) => {
            encode_response(service.get_config_entry(&command.key)?)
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
            encode_response(service.list_config_entries(
                &command.prefix,
                command.after_key.0.as_deref(),
                limit,
            )?)
        }
        RuntimeStorageRpcCommand::WriteAtomicFileCommand(command) => {
            let content = decode_base64(&command.content_base64)?;
            encode_response(service.write_atomic_file(
                &command.logical_path,
                &content,
                command.expected_sha256.0.as_deref(),
            )?)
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
            encode_response(service.ingest_resource(&ingest)?)
        }
        RuntimeStorageRpcCommand::GetResourceCommand(command) => {
            encode_response(service.get_resource(&command.resource_id)?)
        }
        RuntimeStorageRpcCommand::ReadResourceContentCommand(command) => {
            let chunk = service.read_resource_content(
                &command.resource_id,
                &command.expected_sha256,
                command.offset,
                command.limit.get(),
            )?;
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
        RuntimeStorageRpcCommand::ListResourcesCommand(command) => {
            let request: ListResources = project_wire(command.request)?;
            encode_response(service.list_resources(&request)?)
        }
        RuntimeStorageRpcCommand::CreateResourceTicketCommand(command) => {
            let capability: ResourceCapability = project_wire(command.capability)?;
            encode_response(service.create_resource_ticket(
                &command.principal_id,
                &command.resource_id,
                capability,
                command.expires_at,
            )?)
        }
        RuntimeStorageRpcCommand::CleanupExpiredResourceTicketsCommand(command) => {
            let request: CleanupExpiredResourceTickets = project_wire(command.request)?;
            encode_response(service.cleanup_expired_resource_tickets(&request)?)
        }
        RuntimeStorageRpcCommand::RecordResourceProvenanceCommand(command) => {
            let request: RecordResourceProvenance = project_wire(command.request)?;
            encode_response(service.record_resource_provenance(&request)?)
        }
        RuntimeStorageRpcCommand::ListResourceProvenanceCommand(command) => {
            let request: ListResourceProvenance = project_wire(command.request)?;
            encode_response(service.list_resource_provenance(&request)?)
        }
        RuntimeStorageRpcCommand::DoctorCommand(_) => encode_response(service.doctor()?),
    }
}
