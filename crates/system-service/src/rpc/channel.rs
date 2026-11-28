use super::wire::{encode_response, take_request};
use serde_json::{Map, Value};
use wanex_system_service::{SystemService, SystemServiceError};

pub(super) fn handle_channel_request(
    service: &SystemService,
    command: &str,
    mut body: Map<String, Value>,
) -> Result<String, SystemServiceError> {
    match command {
        "put-channel-binding" => {
            encode_response(service.put_channel_binding(&take_request(&mut body)?)?)
        }
        "list-channel-bindings" => {
            encode_response(service.list_channel_bindings(&take_request(&mut body)?)?)
        }
        "revoke-channel-binding" => {
            encode_response(service.revoke_channel_binding(&take_request(&mut body)?)?)
        }
        "ingest-channel-inbound-event" => {
            encode_response(service.ingest_channel_inbound_event(&take_request(&mut body)?)?)
        }
        "list-channel-inbound-events" => {
            encode_response(service.list_channel_inbound_events(&take_request(&mut body)?)?)
        }
        "update-channel-inbound-event-state" => {
            encode_response(service.update_channel_inbound_event_state(&take_request(&mut body)?)?)
        }
        "submit-channel-delivery" => {
            encode_response(service.submit_channel_delivery(&take_request(&mut body)?)?)
        }
        "complete-channel-delivery" => {
            encode_response(service.complete_channel_delivery(&take_request(&mut body)?)?)
        }
        "fail-channel-delivery" => {
            encode_response(service.fail_channel_delivery(&take_request(&mut body)?)?)
        }
        "project-channel-inbound-event" => {
            encode_response(service.project_channel_inbound_event(&take_request(&mut body)?)?)
        }
        "list-channel-projections" => {
            encode_response(service.list_channel_projections(&take_request(&mut body)?)?)
        }
        other => Err(SystemServiceError::Invariant(format!(
            "unhandled channel RPC command: {other}"
        ))),
    }
}
