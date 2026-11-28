use super::wire::{encode_response, take_request, take_str};
use serde_json::{Map, Value};
use wanex_system_service::{SystemService, SystemServiceError};

pub(super) fn handle_plan_request(
    service: &SystemService,
    command: &str,
    mut body: Map<String, Value>,
) -> Result<String, SystemServiceError> {
    match command {
        "create-plan-proposal" => {
            encode_response(service.create_plan_proposal(&take_request(&mut body)?)?)
        }
        "get-plan-proposal" => {
            encode_response(service.get_plan_proposal(&take_str(&mut body, "proposal_id")?)?)
        }
        "list-plan-proposals" => {
            encode_response(service.list_plan_proposals(&take_request(&mut body)?)?)
        }
        "record-plan-proposal-operation" => {
            encode_response(service.record_plan_proposal_operation(&take_request(&mut body)?)?)
        }
        "execute-approved-plan" => {
            encode_response(service.execute_approved_plan(&take_request(&mut body)?)?)
        }
        "list-plan-proposal-operations" => {
            encode_response(service.list_plan_proposal_operations(&take_request(&mut body)?)?)
        }
        other => Err(SystemServiceError::Invariant(format!(
            "unhandled plan RPC command: {other}"
        ))),
    }
}
