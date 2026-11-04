use super::{
    repository::{append_delegation_event_tx, collect_graphs, get_graph_tx, GRAPH_SELECT},
    validation::{
        graph_state_is_terminal, validate_existing_graph, validate_graph_state,
        validate_graph_transition, validate_optional_graph_state, validate_put_graph,
    },
};
use crate::{
    rows::row_to_delegation_graph, DelegationGraphRecord, ListDelegationGraphs, PutDelegationGraph,
    Result, SystemService, SystemServiceError, UpdateDelegationGraphState,
};
use rusqlite::{params, params_from_iter, OptionalExtension, ToSql};
use uuid::Uuid;

impl SystemService {
    pub fn put_delegation_graph(
        &self,
        request: &PutDelegationGraph,
    ) -> Result<DelegationGraphRecord> {
        validate_put_graph(request)?;
        if request
            .metadata
            .as_ref()
            .is_some_and(|m| m["kind"] == "agent_tasks")
        {
            return Err(crate::SystemServiceError::Invariant(
                "agent task graphs require atomic Tool admission".into(),
            ));
        }
        let id = request
            .id
            .clone()
            .unwrap_or_else(|| format!("dgraph_{}", Uuid::now_v7()));
        let metadata_json = request
            .metadata
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;

        if let Some(idempotency_key) = &request.idempotency_key {
            let existing = tx
                .query_row(
                    &format!("{GRAPH_SELECT} WHERE idempotency_key = ?"),
                    params![idempotency_key],
                    row_to_delegation_graph,
                )
                .optional()?;
            if let Some(record) = existing {
                validate_existing_graph(&record, request)?;
                tx.commit()?;
                return Ok(record);
            }
        }

        if let Some(record) = get_graph_tx(&tx, &id)? {
            validate_existing_graph(&record, request)?;
            tx.commit()?;
            return Ok(record);
        }

        tx.execute(
            "INSERT INTO delegation_graph (
                id, principal_id, title, state, metadata_json,
                idempotency_key, created_at, updated_at, closed_at
             ) VALUES (?, ?, ?, 'open', ?, ?, ?, ?, NULL)",
            params![
                id,
                request.principal_id,
                request.title,
                metadata_json,
                request.idempotency_key,
                now,
                now,
            ],
        )?;
        append_delegation_event_tx(
            &tx,
            "delegation.graph.created",
            &serde_json::json!({
                "graphId": id,
                "principalId": request.principal_id,
                "state": "open",
                "updatedAt": now
            }),
            now,
        )?;
        let record = get_graph_tx(&tx, &id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!("delegation graph insert missing: {id}"))
        })?;
        tx.commit()?;
        Ok(record)
    }

    pub fn get_delegation_graph(&self, graph_id: &str) -> Result<Option<DelegationGraphRecord>> {
        if graph_id.is_empty() {
            return Err(SystemServiceError::Invariant(
                "delegation graph id must not be empty".to_string(),
            ));
        }
        let conn = self.connect()?;
        conn.query_row(
            &format!("{GRAPH_SELECT} WHERE id = ?"),
            params![graph_id],
            row_to_delegation_graph,
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn list_delegation_graphs(
        &self,
        request: &ListDelegationGraphs,
    ) -> Result<Vec<DelegationGraphRecord>> {
        validate_optional_graph_state(request.state.as_deref())?;
        let mut sql = format!("{GRAPH_SELECT} WHERE 1 = 1");
        let mut values: Vec<Box<dyn ToSql>> = Vec::new();
        if let Some(principal_id) = &request.principal_id {
            sql.push_str(" AND principal_id = ?");
            values.push(Box::new(principal_id.clone()));
        }
        if let Some(state) = &request.state {
            sql.push_str(" AND state = ?");
            values.push(Box::new(state.clone()));
        }
        sql.push_str(" ORDER BY updated_at DESC, id ASC LIMIT ?");
        values.push(Box::new(request.limit.unwrap_or(100).clamp(1, 1000)));

        let conn = self.connect()?;
        let mut stmt = conn.prepare(&sql)?;
        let records = collect_graphs(stmt.query_map(
            params_from_iter(values.iter().map(|value| value.as_ref())),
            row_to_delegation_graph,
        )?)?;
        Ok(records)
    }

    pub fn update_delegation_graph_state(
        &self,
        request: &UpdateDelegationGraphState,
    ) -> Result<DelegationGraphRecord> {
        validate_graph_state(&request.state)?;
        if request.graph_id.is_empty() {
            return Err(SystemServiceError::Invariant(
                "delegation graph id must not be empty".to_string(),
            ));
        }
        let now = crate::util::now_ms();
        let closed_at = if graph_state_is_terminal(&request.state) {
            Some(now)
        } else {
            None
        };
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let existing = get_graph_tx(&tx, &request.graph_id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!(
                "delegation graph does not exist: {}",
                request.graph_id
            ))
        })?;
        crate::agent_tasks::reject_reserved(&existing)?;
        validate_graph_transition(&existing.state, &request.state)?;
        tx.execute(
            "UPDATE delegation_graph
             SET state = ?, updated_at = ?, closed_at = ?
             WHERE id = ?",
            params![request.state, now, closed_at, request.graph_id],
        )?;
        append_delegation_event_tx(
            &tx,
            "delegation.graph.state_updated",
            &serde_json::json!({
                "graphId": request.graph_id,
                "fromState": existing.state,
                "toState": request.state,
                "updatedAt": now
            }),
            now,
        )?;
        let record = get_graph_tx(&tx, &request.graph_id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!(
                "delegation graph update missing: {}",
                request.graph_id
            ))
        })?;
        tx.commit()?;
        Ok(record)
    }
}
