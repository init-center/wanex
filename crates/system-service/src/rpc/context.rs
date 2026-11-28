use super::wire::{encode_response, project_wire};
use crate::generated::storage_rpc::ContextStorageRpcCommand;
use wanex_system_service::{
    ActivateContextEpoch, BeginContextEpoch, ContextEpochMutationIdentity,
    FinishContextEpochGeneration, GetActiveContextEpoch, ListContextEpochs,
    MarkContextEpochOutputObserved, PruneContextEpochs, SystemService, SystemServiceError,
};

pub(super) fn handle_context_request(
    service: &SystemService,
    request: ContextStorageRpcCommand,
) -> Result<String, SystemServiceError> {
    match request {
        ContextStorageRpcCommand::BeginContextEpochCommand(command) => {
            let request: BeginContextEpoch = project_wire(command.request)?;
            encode_response(service.begin_context_epoch(&request)?)
        }
        ContextStorageRpcCommand::MarkContextEpochDispatchedCommand(command) => {
            let request: ContextEpochMutationIdentity = project_wire(command.request)?;
            encode_response(service.mark_context_epoch_dispatched(&request)?)
        }
        ContextStorageRpcCommand::MarkContextEpochOutputObservedCommand(command) => {
            let request: MarkContextEpochOutputObserved = project_wire(command.request)?;
            encode_response(service.mark_context_epoch_output_observed(&request)?)
        }
        ContextStorageRpcCommand::FinishContextEpochGenerationCommand(command) => {
            let request: FinishContextEpochGeneration = project_wire(command.request)?;
            encode_response(service.finish_context_epoch_generation(&request)?)
        }
        ContextStorageRpcCommand::ActivateContextEpochCommand(command) => {
            let request: ActivateContextEpoch = project_wire(command.request)?;
            encode_response(service.activate_context_epoch(&request)?)
        }
        ContextStorageRpcCommand::PruneContextEpochsCommand(command) => {
            let request: PruneContextEpochs = project_wire(command.request)?;
            encode_response(service.prune_context_epochs(&request)?)
        }
        ContextStorageRpcCommand::ListContextEpochsCommand(command) => {
            let request: ListContextEpochs = project_wire(command.request)?;
            encode_response(service.list_context_epochs(&request)?)
        }
        ContextStorageRpcCommand::GetActiveContextEpochCommand(command) => {
            let request: GetActiveContextEpoch = project_wire(command.request)?;
            encode_response(service.get_active_context_epoch(&request)?)
        }
    }
}
