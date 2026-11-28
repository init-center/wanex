use super::wire::{encode_response, take_request, take_str};
use serde_json::{Map, Value};
use wanex_system_service::{GetMediaGenerationOperation, SystemService, SystemServiceError};

pub(super) fn handle_media_generation_request(
    service: &SystemService,
    command: &str,
    mut body: Map<String, Value>,
) -> Result<String, SystemServiceError> {
    match command {
        "submit-media-generation" => {
            encode_response(service.submit_media_generation(&take_request(&mut body)?)?)
        }
        "begin-media-generation" => {
            encode_response(service.begin_media_generation(&take_request(&mut body)?)?)
        }
        "accept-media-generation" => {
            encode_response(service.accept_media_generation(&take_request(&mut body)?)?)
        }
        "suspend-media-generation" => {
            encode_response(service.suspend_media_generation(&take_request(&mut body)?)?)
        }
        "record-media-generation-outputs" => {
            encode_response(service.record_media_generation_outputs(&take_request(&mut body)?)?)
        }
        "complete-media-generation" => {
            encode_response(service.complete_media_generation(&take_request(&mut body)?)?)
        }
        "settle-media-generation" => {
            encode_response(service.settle_media_generation(&take_request(&mut body)?)?)
        }
        "request-media-generation-cancel" => {
            encode_response(service.request_media_generation_cancel(&take_request(&mut body)?)?)
        }
        "get-media-generation" => {
            let request = GetMediaGenerationOperation {
                operation_id: take_str(&mut body, "operation_id")?,
            };
            encode_response(service.get_media_generation(&request)?)
        }
        "list-media-generation" => {
            encode_response(service.list_media_generations(&take_request(&mut body)?)?)
        }
        other => Err(SystemServiceError::Invariant(format!(
            "unhandled media-generation RPC command: {other}"
        ))),
    }
}
