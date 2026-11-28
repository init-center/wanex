use super::wire::{encode_response, project_wire};
use crate::generated::storage_rpc::ChannelStorageRpcCommand;
use wanex_system_service::{
    CompleteChannelDelivery, FailChannelDelivery, IngestChannelInboundEvent, ListChannelBindings,
    ListChannelInboundEvents, ListChannelProjections, ProjectChannelInboundEvent,
    PutChannelBinding, RevokeChannelBinding, SubmitChannelDelivery, SystemService,
    SystemServiceError, UpdateChannelInboundEventState,
};

pub(super) fn handle_channel_request(
    service: &SystemService,
    request: ChannelStorageRpcCommand,
) -> Result<String, SystemServiceError> {
    match request {
        ChannelStorageRpcCommand::PutChannelBindingCommand(command) => {
            let request: PutChannelBinding = project_wire(command.request)?;
            encode_response(service.put_channel_binding(&request)?)
        }
        ChannelStorageRpcCommand::ListChannelBindingsCommand(command) => {
            let request: ListChannelBindings = project_wire(command.request)?;
            encode_response(service.list_channel_bindings(&request)?)
        }
        ChannelStorageRpcCommand::RevokeChannelBindingCommand(command) => {
            let request: RevokeChannelBinding = project_wire(command.request)?;
            encode_response(service.revoke_channel_binding(&request)?)
        }
        ChannelStorageRpcCommand::IngestChannelInboundEventCommand(command) => {
            let request: IngestChannelInboundEvent = project_wire(command.request)?;
            encode_response(service.ingest_channel_inbound_event(&request)?)
        }
        ChannelStorageRpcCommand::ListChannelInboundEventsCommand(command) => {
            let request: ListChannelInboundEvents = project_wire(command.request)?;
            encode_response(service.list_channel_inbound_events(&request)?)
        }
        ChannelStorageRpcCommand::UpdateChannelInboundEventStateCommand(command) => {
            let request: UpdateChannelInboundEventState = project_wire(command.request)?;
            encode_response(service.update_channel_inbound_event_state(&request)?)
        }
        ChannelStorageRpcCommand::SubmitChannelDeliveryCommand(command) => {
            let request: SubmitChannelDelivery = project_wire(command.request)?;
            encode_response(service.submit_channel_delivery(&request)?)
        }
        ChannelStorageRpcCommand::CompleteChannelDeliveryCommand(command) => {
            let request: CompleteChannelDelivery = project_wire(command.request)?;
            encode_response(service.complete_channel_delivery(&request)?)
        }
        ChannelStorageRpcCommand::FailChannelDeliveryCommand(command) => {
            let request: FailChannelDelivery = project_wire(command.request)?;
            encode_response(service.fail_channel_delivery(&request)?)
        }
        ChannelStorageRpcCommand::ProjectChannelInboundEventCommand(command) => {
            let request: ProjectChannelInboundEvent = project_wire(command.request)?;
            encode_response(service.project_channel_inbound_event(&request)?)
        }
        ChannelStorageRpcCommand::ListChannelProjectionsCommand(command) => {
            let request: ListChannelProjections = project_wire(command.request)?;
            encode_response(service.list_channel_projections(&request)?)
        }
    }
}
