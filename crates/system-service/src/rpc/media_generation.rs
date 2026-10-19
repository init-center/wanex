use super::wire::project_wire;
use crate::generated::storage_rpc::MediaGenerationStorageRpcCommand;
use serde_json::Value;
use wanex_system_service::{
    AcceptMediaGenerationOperation, BeginMediaGenerationOperation,
    CompleteMediaGenerationOperation, GetMediaGenerationOperation, ListMediaGenerationOperations,
    RecordMediaGenerationOutputs, RequestMediaGenerationCancel, SettleMediaGenerationOperation,
    SubmitMediaGenerationOperation, SuspendMediaGenerationOperation, SystemService,
    SystemServiceError,
};

pub(super) fn handle_media_generation_request(
    service: &SystemService,
    request: MediaGenerationStorageRpcCommand,
) -> Result<Value, SystemServiceError> {
    match request {
        MediaGenerationStorageRpcCommand::SubmitMediaGenerationCommand(command) => {
            let request: SubmitMediaGenerationOperation = project_wire(command.request)?;
            serde_json::to_value(service.submit_media_generation(&request)?).map_err(Into::into)
        }
        MediaGenerationStorageRpcCommand::BeginMediaGenerationCommand(command) => {
            let request: BeginMediaGenerationOperation = project_wire(command.request)?;
            serde_json::to_value(service.begin_media_generation(&request)?).map_err(Into::into)
        }
        MediaGenerationStorageRpcCommand::AcceptMediaGenerationCommand(command) => {
            let request: AcceptMediaGenerationOperation = project_wire(command.request)?;
            serde_json::to_value(service.accept_media_generation(&request)?).map_err(Into::into)
        }
        MediaGenerationStorageRpcCommand::SuspendMediaGenerationCommand(command) => {
            let request: SuspendMediaGenerationOperation = project_wire(command.request)?;
            serde_json::to_value(service.suspend_media_generation(&request)?).map_err(Into::into)
        }
        MediaGenerationStorageRpcCommand::RecordMediaGenerationOutputsCommand(command) => {
            let request: RecordMediaGenerationOutputs = project_wire(command.request)?;
            serde_json::to_value(service.record_media_generation_outputs(&request)?)
                .map_err(Into::into)
        }
        MediaGenerationStorageRpcCommand::CompleteMediaGenerationCommand(command) => {
            let request: CompleteMediaGenerationOperation = project_wire(command.request)?;
            serde_json::to_value(service.complete_media_generation(&request)?).map_err(Into::into)
        }
        MediaGenerationStorageRpcCommand::SettleMediaGenerationCommand(command) => {
            let request: SettleMediaGenerationOperation = project_wire(command.request)?;
            serde_json::to_value(service.settle_media_generation(&request)?).map_err(Into::into)
        }
        MediaGenerationStorageRpcCommand::RequestMediaGenerationCancelCommand(command) => {
            let request: RequestMediaGenerationCancel = project_wire(command.request)?;
            serde_json::to_value(service.request_media_generation_cancel(&request)?)
                .map_err(Into::into)
        }
        MediaGenerationStorageRpcCommand::GetMediaGenerationCommand(command) => {
            let request = GetMediaGenerationOperation {
                operation_id: command.operation_id,
            };
            serde_json::to_value(service.get_media_generation(&request)?).map_err(Into::into)
        }
        MediaGenerationStorageRpcCommand::ListMediaGenerationCommand(command) => {
            let request: ListMediaGenerationOperations = project_wire(command.request)?;
            serde_json::to_value(service.list_media_generations(&request)?).map_err(Into::into)
        }
    }
}
