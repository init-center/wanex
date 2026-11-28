use super::wire::{encode_response, project_wire};
use crate::generated::storage_rpc::MediaGenerationStorageRpcCommand;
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
) -> Result<String, SystemServiceError> {
    match request {
        MediaGenerationStorageRpcCommand::SubmitMediaGenerationCommand(command) => {
            let request: SubmitMediaGenerationOperation = project_wire(command.request)?;
            encode_response(service.submit_media_generation(&request)?)
        }
        MediaGenerationStorageRpcCommand::BeginMediaGenerationCommand(command) => {
            let request: BeginMediaGenerationOperation = project_wire(command.request)?;
            encode_response(service.begin_media_generation(&request)?)
        }
        MediaGenerationStorageRpcCommand::AcceptMediaGenerationCommand(command) => {
            let request: AcceptMediaGenerationOperation = project_wire(command.request)?;
            encode_response(service.accept_media_generation(&request)?)
        }
        MediaGenerationStorageRpcCommand::SuspendMediaGenerationCommand(command) => {
            let request: SuspendMediaGenerationOperation = project_wire(command.request)?;
            encode_response(service.suspend_media_generation(&request)?)
        }
        MediaGenerationStorageRpcCommand::RecordMediaGenerationOutputsCommand(command) => {
            let request: RecordMediaGenerationOutputs = project_wire(command.request)?;
            encode_response(service.record_media_generation_outputs(&request)?)
        }
        MediaGenerationStorageRpcCommand::CompleteMediaGenerationCommand(command) => {
            let request: CompleteMediaGenerationOperation = project_wire(command.request)?;
            encode_response(service.complete_media_generation(&request)?)
        }
        MediaGenerationStorageRpcCommand::SettleMediaGenerationCommand(command) => {
            let request: SettleMediaGenerationOperation = project_wire(command.request)?;
            encode_response(service.settle_media_generation(&request)?)
        }
        MediaGenerationStorageRpcCommand::RequestMediaGenerationCancelCommand(command) => {
            let request: RequestMediaGenerationCancel = project_wire(command.request)?;
            encode_response(service.request_media_generation_cancel(&request)?)
        }
        MediaGenerationStorageRpcCommand::GetMediaGenerationCommand(command) => {
            let request = GetMediaGenerationOperation {
                operation_id: command.operation_id,
            };
            encode_response(service.get_media_generation(&request)?)
        }
        MediaGenerationStorageRpcCommand::ListMediaGenerationCommand(command) => {
            let request: ListMediaGenerationOperations = project_wire(command.request)?;
            encode_response(service.list_media_generations(&request)?)
        }
    }
}
