use super::wire::{encode_response, project_wire};
use crate::generated::storage_rpc::DelegationStorageRpcCommand;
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
) -> Result<String, SystemServiceError> {
    match request {
        DelegationStorageRpcCommand::PutDelegationGraphCommand(command) => {
            let request: PutDelegationGraph = project_wire(command.request)?;
            encode_response(service.put_delegation_graph(&request)?)
        }
        DelegationStorageRpcCommand::GetDelegationGraphCommand(command) => {
            encode_response(service.get_delegation_graph(&command.graph_id)?)
        }
        DelegationStorageRpcCommand::ListDelegationGraphsCommand(command) => {
            let request: ListDelegationGraphs = project_wire(command.request)?;
            encode_response(service.list_delegation_graphs(&request)?)
        }
        DelegationStorageRpcCommand::PutDelegationGraphNodeCommand(command) => {
            let request: PutDelegationGraphNode = project_wire(command.request)?;
            encode_response(service.put_delegation_graph_node(&request)?)
        }
        DelegationStorageRpcCommand::GetDelegationGraphNodeCommand(command) => {
            let request: GetDelegationGraphNode = project_wire(command.request)?;
            encode_response(service.get_delegation_graph_node(&request)?)
        }
        DelegationStorageRpcCommand::ListDelegationGraphNodesCommand(command) => {
            let request: ListDelegationGraphNodes = project_wire(command.request)?;
            encode_response(service.list_delegation_graph_nodes(&request)?)
        }
        DelegationStorageRpcCommand::PutDelegationGraphDependencyCommand(command) => {
            let request: PutDelegationGraphDependency = project_wire(command.request)?;
            encode_response(service.put_delegation_graph_dependency(&request)?)
        }
        DelegationStorageRpcCommand::ListDelegationGraphDependenciesCommand(command) => {
            let request: ListDelegationGraphDependencies = project_wire(command.request)?;
            encode_response(service.list_delegation_graph_dependencies(&request)?)
        }
        DelegationStorageRpcCommand::UpdateDelegationGraphStateCommand(command) => {
            let request: UpdateDelegationGraphState = project_wire(command.request)?;
            encode_response(service.update_delegation_graph_state(&request)?)
        }
        DelegationStorageRpcCommand::UpdateDelegationGraphNodeStateCommand(command) => {
            let request: UpdateDelegationGraphNodeState = project_wire(command.request)?;
            encode_response(service.update_delegation_graph_node_state(&request)?)
        }
        DelegationStorageRpcCommand::AttachDelegationGraphNodeJobCommand(command) => {
            let request: AttachDelegationGraphNodeJob = project_wire(command.request)?;
            encode_response(service.attach_delegation_graph_node_job(&request)?)
        }
        DelegationStorageRpcCommand::ListReadyDelegationGraphNodesCommand(command) => {
            let request: ListReadyDelegationGraphNodes = project_wire(command.request)?;
            encode_response(service.list_ready_delegation_graph_nodes(&request)?)
        }
        DelegationStorageRpcCommand::MaterializeReadyDelegationGraphNodeCommand(command) => {
            let request: MaterializeReadyDelegationGraphNode = project_wire(command.request)?;
            encode_response(service.materialize_ready_delegation_graph_node(&request)?)
        }
    }
}
