use super::wire::project_wire;
use crate::generated::storage_rpc::ContextStorageRpcCommand;
use serde_json::Value;
use wanex_system_service::{
    ActivateContextEpoch, BeginContextEpoch, ContextEpochMutationIdentity,
    FinishContextEpochGeneration, GetActiveContextEpoch, ListContextEpochs,
    MarkContextEpochOutputObserved, PruneContextEpochs, SystemService, SystemServiceError,
};

pub(super) fn handle_context_request(
    service: &SystemService,
    request: ContextStorageRpcCommand,
) -> Result<Value, SystemServiceError> {
    match request {
        ContextStorageRpcCommand::BeginContextEpochCommand(command) => {
            let request: BeginContextEpoch = project_wire(command.request)?;
            serde_json::to_value(service.begin_context_epoch(&request)?).map_err(Into::into)
        }
        ContextStorageRpcCommand::MarkContextEpochDispatchedCommand(command) => {
            let request: ContextEpochMutationIdentity = project_wire(command.request)?;
            serde_json::to_value(service.mark_context_epoch_dispatched(&request)?)
                .map_err(Into::into)
        }
        ContextStorageRpcCommand::MarkContextEpochOutputObservedCommand(command) => {
            let request: MarkContextEpochOutputObserved = project_wire(command.request)?;
            serde_json::to_value(service.mark_context_epoch_output_observed(&request)?)
                .map_err(Into::into)
        }
        ContextStorageRpcCommand::FinishContextEpochGenerationCommand(command) => {
            let request: FinishContextEpochGeneration = project_wire(command.request)?;
            serde_json::to_value(service.finish_context_epoch_generation(&request)?)
                .map_err(Into::into)
        }
        ContextStorageRpcCommand::ActivateContextEpochCommand(command) => {
            let request: ActivateContextEpoch = project_wire(command.request)?;
            serde_json::to_value(service.activate_context_epoch(&request)?).map_err(Into::into)
        }
        ContextStorageRpcCommand::PruneContextEpochsCommand(command) => {
            let request: PruneContextEpochs = project_wire(command.request)?;
            serde_json::to_value(service.prune_context_epochs(&request)?).map_err(Into::into)
        }
        ContextStorageRpcCommand::ListContextEpochsCommand(command) => {
            let request: ListContextEpochs = project_wire(command.request)?;
            serde_json::to_value(service.list_context_epochs(&request)?).map_err(Into::into)
        }
        ContextStorageRpcCommand::GetActiveContextEpochCommand(command) => {
            let request: GetActiveContextEpoch = project_wire(command.request)?;
            serde_json::to_value(service.get_active_context_epoch(&request)?).map_err(Into::into)
        }
    }
}
