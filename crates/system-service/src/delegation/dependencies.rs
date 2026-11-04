use super::{
    repository::{
        append_delegation_event_tx, collect_dependencies, get_dependency_tx, get_node_tx,
        DEPENDENCY_SELECT,
    },
    validation::validate_put_dependency,
};
use crate::{
    rows::row_to_delegation_graph_dependency, DelegationGraphDependencyRecord,
    ListDelegationGraphDependencies, PutDelegationGraphDependency, Result, SystemService,
    SystemServiceError,
};
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

impl SystemService {
    pub fn put_delegation_graph_dependency(
        &self,
        request: &PutDelegationGraphDependency,
    ) -> Result<DelegationGraphDependencyRecord> {
        validate_put_dependency(request)?;
        let id = request
            .id
            .clone()
            .unwrap_or_else(|| format!("ddep_{}", Uuid::now_v7()));
        let kind = request
            .kind
            .clone()
            .unwrap_or_else(|| "after_success".to_string());
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;

        crate::agent_tasks::reject_reserved(
            &crate::delegation::get_graph_tx(&tx, &request.graph_id)?
                .ok_or_else(|| SystemServiceError::Invariant("missing graph".into()))?,
        )?;
        let from_node = get_node_tx(&tx, &request.from_node_id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!(
                "delegation dependency from node does not exist: {}",
                request.from_node_id
            ))
        })?;
        let to_node = get_node_tx(&tx, &request.to_node_id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!(
                "delegation dependency to node does not exist: {}",
                request.to_node_id
            ))
        })?;
        if from_node.graph_id != request.graph_id || to_node.graph_id != request.graph_id {
            return Err(SystemServiceError::Invariant(
                "delegation dependency nodes must belong to graph".to_string(),
            ));
        }
        if request.from_node_id == request.to_node_id {
            return Err(SystemServiceError::Invariant(
                "delegation dependency cannot target the same node".to_string(),
            ));
        }

        let existing = tx
            .query_row(
                &format!(
                    "{DEPENDENCY_SELECT}
                     WHERE graph_id = ? AND from_node_id = ? AND to_node_id = ? AND kind = ?"
                ),
                params![
                    request.graph_id,
                    request.from_node_id,
                    request.to_node_id,
                    kind
                ],
                row_to_delegation_graph_dependency,
            )
            .optional()?;
        if let Some(record) = existing {
            tx.commit()?;
            return Ok(record);
        }

        tx.execute(
            "INSERT INTO delegation_graph_dependency (
                id, graph_id, from_node_id, to_node_id, kind, created_at
             ) VALUES (?, ?, ?, ?, ?, ?)",
            params![
                id,
                request.graph_id,
                request.from_node_id,
                request.to_node_id,
                kind,
                now,
            ],
        )?;
        append_delegation_event_tx(
            &tx,
            "delegation.dependency.created",
            &serde_json::json!({
                "graphId": request.graph_id,
                "dependencyId": id,
                "fromNodeId": request.from_node_id,
                "toNodeId": request.to_node_id,
                "kind": kind
            }),
            now,
        )?;
        let record = get_dependency_tx(&tx, &id)?;
        tx.commit()?;
        Ok(record)
    }

    pub fn list_delegation_graph_dependencies(
        &self,
        request: &ListDelegationGraphDependencies,
    ) -> Result<Vec<DelegationGraphDependencyRecord>> {
        if request.graph_id.is_empty() {
            return Err(SystemServiceError::Invariant(
                "delegation dependency graph_id must not be empty".to_string(),
            ));
        }
        let conn = self.connect()?;
        let mut stmt = conn.prepare(&format!(
            "{DEPENDENCY_SELECT}
             WHERE graph_id = ?
             ORDER BY created_at ASC, id ASC"
        ))?;
        let records = collect_dependencies(stmt.query_map(
            params![request.graph_id],
            row_to_delegation_graph_dependency,
        )?)?;
        Ok(records)
    }
}
