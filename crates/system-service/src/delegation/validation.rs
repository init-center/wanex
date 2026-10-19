use crate::{
    DelegationGraphNodeRecord, DelegationGraphRecord, MaterializeReadyDelegationGraphNode,
    PutDelegationGraph, PutDelegationGraphDependency, PutDelegationGraphNode, Result,
    SystemServiceError,
};

pub(super) fn validate_put_graph(request: &PutDelegationGraph) -> Result<()> {
    if request.principal_id.is_empty() {
        return Err(SystemServiceError::Invariant(
            "delegation graph principal_id must not be empty".to_string(),
        ));
    }
    if request.id.as_deref() == Some("") || request.idempotency_key.as_deref() == Some("") {
        return Err(SystemServiceError::Invariant(
            "delegation graph id/idempotency_key must not be empty".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn validate_put_node(request: &PutDelegationGraphNode) -> Result<()> {
    if request.graph_id.is_empty() || request.principal_id.is_empty() {
        return Err(SystemServiceError::Invariant(
            "delegation node graph_id/principal_id must not be empty".to_string(),
        ));
    }
    validate_node_kind(&request.kind)?;
    if request.id.as_deref() == Some("") || request.idempotency_key.as_deref() == Some("") {
        return Err(SystemServiceError::Invariant(
            "delegation node id/idempotency_key must not be empty".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn validate_put_dependency(request: &PutDelegationGraphDependency) -> Result<()> {
    if request.graph_id.is_empty()
        || request.from_node_id.is_empty()
        || request.to_node_id.is_empty()
    {
        return Err(SystemServiceError::Invariant(
            "delegation dependency graph/from/to ids must not be empty".to_string(),
        ));
    }
    if let Some(kind) = &request.kind {
        validate_dependency_kind(kind)?;
    }
    Ok(())
}

pub(super) fn validate_materialize_ready_node(
    request: &MaterializeReadyDelegationGraphNode,
) -> Result<()> {
    if request.graph_id.is_empty() || request.worker_id.is_empty() {
        return Err(SystemServiceError::Invariant(
            "delegation materialize graph_id/worker_id must not be empty".to_string(),
        ));
    }
    if request.node_id.as_deref() == Some("")
        || request.job_id.as_deref() == Some("")
        || request.job_idempotency_key.as_deref() == Some("")
    {
        return Err(SystemServiceError::Invariant(
            "delegation materialize node/job/idempotency ids must not be empty".to_string(),
        ));
    }
    if request.job_kind == crate::SchedulerJobKind::SessionTurn {
        return Err(SystemServiceError::Invariant(
            "delegation materialization cannot create an orphan session.turn job".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn validate_existing_graph(
    record: &DelegationGraphRecord,
    request: &PutDelegationGraph,
) -> Result<()> {
    let metadata_matches = match (&record.metadata, &request.metadata) {
        (None, None) => true,
        (Some(left), Some(right)) => left == right,
        _ => false,
    };
    if record.principal_id != request.principal_id
        || record.title != request.title
        || !metadata_matches
    {
        return Err(SystemServiceError::Invariant(format!(
            "delegation graph id already exists with different content: {}",
            record.id
        )));
    }
    Ok(())
}

pub(super) fn validate_existing_node(
    record: &DelegationGraphNodeRecord,
    request: &PutDelegationGraphNode,
) -> Result<()> {
    let metadata_matches = match (&record.metadata, &request.metadata) {
        (None, None) => true,
        (Some(left), Some(right)) => left == right,
        _ => false,
    };
    if record.graph_id != request.graph_id
        || record.kind != request.kind
        || record.principal_id != request.principal_id
        || record.payload != request.payload
        || !metadata_matches
    {
        return Err(SystemServiceError::Invariant(format!(
            "delegation node id already exists with different content: {}",
            record.id
        )));
    }
    Ok(())
}

fn validate_node_kind(kind: &str) -> Result<()> {
    if !matches!(
        kind,
        "agent_task" | "workspace_task" | "tool_task" | "aggregation"
    ) {
        return Err(SystemServiceError::Invariant(format!(
            "invalid delegation node kind: {kind}"
        )));
    }
    Ok(())
}

fn validate_dependency_kind(kind: &str) -> Result<()> {
    if !matches!(kind, "after_success" | "after_terminal") {
        return Err(SystemServiceError::Invariant(format!(
            "invalid delegation dependency kind: {kind}"
        )));
    }
    Ok(())
}

pub(super) fn validate_graph_state(state: &str) -> Result<()> {
    if !matches!(
        state,
        "open" | "running" | "succeeded" | "failed" | "cancelled"
    ) {
        return Err(SystemServiceError::Invariant(format!(
            "invalid delegation graph state: {state}"
        )));
    }
    Ok(())
}

pub(super) fn validate_optional_graph_state(state: Option<&str>) -> Result<()> {
    if let Some(state) = state {
        validate_graph_state(state)?;
    }
    Ok(())
}

pub(super) fn validate_node_state(state: &str) -> Result<()> {
    if !matches!(
        state,
        "pending" | "ready" | "running" | "succeeded" | "failed" | "cancelled" | "skipped"
    ) {
        return Err(SystemServiceError::Invariant(format!(
            "invalid delegation node state: {state}"
        )));
    }
    Ok(())
}

pub(super) fn validate_optional_node_state(state: Option<&str>) -> Result<()> {
    if let Some(state) = state {
        validate_node_state(state)?;
    }
    Ok(())
}

pub(super) fn validate_graph_transition(from: &str, to: &str) -> Result<()> {
    if graph_state_is_terminal(from) && from != to {
        return Err(SystemServiceError::Invariant(format!(
            "invalid delegation graph transition: {from}/{to}"
        )));
    }
    Ok(())
}

pub(super) fn validate_node_transition(from: &str, to: &str) -> Result<()> {
    if node_state_is_terminal(from) && from != to {
        return Err(SystemServiceError::Invariant(format!(
            "invalid delegation node transition: {from}/{to}"
        )));
    }
    Ok(())
}

pub(super) fn graph_state_is_terminal(state: &str) -> bool {
    matches!(state, "succeeded" | "failed" | "cancelled")
}

pub(super) fn node_state_is_terminal(state: &str) -> bool {
    matches!(state, "succeeded" | "failed" | "cancelled" | "skipped")
}
