use super::wire::{encode_response, project_wire};
use crate::generated::storage_rpc::TeamStorageRpcCommand;
use wanex_system_service::{
    AdmitTeamMessage, FailTeamDeliveryMaterialization, ListTeamConversations, ListTeamDeliveries,
    ListTeamDiscussionRounds, ListTeamMessages, ListTeamParticipants, ListTeamRoutingDecisions,
    MaterializeTeamDelivery, ProjectTeamDeliveryOutcome, ProvisionTeamConversation,
    PutTeamConversation, PutTeamParticipant, ReadTeamConversationPage, RouteTeamMessage,
    SetTeamConversationLead, SystemService, SystemServiceError, UpdateTeamConversationState,
    UpdateTeamParticipantState,
};

pub(super) fn handle_team_request(
    service: &SystemService,
    request: TeamStorageRpcCommand,
) -> Result<String, SystemServiceError> {
    match request {
        TeamStorageRpcCommand::ProvisionTeamConversationCommand(command) => {
            let request: ProvisionTeamConversation = project_wire(command.request)?;
            encode_response(service.provision_team_conversation(&request)?)
        }
        TeamStorageRpcCommand::PutTeamConversationCommand(command) => {
            let request: PutTeamConversation = project_wire(command.request)?;
            encode_response(service.put_team_conversation(&request)?)
        }
        TeamStorageRpcCommand::GetTeamConversationCommand(command) => {
            encode_response(service.get_team_conversation(&command.conversation_id)?)
        }
        TeamStorageRpcCommand::ListTeamConversationsCommand(command) => {
            let request: ListTeamConversations = project_wire(command.request)?;
            encode_response(service.list_team_conversations(&request)?)
        }
        TeamStorageRpcCommand::UpdateTeamConversationStateCommand(command) => {
            let request: UpdateTeamConversationState = project_wire(command.request)?;
            encode_response(service.update_team_conversation_state(&request)?)
        }
        TeamStorageRpcCommand::SetTeamConversationLeadCommand(command) => {
            let request: SetTeamConversationLead = project_wire(command.request)?;
            encode_response(service.set_team_conversation_lead(&request)?)
        }
        TeamStorageRpcCommand::ProvisionTeamParticipantCommand(command) => {
            let request: PutTeamParticipant = project_wire(command.request)?;
            encode_response(service.provision_team_participant(&request)?)
        }
        TeamStorageRpcCommand::PutTeamParticipantCommand(command) => {
            let request: PutTeamParticipant = project_wire(command.request)?;
            encode_response(service.put_team_participant(&request)?)
        }
        TeamStorageRpcCommand::ListTeamParticipantsCommand(command) => {
            let request: ListTeamParticipants = project_wire(command.request)?;
            encode_response(service.list_team_participants(&request)?)
        }
        TeamStorageRpcCommand::UpdateTeamParticipantStateCommand(command) => {
            let request: UpdateTeamParticipantState = project_wire(command.request)?;
            encode_response(service.update_team_participant_state(&request)?)
        }
        TeamStorageRpcCommand::AdmitTeamMessageCommand(command) => {
            let request: AdmitTeamMessage = project_wire(command.request)?;
            encode_response(service.admit_team_message(&request)?)
        }
        TeamStorageRpcCommand::GetTeamMessageCommand(command) => {
            encode_response(service.get_team_message(&command.message_id)?)
        }
        TeamStorageRpcCommand::ListTeamMessagesCommand(command) => {
            let request: ListTeamMessages = project_wire(command.request)?;
            encode_response(service.list_team_messages(&request)?)
        }
        TeamStorageRpcCommand::RouteTeamMessageCommand(command) => {
            let request: RouteTeamMessage = project_wire(command.request)?;
            encode_response(service.route_team_message(&request)?)
        }
        TeamStorageRpcCommand::GetTeamRoutingDecisionByMessageCommand(command) => {
            encode_response(service.get_team_routing_decision_by_message(&command.message_id)?)
        }
        TeamStorageRpcCommand::ListTeamRoutingDecisionsCommand(command) => {
            let request: ListTeamRoutingDecisions = project_wire(command.request)?;
            encode_response(service.list_team_routing_decisions(&request)?)
        }
        TeamStorageRpcCommand::ListTeamDeliveriesCommand(command) => {
            let request: ListTeamDeliveries = project_wire(command.request)?;
            encode_response(service.list_team_deliveries(&request)?)
        }
        TeamStorageRpcCommand::GetTeamDiscussionRoundCommand(command) => {
            encode_response(service.get_team_discussion_round(&command.round_id)?)
        }
        TeamStorageRpcCommand::GetTeamDelegationOperationCommand(command) => {
            encode_response(service.get_team_delegation_operation(&command.operation_id)?)
        }
        TeamStorageRpcCommand::GetTeamDelegationOperationByToolExecutionCommand(command) => {
            encode_response(
                service
                    .get_team_delegation_operation_by_tool_execution(&command.tool_execution_id)?,
            )
        }
        TeamStorageRpcCommand::ListTeamDelegationTasksCommand(command) => {
            encode_response(service.list_team_delegation_tasks(&command.operation_id)?)
        }
        TeamStorageRpcCommand::ListTeamDiscussionRoundsCommand(command) => {
            let request: ListTeamDiscussionRounds = project_wire(command.request)?;
            encode_response(service.list_team_discussion_rounds(&request)?)
        }
        TeamStorageRpcCommand::ReadTeamConversationPageCommand(command) => {
            let request: ReadTeamConversationPage = project_wire(command.request)?;
            encode_response(service.read_team_conversation_page(&request)?)
        }
        TeamStorageRpcCommand::GetTeamDeliveryMaterializationContextCommand(command) => {
            encode_response(
                service.get_team_delivery_materialization_context(&command.delivery_id)?,
            )
        }
        TeamStorageRpcCommand::MaterializeTeamDeliveryCommand(command) => {
            let request: MaterializeTeamDelivery = project_wire(command.request)?;
            encode_response(service.materialize_team_delivery(&request)?)
        }
        TeamStorageRpcCommand::FailTeamDeliveryMaterializationCommand(command) => {
            let request: FailTeamDeliveryMaterialization = project_wire(command.request)?;
            encode_response(service.fail_team_delivery_materialization(&request)?)
        }
        TeamStorageRpcCommand::ProjectTeamDeliveryOutcomeCommand(command) => {
            let request: ProjectTeamDeliveryOutcome = project_wire(command.request)?;
            encode_response(service.project_team_delivery_outcome(&request)?)
        }
    }
}
