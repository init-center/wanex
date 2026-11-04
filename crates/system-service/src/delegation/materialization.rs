use super::{
    repository::{append_delegation_event_tx, collect_nodes, get_node_tx, NODE_SELECT},
    validation::validate_materialize_ready_node,
};
use crate::{
    rows::row_to_delegation_graph_node, scheduler::enqueue_job_tx, DelegationGraphNodeRecord,
    EnqueueJob, ListReadyDelegationGraphNodes, MaterializeReadyDelegationGraphNode,
    MaterializedDelegationGraphNode, Result, SystemService, SystemServiceError,
};
use rusqlite::{params, OptionalExtension};
use serde_json::{Map, Value};
use uuid::Uuid;

fn find_materializable_node_tx(
    tx: &rusqlite::Transaction<'_>,
    request: &MaterializeReadyDelegationGraphNode,
) -> Result<Option<String>> {
    let node_filter = if request.node_id.is_some() {
        " AND node.id = ?"
    } else {
        ""
    };
    let sql = format!(
        "SELECT node.id
         FROM delegation_graph_node node
         JOIN delegation_graph graph ON graph.id = node.graph_id
         WHERE node.graph_id = ?
           AND graph.state IN ('open', 'running')
           AND node.state IN ('pending', 'ready')
           AND node.scheduler_job_id IS NULL
           {node_filter}
           AND NOT EXISTS (
             SELECT 1 FROM delegation_graph_dependency dep
             JOIN delegation_graph_node source ON source.id = dep.from_node_id
             WHERE dep.graph_id = node.graph_id
               AND dep.to_node_id = node.id
               AND (
                 (dep.kind = 'after_success' AND source.state != 'succeeded')
                 OR
                 (dep.kind = 'after_terminal'
                  AND source.state NOT IN ('succeeded', 'failed', 'cancelled', 'skipped'))
               )
           )
         ORDER BY node.created_at ASC, node.id ASC
         LIMIT 1"
    );
    if let Some(node_id) = &request.node_id {
        return tx
            .query_row(&sql, params![request.graph_id, node_id], |row| row.get(0))
            .optional()
            .map_err(Into::into);
    }
    tx.query_row(&sql, params![request.graph_id], |row| row.get(0))
        .optional()
        .map_err(Into::into)
}

fn materialized_node_metadata(
    existing: Option<Value>,
    worker_id: &str,
    job_kind: &str,
    job_id: &str,
    materialized_at: i64,
) -> Value {
    let mut metadata = match existing {
        Some(Value::Object(map)) => map,
        Some(value) => {
            let mut map = Map::new();
            map.insert("previous".to_string(), value);
            map
        }
        None => Map::new(),
    };
    metadata.insert(
        "materializedBy".to_string(),
        Value::String(worker_id.to_string()),
    );
    metadata.insert(
        "materializedJobKind".to_string(),
        Value::String(job_kind.to_string()),
    );
    metadata.insert(
        "materializedJobId".to_string(),
        Value::String(job_id.to_string()),
    );
    metadata.insert(
        "materializedAt".to_string(),
        Value::Number(materialized_at.into()),
    );
    Value::Object(metadata)
}

impl SystemService {
    pub fn list_ready_delegation_graph_nodes(
        &self,
        request: &ListReadyDelegationGraphNodes,
    ) -> Result<Vec<DelegationGraphNodeRecord>> {
        if request.graph_id.is_empty() {
            return Err(SystemServiceError::Invariant(
                "delegation ready graph_id must not be empty".to_string(),
            ));
        }
        let limit = request.limit.unwrap_or(100).clamp(1, 1000);
        let conn = self.connect()?;
        let mut stmt = conn.prepare(&format!(
            "{NODE_SELECT}
             WHERE graph_id = ?
               AND state IN ('pending', 'ready')
               AND scheduler_job_id IS NULL
               AND EXISTS (
                 SELECT 1 FROM delegation_graph graph
                 WHERE graph.id = delegation_graph_node.graph_id
                   AND graph.state IN ('open', 'running')
               )
               AND NOT EXISTS (
                 SELECT 1 FROM delegation_graph_dependency dep
                 JOIN delegation_graph_node source ON source.id = dep.from_node_id
                 WHERE dep.graph_id = delegation_graph_node.graph_id
                   AND dep.to_node_id = delegation_graph_node.id
                   AND (
                     (dep.kind = 'after_success' AND source.state != 'succeeded')
                     OR
                     (dep.kind = 'after_terminal'
                      AND source.state NOT IN ('succeeded', 'failed', 'cancelled', 'skipped'))
                   )
               )
             ORDER BY created_at ASC, id ASC
             LIMIT ?"
        ))?;
        let records = collect_nodes(stmt.query_map(
            params![request.graph_id, limit],
            row_to_delegation_graph_node,
        )?)?;
        Ok(records)
    }

    pub fn materialize_ready_delegation_graph_node(
        &self,
        request: &MaterializeReadyDelegationGraphNode,
    ) -> Result<Option<MaterializedDelegationGraphNode>> {
        validate_materialize_ready_node(request)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        crate::agent_tasks::reject_reserved(
            &crate::delegation::get_graph_tx(&tx, &request.graph_id)?
                .ok_or_else(|| SystemServiceError::Invariant("missing graph".into()))?,
        )?;
        let Some(node_id) = find_materializable_node_tx(&tx, request)? else {
            tx.commit()?;
            return Ok(None);
        };
        let existing = get_node_tx(&tx, &node_id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!("delegation node missing: {node_id}"))
        })?;
        let materializing_token = format!("materializing_{}", Uuid::now_v7());
        let updated = tx.execute(
            "UPDATE delegation_graph_node
             SET state = 'running',
                 scheduler_job_id = ?,
                 updated_at = ?,
                 started_at = COALESCE(started_at, ?)
             WHERE id = ?
               AND graph_id = ?
               AND state IN ('pending', 'ready')
               AND scheduler_job_id IS NULL
               AND EXISTS (
                 SELECT 1 FROM delegation_graph graph
                 WHERE graph.id = delegation_graph_node.graph_id
                   AND graph.state IN ('open', 'running')
               )
               AND NOT EXISTS (
                 SELECT 1 FROM delegation_graph_dependency dep
                 JOIN delegation_graph_node source ON source.id = dep.from_node_id
                 WHERE dep.graph_id = delegation_graph_node.graph_id
                   AND dep.to_node_id = delegation_graph_node.id
                   AND (
                     (dep.kind = 'after_success' AND source.state != 'succeeded')
                     OR
                     (dep.kind = 'after_terminal'
                      AND source.state NOT IN ('succeeded', 'failed', 'cancelled', 'skipped'))
                   )
               )",
            params![materializing_token, now, now, node_id, request.graph_id],
        )?;
        if updated == 0 {
            tx.commit()?;
            return Ok(None);
        }

        let job_payload = serde_json::json!({
            "delegationGraphId": request.graph_id,
            "delegationNodeId": node_id,
            "nodeKind": existing.kind,
            "payload": request.job_payload.clone().unwrap_or_else(|| existing.payload.clone())
        });
        let job_idempotency_key = request
            .job_idempotency_key
            .clone()
            .unwrap_or_else(|| format!("delegation:{}:{}:job", request.graph_id, node_id));
        let job = enqueue_job_tx(
            &tx,
            &EnqueueJob {
                id: request.job_id.clone(),
                kind: request.job_kind,
                queue: None,
                principal_id: existing.principal_id.clone(),
                payload: job_payload,
                scheduled_at: request.scheduled_at,
                not_before: request.not_before,
                priority: request.priority,
                concurrency_key: None,
                max_attempts: request.max_attempts,
                retry_policy: request.retry_policy.clone(),
                idempotency_key: Some(job_idempotency_key),
                budget_grant_id: request.budget_grant_id.clone(),
            },
            now,
        )?;
        let metadata = materialized_node_metadata(
            existing.metadata.clone(),
            &request.worker_id,
            request.job_kind.as_str(),
            &job.id,
            now,
        );
        tx.execute(
            "UPDATE delegation_graph_node
             SET scheduler_job_id = ?,
                 metadata_json = ?,
                 updated_at = ?
             WHERE id = ? AND scheduler_job_id = ?",
            params![
                job.id,
                serde_json::to_string(&metadata)?,
                now,
                node_id,
                materializing_token
            ],
        )?;
        append_delegation_event_tx(
            &tx,
            "delegation.node.materialized",
            &serde_json::json!({
                "graphId": request.graph_id,
                "nodeId": node_id,
                "schedulerJobId": job.id,
                "schedulerJobKind": request.job_kind.as_str(),
                "workerId": request.worker_id,
                "updatedAt": now
            }),
            now,
        )?;
        let node = get_node_tx(&tx, &node_id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!("delegation node materialize missing: {node_id}"))
        })?;
        tx.commit()?;
        Ok(Some(MaterializedDelegationGraphNode { node, job }))
    }
}
