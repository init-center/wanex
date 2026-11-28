use super::wire::{encode_response, project_wire};
use crate::generated::storage_rpc::ToolsStorageRpcCommand;
use wanex_system_service::{
    BeginToolExecution, DeferToolExecution, FinishToolExecution, GetToolExecutionByCall,
    ListToolActivities, ListToolExecutionAttempts, ListToolExecutions,
    RequireToolExecutionRecovery, ResolveToolExecutionApproval, ResolveToolExecutionRecovery,
    SystemService, SystemServiceError,
};

pub(super) fn handle_tools_request(
    service: &SystemService,
    request: ToolsStorageRpcCommand,
) -> Result<String, SystemServiceError> {
    match request {
        ToolsStorageRpcCommand::ResolveToolUserInputCommand(command) => {
            let request: wanex_system_service::ResolveToolUserInput =
                project_wire(command.request)?;
            encode_response(service.resolve_tool_user_input(&request)?)
        }
        ToolsStorageRpcCommand::BeginToolExecutionCommand(command) => {
            let request: BeginToolExecution = project_wire(command.request)?;
            encode_response(service.begin_tool_execution(&request)?)
        }
        ToolsStorageRpcCommand::DeferToolExecutionCommand(command) => {
            let request: DeferToolExecution = project_wire(command.request)?;
            encode_response(service.defer_tool_execution(&request)?)
        }
        ToolsStorageRpcCommand::FinishToolExecutionCommand(command) => {
            let request: FinishToolExecution = project_wire(command.request)?;
            encode_response(service.finish_tool_execution(&request)?)
        }
        ToolsStorageRpcCommand::RequireToolExecutionRecoveryCommand(command) => {
            let request: RequireToolExecutionRecovery = project_wire(command.request)?;
            encode_response(service.require_tool_execution_recovery(&request)?)
        }
        ToolsStorageRpcCommand::ResolveToolExecutionRecoveryCommand(command) => {
            let request: ResolveToolExecutionRecovery = project_wire(command.request)?;
            encode_response(service.resolve_tool_execution_recovery(&request)?)
        }
        ToolsStorageRpcCommand::ResolveToolExecutionApprovalCommand(command) => {
            let request: ResolveToolExecutionApproval = project_wire(command.request)?;
            encode_response(service.resolve_tool_execution_approval(&request)?)
        }
        ToolsStorageRpcCommand::GetToolExecutionCommand(command) => {
            encode_response(service.get_tool_execution(&command.execution_id)?)
        }
        ToolsStorageRpcCommand::GetToolExecutionByCallCommand(command) => {
            let request: GetToolExecutionByCall = project_wire(command.request)?;
            encode_response(service.get_tool_execution_by_call(&request)?)
        }
        ToolsStorageRpcCommand::ListToolExecutionsCommand(command) => {
            let request: ListToolExecutions = project_wire(command.request)?;
            encode_response(service.list_tool_executions(&request)?)
        }
        ToolsStorageRpcCommand::ListToolActivitiesCommand(command) => {
            let request: ListToolActivities = project_wire(command.request)?;
            encode_response(service.list_tool_activities(&request)?)
        }
        ToolsStorageRpcCommand::ListToolExecutionAttemptsCommand(command) => {
            let request: ListToolExecutionAttempts = project_wire(command.request)?;
            encode_response(service.list_tool_execution_attempts(&request)?)
        }
    }
}
