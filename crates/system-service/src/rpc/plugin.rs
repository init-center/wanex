use super::wire::{encode_response, take_request};
use serde_json::{Map, Value};
use wanex_system_service::{SystemService, SystemServiceError};

pub(super) fn handle_plugin_request(
    service: &SystemService,
    command: &str,
    mut body: Map<String, Value>,
) -> Result<String, SystemServiceError> {
    match command {
        "put-plugin-manifest" => {
            encode_response(service.put_plugin_manifest(&take_request(&mut body)?)?)
        }
        "get-plugin-manifest" => {
            encode_response(service.get_plugin_manifest(&take_request(&mut body)?)?)
        }
        "list-plugin-manifests" => {
            encode_response(service.list_plugin_manifests(&take_request(&mut body)?)?)
        }
        "put-plugin-install" => {
            encode_response(service.put_plugin_install(&take_request(&mut body)?)?)
        }
        "activate-plugin-install" => {
            encode_response(service.activate_plugin_install(&take_request(&mut body)?)?)
        }
        "get-plugin-install" => {
            encode_response(service.get_plugin_install(&take_request(&mut body)?)?)
        }
        "list-plugin-installs" => {
            encode_response(service.list_plugin_installs(&take_request(&mut body)?)?)
        }
        "update-plugin-install-state" => {
            encode_response(service.update_plugin_install_state(&take_request(&mut body)?)?)
        }
        "update-plugin-manifest-state" => {
            encode_response(service.update_plugin_manifest_state(&take_request(&mut body)?)?)
        }
        "get-plugin-action-execution-admission" => encode_response(
            service.get_plugin_action_execution_admission(&take_request(&mut body)?)?,
        ),
        "submit-plugin-action" => {
            encode_response(service.submit_plugin_action(&take_request(&mut body)?)?)
        }
        other => Err(SystemServiceError::Invariant(format!(
            "unhandled plugin RPC command: {other}"
        ))),
    }
}
