use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::{
    AttachDelegationGraphNodeJob, ListDelegationGraphDependencies, ListDelegationGraphNodes,
    ListDelegationGraphs, ListReadyDelegationGraphNodes, MaterializeReadyDelegationGraphNode,
    PutDelegationGraph, PutDelegationGraphDependency, PutDelegationGraphNode, SchedulerJobKind,
    SystemService, SystemServiceError, UpdateDelegationGraphNodeState, UpdateDelegationGraphState,
};

#[test]
fn persists_delegation_graph_topology_and_ready_nodes() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();

    let graph = service
        .put_delegation_graph(&PutDelegationGraph {
            id: None,
            principal_id: "controller_agent".to_string(),
            title: Some("Parallel coding plan".to_string()),
            metadata: Some(json!({ "source": "system-test" })),
            idempotency_key: Some("delegation-graph-key".to_string()),
        })
        .unwrap();
    let duplicate_graph = service
        .put_delegation_graph(&PutDelegationGraph {
            id: Some("ignored_graph_id".to_string()),
            principal_id: "controller_agent".to_string(),
            title: Some("Parallel coding plan".to_string()),
            metadata: Some(json!({ "source": "system-test" })),
            idempotency_key: Some("delegation-graph-key".to_string()),
        })
        .unwrap();
    assert_eq!(duplicate_graph.id, graph.id);
    assert_eq!(graph.state, "open");

    let source = service
        .put_delegation_graph_node(&PutDelegationGraphNode {
            id: None,
            graph_id: graph.id.clone(),
            kind: "agent_task".to_string(),
            principal_id: "agent_a".to_string(),
            payload: json!({ "prompt": "inspect runtime" }),
            metadata: None,
            idempotency_key: Some("delegation-node-source".to_string()),
        })
        .unwrap();
    let duplicate_source = service
        .put_delegation_graph_node(&PutDelegationGraphNode {
            id: Some("ignored_node_id".to_string()),
            graph_id: graph.id.clone(),
            kind: "agent_task".to_string(),
            principal_id: "agent_a".to_string(),
            payload: json!({ "prompt": "inspect runtime" }),
            metadata: None,
            idempotency_key: Some("delegation-node-source".to_string()),
        })
        .unwrap();
    assert_eq!(duplicate_source.id, source.id);
    let fetched_source = service
        .get_delegation_graph_node(&wanex_system_service::GetDelegationGraphNode {
            node_id: source.id.clone(),
        })
        .unwrap()
        .unwrap();
    assert_eq!(fetched_source.id, source.id);
    assert_eq!(fetched_source.graph_id, graph.id);
    assert_eq!(fetched_source.kind, "agent_task");
    let missing_node = service
        .get_delegation_graph_node(&wanex_system_service::GetDelegationGraphNode {
            node_id: "node_missing".to_string(),
        })
        .unwrap();
    assert!(missing_node.is_none());

    let target = service
        .put_delegation_graph_node(&PutDelegationGraphNode {
            id: Some("node_aggregate".to_string()),
            graph_id: graph.id.clone(),
            kind: "aggregation".to_string(),
            principal_id: "controller_agent".to_string(),
            payload: json!({ "mode": "merge_reports" }),
            metadata: Some(json!({ "lane": "summary" })),
            idempotency_key: None,
        })
        .unwrap();

    let dependency = service
        .put_delegation_graph_dependency(&PutDelegationGraphDependency {
            id: None,
            graph_id: graph.id.clone(),
            from_node_id: source.id.clone(),
            to_node_id: target.id.clone(),
            kind: None,
        })
        .unwrap();
    let duplicate_dependency = service
        .put_delegation_graph_dependency(&PutDelegationGraphDependency {
            id: Some("ignored_dependency_id".to_string()),
            graph_id: graph.id.clone(),
            from_node_id: source.id.clone(),
            to_node_id: target.id.clone(),
            kind: Some("after_success".to_string()),
        })
        .unwrap();
    assert_eq!(duplicate_dependency.id, dependency.id);

    let ready_before = service
        .list_ready_delegation_graph_nodes(&ListReadyDelegationGraphNodes {
            graph_id: graph.id.clone(),
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(
        ready_before
            .iter()
            .map(|node| node.id.as_str())
            .collect::<Vec<_>>(),
        vec![source.id.as_str()]
    );

    let attached = service
        .attach_delegation_graph_node_job(&AttachDelegationGraphNodeJob {
            node_id: source.id.clone(),
            scheduler_job_id: "job_delegation_source".to_string(),
        })
        .unwrap();
    assert_eq!(
        attached.scheduler_job_id.as_deref(),
        Some("job_delegation_source")
    );

    service
        .update_delegation_graph_state(&UpdateDelegationGraphState {
            graph_id: graph.id.clone(),
            state: "running".to_string(),
        })
        .unwrap();
    let running_source = service
        .update_delegation_graph_node_state(&UpdateDelegationGraphNodeState {
            node_id: source.id.clone(),
            state: "running".to_string(),
            scheduler_job_id: None,
            metadata: None,
        })
        .unwrap();
    assert!(running_source.started_at.is_some());
    let ready_while_running = service
        .list_ready_delegation_graph_nodes(&ListReadyDelegationGraphNodes {
            graph_id: graph.id.clone(),
            limit: Some(10),
        })
        .unwrap();
    assert!(ready_while_running.is_empty());

    let succeeded_source = service
        .update_delegation_graph_node_state(&UpdateDelegationGraphNodeState {
            node_id: source.id.clone(),
            state: "succeeded".to_string(),
            scheduler_job_id: None,
            metadata: Some(json!({ "result": "done" })),
        })
        .unwrap();
    assert!(succeeded_source.finished_at.is_some());
    assert_eq!(succeeded_source.metadata, Some(json!({ "result": "done" })));

    let ready_after = service
        .list_ready_delegation_graph_nodes(&ListReadyDelegationGraphNodes {
            graph_id: graph.id.clone(),
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(ready_after.len(), 1);
    assert_eq!(ready_after[0].id, target.id);

    let listed_graphs = service
        .list_delegation_graphs(&ListDelegationGraphs {
            principal_id: Some("controller_agent".to_string()),
            state: Some("running".to_string()),
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(listed_graphs.len(), 1);
    assert_eq!(listed_graphs[0].id, graph.id);

    let listed_nodes = service
        .list_delegation_graph_nodes(&ListDelegationGraphNodes {
            graph_id: graph.id.clone(),
            state: Some("succeeded".to_string()),
        })
        .unwrap();
    assert_eq!(listed_nodes.len(), 1);
    assert_eq!(listed_nodes[0].id, source.id);

    let listed_dependencies = service
        .list_delegation_graph_dependencies(&ListDelegationGraphDependencies {
            graph_id: graph.id.clone(),
        })
        .unwrap();
    assert_eq!(listed_dependencies.len(), 1);
    assert_eq!(listed_dependencies[0].kind, "after_success");

    let closed = service
        .update_delegation_graph_state(&UpdateDelegationGraphState {
            graph_id: graph.id.clone(),
            state: "succeeded".to_string(),
        })
        .unwrap();
    assert_eq!(closed.state, "succeeded");
    assert!(closed.closed_at.is_some());
}

#[test]
fn rejects_invalid_delegation_graph_dependencies() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let graph_a = service
        .put_delegation_graph(&PutDelegationGraph {
            id: Some("graph_a".to_string()),
            principal_id: "controller".to_string(),
            title: None,
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    let graph_b = service
        .put_delegation_graph(&PutDelegationGraph {
            id: Some("graph_b".to_string()),
            principal_id: "controller".to_string(),
            title: None,
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    let node_a = service
        .put_delegation_graph_node(&PutDelegationGraphNode {
            id: Some("node_a".to_string()),
            graph_id: graph_a.id.clone(),
            kind: "agent_task".to_string(),
            principal_id: "agent_a".to_string(),
            payload: json!({}),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    let node_b = service
        .put_delegation_graph_node(&PutDelegationGraphNode {
            id: Some("node_b".to_string()),
            graph_id: graph_b.id.clone(),
            kind: "agent_task".to_string(),
            principal_id: "agent_b".to_string(),
            payload: json!({}),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();

    let self_dependency = service
        .put_delegation_graph_dependency(&PutDelegationGraphDependency {
            id: None,
            graph_id: graph_a.id.clone(),
            from_node_id: node_a.id.clone(),
            to_node_id: node_a.id.clone(),
            kind: Some("after_success".to_string()),
        })
        .unwrap_err();
    assert!(matches!(self_dependency, SystemServiceError::Invariant(_)));

    let cross_graph_dependency = service
        .put_delegation_graph_dependency(&PutDelegationGraphDependency {
            id: None,
            graph_id: graph_a.id.clone(),
            from_node_id: node_a.id.clone(),
            to_node_id: node_b.id.clone(),
            kind: Some("after_success".to_string()),
        })
        .unwrap_err();
    assert!(matches!(
        cross_graph_dependency,
        SystemServiceError::Invariant(_)
    ));

    let invalid_kind = service
        .put_delegation_graph_dependency(&PutDelegationGraphDependency {
            id: None,
            graph_id: graph_a.id,
            from_node_id: node_a.id,
            to_node_id: node_b.id,
            kind: Some("after_unknown".to_string()),
        })
        .unwrap_err();
    assert!(matches!(invalid_kind, SystemServiceError::Invariant(_)));
}

#[test]
fn materializes_ready_delegation_graph_nodes_atomically() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let graph = service
        .put_delegation_graph(&PutDelegationGraph {
            id: Some("graph_materialize".to_string()),
            principal_id: "controller".to_string(),
            title: None,
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    let source = service
        .put_delegation_graph_node(&PutDelegationGraphNode {
            id: Some("node_materialize_source".to_string()),
            graph_id: graph.id.clone(),
            kind: "agent_task".to_string(),
            principal_id: "agent_a".to_string(),
            payload: json!({ "sessionId": "ses_a", "mode": "once" }),
            metadata: Some(json!({ "lane": "inspect" })),
            idempotency_key: None,
        })
        .unwrap();
    let target = service
        .put_delegation_graph_node(&PutDelegationGraphNode {
            id: Some("node_materialize_target".to_string()),
            graph_id: graph.id.clone(),
            kind: "workspace_task".to_string(),
            principal_id: "agent_b".to_string(),
            payload: json!({ "handlerId": "merge" }),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    service
        .put_delegation_graph_dependency(&PutDelegationGraphDependency {
            id: None,
            graph_id: graph.id.clone(),
            from_node_id: source.id.clone(),
            to_node_id: target.id.clone(),
            kind: Some("after_success".to_string()),
        })
        .unwrap();

    let first = service
        .materialize_ready_delegation_graph_node(&MaterializeReadyDelegationGraphNode {
            graph_id: graph.id.clone(),
            node_id: None,
            worker_id: "orchestrator_a".to_string(),
            job_id: Some("job_materialized_source".to_string()),
            job_kind: SchedulerJobKind::WorkspaceTask,
            job_payload: None,
            scheduled_at: None,
            not_before: None,
            priority: Some(5),
            max_attempts: Some(2),
            retry_policy: None,
            job_idempotency_key: None,
            budget_grant_id: None,
        })
        .unwrap()
        .expect("source node should materialize");
    assert_eq!(first.node.id, source.id);
    assert_eq!(first.node.state, "running");
    assert_eq!(
        first.node.scheduler_job_id.as_deref(),
        Some(first.job.id.as_str())
    );
    assert_eq!(first.job.id, "job_materialized_source");
    assert_eq!(first.job.kind, "workspace.task");
    assert_eq!(first.job.payload["delegationGraphId"], graph.id);
    assert_eq!(first.job.payload["delegationNodeId"], source.id);
    assert_eq!(first.job.payload["nodeKind"], "agent_task");
    assert_eq!(first.job.payload["payload"]["sessionId"], "ses_a");
    assert_eq!(
        first.node.metadata.as_ref().unwrap()["materializedBy"],
        "orchestrator_a"
    );

    let duplicate = service
        .materialize_ready_delegation_graph_node(&MaterializeReadyDelegationGraphNode {
            graph_id: graph.id.clone(),
            node_id: Some(source.id.clone()),
            worker_id: "orchestrator_b".to_string(),
            job_id: Some("job_duplicate_source".to_string()),
            job_kind: SchedulerJobKind::WorkspaceTask,
            job_payload: None,
            scheduled_at: None,
            not_before: None,
            priority: None,
            max_attempts: None,
            retry_policy: None,
            job_idempotency_key: None,
            budget_grant_id: None,
        })
        .unwrap();
    assert!(duplicate.is_none());

    let gated = service
        .materialize_ready_delegation_graph_node(&MaterializeReadyDelegationGraphNode {
            graph_id: graph.id.clone(),
            node_id: Some(target.id.clone()),
            worker_id: "orchestrator_a".to_string(),
            job_id: Some("job_materialized_target_early".to_string()),
            job_kind: SchedulerJobKind::WorkspaceTask,
            job_payload: None,
            scheduled_at: None,
            not_before: None,
            priority: None,
            max_attempts: None,
            retry_policy: None,
            job_idempotency_key: None,
            budget_grant_id: None,
        })
        .unwrap();
    assert!(gated.is_none());

    service
        .update_delegation_graph_node_state(&UpdateDelegationGraphNodeState {
            node_id: source.id,
            state: "succeeded".to_string(),
            scheduler_job_id: None,
            metadata: None,
        })
        .unwrap();
    let second = service
        .materialize_ready_delegation_graph_node(&MaterializeReadyDelegationGraphNode {
            graph_id: graph.id,
            node_id: Some(target.id.clone()),
            worker_id: "orchestrator_a".to_string(),
            job_id: Some("job_materialized_target".to_string()),
            job_kind: SchedulerJobKind::WorkspaceTask,
            job_payload: Some(json!({ "handlerId": "override" })),
            scheduled_at: None,
            not_before: None,
            priority: None,
            max_attempts: None,
            retry_policy: None,
            job_idempotency_key: Some("materialized-target-key".to_string()),
            budget_grant_id: None,
        })
        .unwrap()
        .expect("target node should materialize after source success");
    assert_eq!(second.node.id, target.id);
    assert_eq!(second.job.kind, "workspace.task");
    assert_eq!(second.job.payload["payload"]["handlerId"], "override");
}
