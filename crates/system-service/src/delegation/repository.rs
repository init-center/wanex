use crate::{
    event_store::append_event_tx,
    rows::{
        row_to_delegation_graph, row_to_delegation_graph_dependency, row_to_delegation_graph_node,
    },
    DelegationGraphDependencyRecord, DelegationGraphNodeRecord, DelegationGraphRecord, EventScope,
    Result,
};
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

pub(super) const GRAPH_SELECT: &str = "SELECT
    id, principal_id, title, state, metadata_json,
    created_at, updated_at, closed_at
 FROM delegation_graph";

pub(super) const NODE_SELECT: &str = "SELECT
    id, graph_id, kind, principal_id, state, payload_json,
    scheduler_job_id, metadata_json, created_at, updated_at,
    started_at, finished_at
 FROM delegation_graph_node";

pub(super) const DEPENDENCY_SELECT: &str = "SELECT
    id, graph_id, from_node_id, to_node_id, kind, created_at
 FROM delegation_graph_dependency";

pub(crate) fn get_graph_tx(
    tx: &rusqlite::Transaction<'_>,
    graph_id: &str,
) -> Result<Option<DelegationGraphRecord>> {
    tx.query_row(
        &format!("{GRAPH_SELECT} WHERE id = ?"),
        params![graph_id],
        row_to_delegation_graph,
    )
    .optional()
    .map_err(Into::into)
}

pub(crate) fn get_node_tx(
    tx: &rusqlite::Transaction<'_>,
    node_id: &str,
) -> Result<Option<DelegationGraphNodeRecord>> {
    tx.query_row(
        &format!("{NODE_SELECT} WHERE id = ?"),
        params![node_id],
        row_to_delegation_graph_node,
    )
    .optional()
    .map_err(Into::into)
}

pub(crate) fn get_dependency_tx(
    tx: &rusqlite::Transaction<'_>,
    dependency_id: &str,
) -> Result<DelegationGraphDependencyRecord> {
    tx.query_row(
        &format!("{DEPENDENCY_SELECT} WHERE id = ?"),
        params![dependency_id],
        row_to_delegation_graph_dependency,
    )
    .map_err(Into::into)
}

pub(super) fn collect_graphs(
    rows: impl Iterator<Item = rusqlite::Result<DelegationGraphRecord>>,
) -> Result<Vec<DelegationGraphRecord>> {
    let mut records = Vec::new();
    for row in rows {
        records.push(row?);
    }
    Ok(records)
}

pub(super) fn collect_nodes(
    rows: impl Iterator<Item = rusqlite::Result<DelegationGraphNodeRecord>>,
) -> Result<Vec<DelegationGraphNodeRecord>> {
    let mut records = Vec::new();
    for row in rows {
        records.push(row?);
    }
    Ok(records)
}

pub(super) fn collect_dependencies(
    rows: impl Iterator<Item = rusqlite::Result<DelegationGraphDependencyRecord>>,
) -> Result<Vec<DelegationGraphDependencyRecord>> {
    let mut records = Vec::new();
    for row in rows {
        records.push(row?);
    }
    Ok(records)
}

pub(crate) fn append_delegation_event_tx(
    tx: &rusqlite::Transaction<'_>,
    event_type: &str,
    payload: &serde_json::Value,
    occurred_at: i64,
) -> Result<()> {
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        event_type,
        &EventScope::default(),
        payload,
        occurred_at,
    )
}
