use super::{
    repository::{
        append_delegation_event_tx, collect_nodes, get_graph_tx, get_node_tx, NODE_SELECT,
    },
    validation::{
        node_state_is_terminal, validate_existing_node, validate_node_state,
        validate_node_transition, validate_optional_node_state, validate_put_node,
    },
};
use crate::{
    rows::row_to_delegation_graph_node, AttachDelegationGraphNodeJob, DelegationGraphNodeRecord,
    GetDelegationGraphNode, ListDelegationGraphNodes, PutDelegationGraphNode, Result,
    SystemService, SystemServiceError, UpdateDelegationGraphNodeState,
};
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

impl SystemService {
    pub fn put_delegation_graph_node(
        &self,
        request: &PutDelegationGraphNode,
    ) -> Result<DelegationGraphNodeRecord> {
        validate_put_node(request)?;
        let id = request
            .id
            .clone()
            .unwrap_or_else(|| format!("dnode_{}", Uuid::now_v7()));
        let payload_json = serde_json::to_string(&request.payload)?;
        let metadata_json = request
            .metadata
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;

        if let Some(graph) = get_graph_tx(&tx, &request.graph_id)? {
            crate::agent_tasks::reject_reserved(&graph)?;
        }
        if get_graph_tx(&tx, &request.graph_id)?.is_none() {
            return Err(SystemServiceError::Invariant(format!(
                "delegation graph does not exist: {}",
                request.graph_id
            )));
        }

        if let Some(idempotency_key) = &request.idempotency_key {
            let existing = tx
                .query_row(
                    &format!("{NODE_SELECT} WHERE idempotency_key = ?"),
                    params![idempotency_key],
                    row_to_delegation_graph_node,
                )
                .optional()?;
            if let Some(record) = existing {
                validate_existing_node(&record, request)?;
                tx.commit()?;
                return Ok(record);
            }
        }

        if let Some(record) = get_node_tx(&tx, &id)? {
            validate_existing_node(&record, request)?;
            tx.commit()?;
            return Ok(record);
        }

        tx.execute(
            "INSERT INTO delegation_graph_node (
                id, graph_id, kind, principal_id, state, payload_json,
                scheduler_job_id, metadata_json, idempotency_key,
                created_at, updated_at, started_at, finished_at
             ) VALUES (?, ?, ?, ?, 'pending', ?, NULL, ?, ?, ?, ?, NULL, NULL)",
            params![
                id,
                request.graph_id,
                request.kind,
                request.principal_id,
                payload_json,
                metadata_json,
                request.idempotency_key,
                now,
                now,
            ],
        )?;
        append_delegation_event_tx(
            &tx,
            "delegation.node.created",
            &serde_json::json!({
                "graphId": request.graph_id,
                "nodeId": id,
                "kind": request.kind,
                "state": "pending",
                "updatedAt": now
            }),
            now,
        )?;
        let record = get_node_tx(&tx, &id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!("delegation node insert missing: {id}"))
        })?;
        tx.commit()?;
        Ok(record)
    }

    pub fn list_delegation_graph_nodes(
        &self,
        request: &ListDelegationGraphNodes,
    ) -> Result<Vec<DelegationGraphNodeRecord>> {
        if request.graph_id.is_empty() {
            return Err(SystemServiceError::Invariant(
                "delegation node graph_id must not be empty".to_string(),
            ));
        }
        validate_optional_node_state(request.state.as_deref())?;
        let conn = self.connect()?;
        if let Some(state) = &request.state {
            let mut stmt = conn.prepare(&format!(
                "{NODE_SELECT}
                 WHERE graph_id = ? AND state = ?
                 ORDER BY created_at ASC, id ASC"
            ))?;
            let records = collect_nodes(stmt.query_map(
                params![request.graph_id, state],
                row_to_delegation_graph_node,
            )?)?;
            return Ok(records);
        }
        let mut stmt = conn.prepare(&format!(
            "{NODE_SELECT}
             WHERE graph_id = ?
             ORDER BY created_at ASC, id ASC"
        ))?;
        let records = collect_nodes(
            stmt.query_map(params![request.graph_id], row_to_delegation_graph_node)?,
        )?;
        Ok(records)
    }

    pub fn get_delegation_graph_node(
        &self,
        request: &GetDelegationGraphNode,
    ) -> Result<Option<DelegationGraphNodeRecord>> {
        if request.node_id.is_empty() {
            return Err(SystemServiceError::Invariant(
                "delegation node id must not be empty".to_string(),
            ));
        }
        let conn = self.connect()?;
        conn.query_row(
            &format!("{NODE_SELECT} WHERE id = ?"),
            params![request.node_id],
            row_to_delegation_graph_node,
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn update_delegation_graph_node_state(
        &self,
        request: &UpdateDelegationGraphNodeState,
    ) -> Result<DelegationGraphNodeRecord> {
        validate_node_state(&request.state)?;
        if request.node_id.is_empty() {
            return Err(SystemServiceError::Invariant(
                "delegation node id must not be empty".to_string(),
            ));
        }
        let metadata_json = request
            .metadata
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let now = crate::util::now_ms();
        let started_at = if request.state == "running" {
            Some(now)
        } else {
            None
        };
        let finished_at = if node_state_is_terminal(&request.state) {
            Some(now)
        } else {
            None
        };
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let existing = get_node_tx(&tx, &request.node_id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!(
                "delegation node does not exist: {}",
                request.node_id
            ))
        })?;
        crate::agent_tasks::reject_reserved(
            &get_graph_tx(&tx, &existing.graph_id)?
                .ok_or_else(|| SystemServiceError::Invariant("missing graph".into()))?,
        )?;
        validate_node_transition(&existing.state, &request.state)?;
        tx.execute(
            "UPDATE delegation_graph_node
             SET state = ?,
                 scheduler_job_id = COALESCE(?, scheduler_job_id),
                 metadata_json = COALESCE(?, metadata_json),
                 updated_at = ?,
                 started_at = COALESCE(started_at, ?),
                 finished_at = COALESCE(?, finished_at)
             WHERE id = ?",
            params![
                request.state,
                request.scheduler_job_id,
                metadata_json,
                now,
                started_at,
                finished_at,
                request.node_id,
            ],
        )?;
        append_delegation_event_tx(
            &tx,
            "delegation.node.state_updated",
            &serde_json::json!({
                "graphId": existing.graph_id,
                "nodeId": request.node_id,
                "fromState": existing.state,
                "toState": request.state,
                "schedulerJobId": request.scheduler_job_id,
                "updatedAt": now
            }),
            now,
        )?;
        let record = get_node_tx(&tx, &request.node_id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!(
                "delegation node update missing: {}",
                request.node_id
            ))
        })?;
        tx.commit()?;
        Ok(record)
    }

    pub fn attach_delegation_graph_node_job(
        &self,
        request: &AttachDelegationGraphNodeJob,
    ) -> Result<DelegationGraphNodeRecord> {
        if request.node_id.is_empty() || request.scheduler_job_id.is_empty() {
            return Err(SystemServiceError::Invariant(
                "delegation node id and scheduler_job_id must not be empty".to_string(),
            ));
        }
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let existing = get_node_tx(&tx, &request.node_id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!(
                "delegation node does not exist: {}",
                request.node_id
            ))
        })?;
        crate::agent_tasks::reject_reserved(
            &get_graph_tx(&tx, &existing.graph_id)?
                .ok_or_else(|| SystemServiceError::Invariant("missing graph".into()))?,
        )?;
        tx.execute(
            "UPDATE delegation_graph_node
             SET scheduler_job_id = ?, updated_at = ?
             WHERE id = ?",
            params![request.scheduler_job_id, now, request.node_id],
        )?;
        append_delegation_event_tx(
            &tx,
            "delegation.node.job_attached",
            &serde_json::json!({
                "graphId": existing.graph_id,
                "nodeId": request.node_id,
                "schedulerJobId": request.scheduler_job_id,
                "updatedAt": now
            }),
            now,
        )?;
        let record = get_node_tx(&tx, &request.node_id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!(
                "delegation node attach missing: {}",
                request.node_id
            ))
        })?;
        tx.commit()?;
        Ok(record)
    }
}
