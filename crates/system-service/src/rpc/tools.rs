use super::wire::project_wire;
use crate::generated::storage_rpc::ToolsStorageRpcCommand;
use serde_json::Value;
use wanex_system_service::{
    BeginToolExecution, DeferToolExecution, FinishToolExecution, GetToolExecutionByCall,
    ListToolActivities, ListToolExecutionAttempts, ListToolExecutions,
    RequireToolExecutionRecovery, ResolveToolExecutionApproval, ResolveToolExecutionRecovery,
    SystemService, SystemServiceError,
};

pub(super) fn handle_tools_request(
    service: &SystemService,
    request: ToolsStorageRpcCommand,
) -> Result<Value, SystemServiceError> {
    match request {
        ToolsStorageRpcCommand::ResolveToolUserInputCommand(command) => {
            let request: wanex_system_service::ResolveToolUserInput =
                project_wire(command.request)?;
            serde_json::to_value(service.resolve_tool_user_input(&request)?).map_err(Into::into)
        }
        ToolsStorageRpcCommand::BeginToolExecutionCommand(command) => {
            let request: BeginToolExecution = project_wire(command.request)?;
            serde_json::to_value(service.begin_tool_execution(&request)?).map_err(Into::into)
        }
        ToolsStorageRpcCommand::DeferToolExecutionCommand(command) => {
            let request: DeferToolExecution = project_wire(command.request)?;
            serde_json::to_value(service.defer_tool_execution(&request)?).map_err(Into::into)
        }
        ToolsStorageRpcCommand::FinishToolExecutionCommand(command) => {
            let request: FinishToolExecution = project_wire(command.request)?;
            serde_json::to_value(service.finish_tool_execution(&request)?).map_err(Into::into)
        }
        ToolsStorageRpcCommand::RequireToolExecutionRecoveryCommand(command) => {
            let request: RequireToolExecutionRecovery = project_wire(command.request)?;
            serde_json::to_value(service.require_tool_execution_recovery(&request)?)
                .map_err(Into::into)
        }
        ToolsStorageRpcCommand::ResolveToolExecutionRecoveryCommand(command) => {
            let request: ResolveToolExecutionRecovery = project_wire(command.request)?;
            serde_json::to_value(service.resolve_tool_execution_recovery(&request)?)
                .map_err(Into::into)
        }
        ToolsStorageRpcCommand::ResolveToolExecutionApprovalCommand(command) => {
            let request: ResolveToolExecutionApproval = project_wire(command.request)?;
            serde_json::to_value(service.resolve_tool_execution_approval(&request)?)
                .map_err(Into::into)
        }
        ToolsStorageRpcCommand::GetToolExecutionCommand(command) => {
            serde_json::to_value(service.get_tool_execution(&command.execution_id)?)
                .map_err(Into::into)
        }
        ToolsStorageRpcCommand::GetToolExecutionByCallCommand(command) => {
            let request: GetToolExecutionByCall = project_wire(command.request)?;
            serde_json::to_value(service.get_tool_execution_by_call(&request)?).map_err(Into::into)
        }
        ToolsStorageRpcCommand::ListToolExecutionsCommand(command) => {
            let request: ListToolExecutions = project_wire(command.request)?;
            serde_json::to_value(service.list_tool_executions(&request)?).map_err(Into::into)
        }
        ToolsStorageRpcCommand::ListToolActivitiesCommand(command) => {
            let request: ListToolActivities = project_wire(command.request)?;
            serde_json::to_value(service.list_tool_activities(&request)?).map_err(Into::into)
        }
        ToolsStorageRpcCommand::ListToolExecutionAttemptsCommand(command) => {
            let request: ListToolExecutionAttempts = project_wire(command.request)?;
            serde_json::to_value(service.list_tool_execution_attempts(&request)?)
                .map_err(Into::into)
        }
    }
}
