use super::wire::{encode_response, take_request, take_str};
use serde_json::{Map, Value};
use wanex_system_service::{SystemService, SystemServiceError};

pub(super) fn handle_team_request(
    service: &SystemService,
    command: &str,
    mut body: Map<String, Value>,
) -> Result<String, SystemServiceError> {
    match command {
        "provision-team-conversation" => {
            encode_response(service.provision_team_conversation(&take_request(&mut body)?)?)
        }
        "put-team-conversation" => {
            encode_response(service.put_team_conversation(&take_request(&mut body)?)?)
        }
        "get-team-conversation" => encode_response(
            service.get_team_conversation(&take_str(&mut body, "conversation_id")?)?,
        ),
        "list-team-conversations" => {
            encode_response(service.list_team_conversations(&take_request(&mut body)?)?)
        }
        "update-team-conversation-state" => {
            encode_response(service.update_team_conversation_state(&take_request(&mut body)?)?)
        }
        "set-team-conversation-lead" => {
            encode_response(service.set_team_conversation_lead(&take_request(&mut body)?)?)
        }
        "provision-team-participant" => {
            encode_response(service.provision_team_participant(&take_request(&mut body)?)?)
        }
        "put-team-participant" => {
            encode_response(service.put_team_participant(&take_request(&mut body)?)?)
        }
        "list-team-participants" => {
            encode_response(service.list_team_participants(&take_request(&mut body)?)?)
        }
        "update-team-participant-state" => {
            encode_response(service.update_team_participant_state(&take_request(&mut body)?)?)
        }
        "admit-team-message" => {
            encode_response(service.admit_team_message(&take_request(&mut body)?)?)
        }
        "get-team-message" => {
            encode_response(service.get_team_message(&take_str(&mut body, "message_id")?)?)
        }
        "list-team-messages" => {
            encode_response(service.list_team_messages(&take_request(&mut body)?)?)
        }
        "route-team-message" => {
            encode_response(service.route_team_message(&take_request(&mut body)?)?)
        }
        "get-team-routing-decision-by-message" => encode_response(
            service.get_team_routing_decision_by_message(&take_str(&mut body, "message_id")?)?,
        ),
        "list-team-routing-decisions" => {
            encode_response(service.list_team_routing_decisions(&take_request(&mut body)?)?)
        }
        "list-team-deliveries" => {
            encode_response(service.list_team_deliveries(&take_request(&mut body)?)?)
        }
        "get-team-discussion-round" => {
            encode_response(service.get_team_discussion_round(&take_str(&mut body, "round_id")?)?)
        }
        "get-team-delegation-operation" => encode_response(
            service.get_team_delegation_operation(&take_str(&mut body, "operation_id")?)?,
        ),
        "get-team-delegation-operation-by-tool-execution" => encode_response(
            service.get_team_delegation_operation_by_tool_execution(&take_str(
                &mut body,
                "tool_execution_id",
            )?)?,
        ),
        "list-team-delegation-tasks" => encode_response(
            service.list_team_delegation_tasks(&take_str(&mut body, "operation_id")?)?,
        ),
        "list-team-discussion-rounds" => {
            encode_response(service.list_team_discussion_rounds(&take_request(&mut body)?)?)
        }
        "read-team-conversation-page" => {
            encode_response(service.read_team_conversation_page(&take_request(&mut body)?)?)
        }
        "get-team-delivery-materialization-context" => encode_response(
            service
                .get_team_delivery_materialization_context(&take_str(&mut body, "delivery_id")?)?,
        ),
        "materialize-team-delivery" => {
            encode_response(service.materialize_team_delivery(&take_request(&mut body)?)?)
        }
        "fail-team-delivery-materialization" => {
            encode_response(service.fail_team_delivery_materialization(&take_request(&mut body)?)?)
        }
        "project-team-delivery-outcome" => {
            encode_response(service.project_team_delivery_outcome(&take_request(&mut body)?)?)
        }
        other => Err(SystemServiceError::Invariant(format!(
            "unhandled team RPC command: {other}"
        ))),
    }
}
