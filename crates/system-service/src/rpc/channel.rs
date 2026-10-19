use super::wire::project_wire;
use crate::generated::storage_rpc::ChannelStorageRpcCommand;
use serde_json::Value;
use wanex_system_service::{
    CompleteChannelDelivery, FailChannelDelivery, IngestChannelInboundEvent, ListChannelBindings,
    ListChannelInboundEvents, ListChannelProjections, ProjectChannelInboundEvent,
    PutChannelBinding, RevokeChannelBinding, SubmitChannelDelivery, SystemService,
    SystemServiceError, UpdateChannelInboundEventState,
};

pub(super) fn handle_channel_request(
    service: &SystemService,
    request: ChannelStorageRpcCommand,
) -> Result<Value, SystemServiceError> {
    match request {
        ChannelStorageRpcCommand::PutChannelBindingCommand(command) => {
            let request: PutChannelBinding = project_wire(command.request)?;
            serde_json::to_value(service.put_channel_binding(&request)?).map_err(Into::into)
        }
        ChannelStorageRpcCommand::ListChannelBindingsCommand(command) => {
            let request: ListChannelBindings = project_wire(command.request)?;
            serde_json::to_value(service.list_channel_bindings(&request)?).map_err(Into::into)
        }
        ChannelStorageRpcCommand::RevokeChannelBindingCommand(command) => {
            let request: RevokeChannelBinding = project_wire(command.request)?;
            serde_json::to_value(service.revoke_channel_binding(&request)?).map_err(Into::into)
        }
        ChannelStorageRpcCommand::IngestChannelInboundEventCommand(command) => {
            let request: IngestChannelInboundEvent = project_wire(command.request)?;
            serde_json::to_value(service.ingest_channel_inbound_event(&request)?)
                .map_err(Into::into)
        }
        ChannelStorageRpcCommand::ListChannelInboundEventsCommand(command) => {
            let request: ListChannelInboundEvents = project_wire(command.request)?;
            serde_json::to_value(service.list_channel_inbound_events(&request)?).map_err(Into::into)
        }
        ChannelStorageRpcCommand::UpdateChannelInboundEventStateCommand(command) => {
            let request: UpdateChannelInboundEventState = project_wire(command.request)?;
            serde_json::to_value(service.update_channel_inbound_event_state(&request)?)
                .map_err(Into::into)
        }
        ChannelStorageRpcCommand::SubmitChannelDeliveryCommand(command) => {
            let request: SubmitChannelDelivery = project_wire(command.request)?;
            serde_json::to_value(service.submit_channel_delivery(&request)?).map_err(Into::into)
        }
        ChannelStorageRpcCommand::CompleteChannelDeliveryCommand(command) => {
            let request: CompleteChannelDelivery = project_wire(command.request)?;
            serde_json::to_value(service.complete_channel_delivery(&request)?).map_err(Into::into)
        }
        ChannelStorageRpcCommand::FailChannelDeliveryCommand(command) => {
            let request: FailChannelDelivery = project_wire(command.request)?;
            serde_json::to_value(service.fail_channel_delivery(&request)?).map_err(Into::into)
        }
        ChannelStorageRpcCommand::ProjectChannelInboundEventCommand(command) => {
            let request: ProjectChannelInboundEvent = project_wire(command.request)?;
            serde_json::to_value(service.project_channel_inbound_event(&request)?)
                .map_err(Into::into)
        }
        ChannelStorageRpcCommand::ListChannelProjectionsCommand(command) => {
            let request: ListChannelProjections = project_wire(command.request)?;
            serde_json::to_value(service.list_channel_projections(&request)?).map_err(Into::into)
        }
    }
}
