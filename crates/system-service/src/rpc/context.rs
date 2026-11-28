use super::wire::{encode_response, take_request};
use serde_json::{Map, Value};
use wanex_system_service::{SystemService, SystemServiceError};

pub(super) fn handle_context_request(
    service: &SystemService,
    command: &str,
    mut body: Map<String, Value>,
) -> Result<String, SystemServiceError> {
    match command {
        "begin-context-epoch" => {
            encode_response(service.begin_context_epoch(&take_request(&mut body)?)?)
        }
        "mark-context-epoch-dispatched" => {
            encode_response(service.mark_context_epoch_dispatched(&take_request(&mut body)?)?)
        }
        "mark-context-epoch-output-observed" => {
            encode_response(service.mark_context_epoch_output_observed(&take_request(&mut body)?)?)
        }
        "finish-context-epoch-generation" => {
            encode_response(service.finish_context_epoch_generation(&take_request(&mut body)?)?)
        }
        "activate-context-epoch" => {
            encode_response(service.activate_context_epoch(&take_request(&mut body)?)?)
        }
        "prune-context-epochs" => {
            encode_response(service.prune_context_epochs(&take_request(&mut body)?)?)
        }
        "list-context-epochs" => {
            encode_response(service.list_context_epochs(&take_request(&mut body)?)?)
        }
        "get-active-context-epoch" => {
            encode_response(service.get_active_context_epoch(&take_request(&mut body)?)?)
        }
        other => Err(SystemServiceError::Invariant(format!(
            "unhandled context RPC command: {other}"
        ))),
    }
}
