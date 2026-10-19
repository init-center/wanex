use super::wire::project_wire;
use crate::generated::storage_rpc::DelegationStorageRpcCommand;
use serde_json::Value;
use wanex_system_service::{
    AttachDelegationGraphNodeJob, GetDelegationGraphNode, ListDelegationGraphDependencies,
    ListDelegationGraphNodes, ListDelegationGraphs, ListReadyDelegationGraphNodes,
    MaterializeReadyDelegationGraphNode, PutDelegationGraph, PutDelegationGraphDependency,
    PutDelegationGraphNode, SystemService, SystemServiceError, UpdateDelegationGraphNodeState,
    UpdateDelegationGraphState,
};

pub(super) fn handle_delegation_request(
    service: &SystemService,
    request: DelegationStorageRpcCommand,
) -> Result<Value, SystemServiceError> {
    match request {
        DelegationStorageRpcCommand::PutDelegationGraphCommand(command) => {
            let request: PutDelegationGraph = project_wire(command.request)?;
            serde_json::to_value(service.put_delegation_graph(&request)?).map_err(Into::into)
        }
        DelegationStorageRpcCommand::GetDelegationGraphCommand(command) => {
            serde_json::to_value(service.get_delegation_graph(&command.graph_id)?)
                .map_err(Into::into)
        }
        DelegationStorageRpcCommand::ListDelegationGraphsCommand(command) => {
            let request: ListDelegationGraphs = project_wire(command.request)?;
            serde_json::to_value(service.list_delegation_graphs(&request)?).map_err(Into::into)
        }
        DelegationStorageRpcCommand::PutDelegationGraphNodeCommand(command) => {
            let request: PutDelegationGraphNode = project_wire(command.request)?;
            serde_json::to_value(service.put_delegation_graph_node(&request)?).map_err(Into::into)
        }
        DelegationStorageRpcCommand::GetDelegationGraphNodeCommand(command) => {
            let request: GetDelegationGraphNode = project_wire(command.request)?;
            serde_json::to_value(service.get_delegation_graph_node(&request)?).map_err(Into::into)
        }
        DelegationStorageRpcCommand::ListDelegationGraphNodesCommand(command) => {
            let request: ListDelegationGraphNodes = project_wire(command.request)?;
            serde_json::to_value(service.list_delegation_graph_nodes(&request)?).map_err(Into::into)
        }
        DelegationStorageRpcCommand::PutDelegationGraphDependencyCommand(command) => {
            let request: PutDelegationGraphDependency = project_wire(command.request)?;
            serde_json::to_value(service.put_delegation_graph_dependency(&request)?)
                .map_err(Into::into)
        }
        DelegationStorageRpcCommand::ListDelegationGraphDependenciesCommand(command) => {
            let request: ListDelegationGraphDependencies = project_wire(command.request)?;
            serde_json::to_value(service.list_delegation_graph_dependencies(&request)?)
                .map_err(Into::into)
        }
        DelegationStorageRpcCommand::UpdateDelegationGraphStateCommand(command) => {
            let request: UpdateDelegationGraphState = project_wire(command.request)?;
            serde_json::to_value(service.update_delegation_graph_state(&request)?)
                .map_err(Into::into)
        }
        DelegationStorageRpcCommand::UpdateDelegationGraphNodeStateCommand(command) => {
            let request: UpdateDelegationGraphNodeState = project_wire(command.request)?;
            serde_json::to_value(service.update_delegation_graph_node_state(&request)?)
                .map_err(Into::into)
        }
        DelegationStorageRpcCommand::AttachDelegationGraphNodeJobCommand(command) => {
            let request: AttachDelegationGraphNodeJob = project_wire(command.request)?;
            serde_json::to_value(service.attach_delegation_graph_node_job(&request)?)
                .map_err(Into::into)
        }
        DelegationStorageRpcCommand::ListReadyDelegationGraphNodesCommand(command) => {
            let request: ListReadyDelegationGraphNodes = project_wire(command.request)?;
            serde_json::to_value(service.list_ready_delegation_graph_nodes(&request)?)
                .map_err(Into::into)
        }
        DelegationStorageRpcCommand::MaterializeReadyDelegationGraphNodeCommand(command) => {
            let request: MaterializeReadyDelegationGraphNode = project_wire(command.request)?;
            serde_json::to_value(service.materialize_ready_delegation_graph_node(&request)?)
                .map_err(Into::into)
        }
    }
}
