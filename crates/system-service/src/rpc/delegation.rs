use super::wire::{encode_response, take_request, take_str};
use serde_json::{Map, Value};
use wanex_system_service::{SystemService, SystemServiceError};

pub(super) fn handle_delegation_request(
    service: &SystemService,
    command: &str,
    mut body: Map<String, Value>,
) -> Result<String, SystemServiceError> {
    match command {
        "put-delegation-graph" => {
            encode_response(service.put_delegation_graph(&take_request(&mut body)?)?)
        }
        "get-delegation-graph" => {
            encode_response(service.get_delegation_graph(&take_str(&mut body, "graph_id")?)?)
        }
        "list-delegation-graphs" => {
            encode_response(service.list_delegation_graphs(&take_request(&mut body)?)?)
        }
        "put-delegation-graph-node" => {
            encode_response(service.put_delegation_graph_node(&take_request(&mut body)?)?)
        }
        "get-delegation-graph-node" => {
            encode_response(service.get_delegation_graph_node(&take_request(&mut body)?)?)
        }
        "list-delegation-graph-nodes" => {
            encode_response(service.list_delegation_graph_nodes(&take_request(&mut body)?)?)
        }
        "put-delegation-graph-dependency" => {
            encode_response(service.put_delegation_graph_dependency(&take_request(&mut body)?)?)
        }
        "list-delegation-graph-dependencies" => {
            encode_response(service.list_delegation_graph_dependencies(&take_request(&mut body)?)?)
        }
        "update-delegation-graph-state" => {
            encode_response(service.update_delegation_graph_state(&take_request(&mut body)?)?)
        }
        "update-delegation-graph-node-state" => {
            encode_response(service.update_delegation_graph_node_state(&take_request(&mut body)?)?)
        }
        "attach-delegation-graph-node-job" => {
            encode_response(service.attach_delegation_graph_node_job(&take_request(&mut body)?)?)
        }
        "list-ready-delegation-graph-nodes" => {
            encode_response(service.list_ready_delegation_graph_nodes(&take_request(&mut body)?)?)
        }
        "materialize-ready-delegation-graph-node" => encode_response(
            service.materialize_ready_delegation_graph_node(&take_request(&mut body)?)?,
        ),
        other => Err(SystemServiceError::Invariant(format!(
            "unhandled delegation RPC command: {other}"
        ))),
    }
}
