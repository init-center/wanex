use super::wire::project_wire;
use crate::generated::storage_rpc::TeamStorageRpcCommand;
use serde_json::Value;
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
) -> Result<Value, SystemServiceError> {
    match request {
        TeamStorageRpcCommand::ProvisionTeamConversationCommand(command) => {
            let request: ProvisionTeamConversation = project_wire(command.request)?;
            serde_json::to_value(service.provision_team_conversation(&request)?).map_err(Into::into)
        }
        TeamStorageRpcCommand::PutTeamConversationCommand(command) => {
            let request: PutTeamConversation = project_wire(command.request)?;
            serde_json::to_value(service.put_team_conversation(&request)?).map_err(Into::into)
        }
        TeamStorageRpcCommand::GetTeamConversationCommand(command) => {
            serde_json::to_value(service.get_team_conversation(&command.conversation_id)?)
                .map_err(Into::into)
        }
        TeamStorageRpcCommand::ListTeamConversationsCommand(command) => {
            let request: ListTeamConversations = project_wire(command.request)?;
            serde_json::to_value(service.list_team_conversations(&request)?).map_err(Into::into)
        }
        TeamStorageRpcCommand::UpdateTeamConversationStateCommand(command) => {
            let request: UpdateTeamConversationState = project_wire(command.request)?;
            serde_json::to_value(service.update_team_conversation_state(&request)?)
                .map_err(Into::into)
        }
        TeamStorageRpcCommand::SetTeamConversationLeadCommand(command) => {
            let request: SetTeamConversationLead = project_wire(command.request)?;
            serde_json::to_value(service.set_team_conversation_lead(&request)?).map_err(Into::into)
        }
        TeamStorageRpcCommand::ProvisionTeamParticipantCommand(command) => {
            let request: PutTeamParticipant = project_wire(command.request)?;
            serde_json::to_value(service.provision_team_participant(&request)?).map_err(Into::into)
        }
        TeamStorageRpcCommand::PutTeamParticipantCommand(command) => {
            let request: PutTeamParticipant = project_wire(command.request)?;
            serde_json::to_value(service.put_team_participant(&request)?).map_err(Into::into)
        }
        TeamStorageRpcCommand::ListTeamParticipantsCommand(command) => {
            let request: ListTeamParticipants = project_wire(command.request)?;
            serde_json::to_value(service.list_team_participants(&request)?).map_err(Into::into)
        }
        TeamStorageRpcCommand::UpdateTeamParticipantStateCommand(command) => {
            let request: UpdateTeamParticipantState = project_wire(command.request)?;
            serde_json::to_value(service.update_team_participant_state(&request)?)
                .map_err(Into::into)
        }
        TeamStorageRpcCommand::AdmitTeamMessageCommand(command) => {
            let request: AdmitTeamMessage = project_wire(command.request)?;
            serde_json::to_value(service.admit_team_message(&request)?).map_err(Into::into)
        }
        TeamStorageRpcCommand::GetTeamMessageCommand(command) => {
            serde_json::to_value(service.get_team_message(&command.message_id)?).map_err(Into::into)
        }
        TeamStorageRpcCommand::ListTeamMessagesCommand(command) => {
            let request: ListTeamMessages = project_wire(command.request)?;
            serde_json::to_value(service.list_team_messages(&request)?).map_err(Into::into)
        }
        TeamStorageRpcCommand::RouteTeamMessageCommand(command) => {
            let request: RouteTeamMessage = project_wire(command.request)?;
            serde_json::to_value(service.route_team_message(&request)?).map_err(Into::into)
        }
        TeamStorageRpcCommand::GetTeamRoutingDecisionByMessageCommand(command) => {
            serde_json::to_value(service.get_team_routing_decision_by_message(&command.message_id)?)
                .map_err(Into::into)
        }
        TeamStorageRpcCommand::ListTeamRoutingDecisionsCommand(command) => {
            let request: ListTeamRoutingDecisions = project_wire(command.request)?;
            serde_json::to_value(service.list_team_routing_decisions(&request)?).map_err(Into::into)
        }
        TeamStorageRpcCommand::ListTeamDeliveriesCommand(command) => {
            let request: ListTeamDeliveries = project_wire(command.request)?;
            serde_json::to_value(service.list_team_deliveries(&request)?).map_err(Into::into)
        }
        TeamStorageRpcCommand::GetTeamDiscussionRoundCommand(command) => {
            serde_json::to_value(service.get_team_discussion_round(&command.round_id)?)
                .map_err(Into::into)
        }
        TeamStorageRpcCommand::GetTeamDelegationOperationCommand(command) => {
            serde_json::to_value(service.get_team_delegation_operation(&command.operation_id)?)
                .map_err(Into::into)
        }
        TeamStorageRpcCommand::GetTeamDelegationOperationByToolExecutionCommand(command) => {
            serde_json::to_value(
                service
                    .get_team_delegation_operation_by_tool_execution(&command.tool_execution_id)?,
            )
            .map_err(Into::into)
        }
        TeamStorageRpcCommand::ListTeamDelegationTasksCommand(command) => {
            serde_json::to_value(service.list_team_delegation_tasks(&command.operation_id)?)
                .map_err(Into::into)
        }
        TeamStorageRpcCommand::ListTeamDiscussionRoundsCommand(command) => {
            let request: ListTeamDiscussionRounds = project_wire(command.request)?;
            serde_json::to_value(service.list_team_discussion_rounds(&request)?).map_err(Into::into)
        }
        TeamStorageRpcCommand::ReadTeamConversationPageCommand(command) => {
            let request: ReadTeamConversationPage = project_wire(command.request)?;
            serde_json::to_value(service.read_team_conversation_page(&request)?).map_err(Into::into)
        }
        TeamStorageRpcCommand::GetTeamDeliveryMaterializationContextCommand(command) => {
            serde_json::to_value(
                service.get_team_delivery_materialization_context(&command.delivery_id)?,
            )
            .map_err(Into::into)
        }
        TeamStorageRpcCommand::MaterializeTeamDeliveryCommand(command) => {
            let request: MaterializeTeamDelivery = project_wire(command.request)?;
            serde_json::to_value(service.materialize_team_delivery(&request)?).map_err(Into::into)
        }
        TeamStorageRpcCommand::FailTeamDeliveryMaterializationCommand(command) => {
            let request: FailTeamDeliveryMaterialization = project_wire(command.request)?;
            serde_json::to_value(service.fail_team_delivery_materialization(&request)?)
                .map_err(Into::into)
        }
        TeamStorageRpcCommand::ProjectTeamDeliveryOutcomeCommand(command) => {
            let request: ProjectTeamDeliveryOutcome = project_wire(command.request)?;
            serde_json::to_value(service.project_team_delivery_outcome(&request)?)
                .map_err(Into::into)
        }
    }
}
