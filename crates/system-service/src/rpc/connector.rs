use super::wire::{encode_response, take_request};
use serde_json::{Map, Value};
use wanex_system_service::{SystemService, SystemServiceError};

pub(super) fn handle_connector_request(
    service: &SystemService,
    command: &str,
    mut body: Map<String, Value>,
) -> Result<String, SystemServiceError> {
    match command {
        "put-connector-registration" => {
            encode_response(service.put_connector_registration(&take_request(&mut body)?)?)
        }
        "list-connector-registrations" => {
            encode_response(service.list_connector_registrations(&take_request(&mut body)?)?)
        }
        "update-connector-registration-state" => {
            encode_response(service.update_connector_registration_state(&take_request(&mut body)?)?)
        }
        "put-connector-credential" => {
            encode_response(service.put_connector_credential(&take_request(&mut body)?)?)
        }
        "list-connector-credentials" => {
            encode_response(service.list_connector_credentials(&take_request(&mut body)?)?)
        }
        "revoke-connector-credential" => {
            encode_response(service.revoke_connector_credential(&take_request(&mut body)?)?)
        }
        "start-connector-session" => {
            encode_response(service.start_connector_session(&take_request(&mut body)?)?)
        }
        "heartbeat-connector-session" => {
            encode_response(service.heartbeat_connector_session(&take_request(&mut body)?)?)
        }
        "finish-connector-session" => {
            encode_response(service.finish_connector_session(&take_request(&mut body)?)?)
        }
        "list-connector-sessions" => {
            encode_response(service.list_connector_sessions(&take_request(&mut body)?)?)
        }
        other => Err(SystemServiceError::Invariant(format!(
            "unhandled connector RPC command: {other}"
        ))),
    }
}
