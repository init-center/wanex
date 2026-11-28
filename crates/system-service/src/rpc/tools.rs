use super::wire::{encode_response, take_request, take_str};
use serde_json::{Map, Value};
use wanex_system_service::{SystemService, SystemServiceError};

pub(super) fn handle_tools_request(
    service: &SystemService,
    command: &str,
    mut body: Map<String, Value>,
) -> Result<String, SystemServiceError> {
    match command {
        "resolve-tool-user-input" => {
            encode_response(service.resolve_tool_user_input(&take_request(&mut body)?)?)
        }
        "begin-tool-execution" => {
            encode_response(service.begin_tool_execution(&take_request(&mut body)?)?)
        }
        "defer-tool-execution" => {
            encode_response(service.defer_tool_execution(&take_request(&mut body)?)?)
        }
        "finish-tool-execution" => {
            encode_response(service.finish_tool_execution(&take_request(&mut body)?)?)
        }
        "require-tool-execution-recovery" => {
            encode_response(service.require_tool_execution_recovery(&take_request(&mut body)?)?)
        }
        "resolve-tool-execution-recovery" => {
            encode_response(service.resolve_tool_execution_recovery(&take_request(&mut body)?)?)
        }
        "resolve-tool-execution-approval" => {
            encode_response(service.resolve_tool_execution_approval(&take_request(&mut body)?)?)
        }
        "get-tool-execution" => {
            encode_response(service.get_tool_execution(&take_str(&mut body, "execution_id")?)?)
        }
        "get-tool-execution-by-call" => {
            encode_response(service.get_tool_execution_by_call(&take_request(&mut body)?)?)
        }
        "list-tool-executions" => {
            encode_response(service.list_tool_executions(&take_request(&mut body)?)?)
        }
        "list-tool-activities" => {
            encode_response(service.list_tool_activities(&take_request(&mut body)?)?)
        }
        "list-tool-execution-attempts" => {
            encode_response(service.list_tool_execution_attempts(&take_request(&mut body)?)?)
        }
        other => Err(SystemServiceError::Invariant(format!(
            "unhandled tools RPC command: {other}"
        ))),
    }
}
