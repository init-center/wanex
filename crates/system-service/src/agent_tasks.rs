//! Durable bounded child execution. The graph/node rows are retained records;
//! only this owner may admit, cancel or settle an agent_tasks graph.
use crate::{
    rows::row_to_delegation_graph_node, DeferToolExecution, DeferToolExecutionReceipt,
    DeferredAgentTask, DeferredToolOperationReceipt, DelegationGraphNodeRecord,
    DelegationGraphRecord, EventScope, Result, SchedulerJobRecord, SubmitSessionTurn,
    SystemService, SystemServiceError, ToolResultContentPart,
};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::collections::HashSet;
use uuid::Uuid;

mod settlement;
mod validation;
pub(crate) use validation::is_public_query_binding;
mod workspace;
pub(crate) use settlement::{cancel_tx, settle_child_tx, waiting_graph_tx};
pub(crate) use workspace::{
    has_workspace_execution_tx, reconcile_expired_workspace_tasks_tx, settle_workspace_task_tx,
    validate_workspace_task_tx,
};

fn invalid(message: &str) -> SystemServiceError {
    SystemServiceError::Invariant(message.into())
}
fn nodes_tx(tx: &rusqlite::Transaction<'_>, graph: &str) -> Result<Vec<DelegationGraphNodeRecord>> {
    let mut stmt = tx.prepare("SELECT id, graph_id, kind, principal_id, state, payload_json, scheduler_job_id, metadata_json, created_at, updated_at, started_at, finished_at FROM delegation_graph_node WHERE graph_id=? ORDER BY json_extract(metadata_json,'$.ordinal'),id")?;
    let nodes = stmt
        .query_map(params![graph], row_to_delegation_graph_node)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(nodes)
}
fn event_tx(
    tx: &rusqlite::Transaction<'_>,
    parent: &str,
    turn: &str,
    graph: &str,
    now: i64,
) -> Result<()> {
    crate::event_store::append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        "agent.tasks.changed",
        &EventScope {
            session_id: Some(parent.into()),
            turn_id: Some(turn.into()),
            ..EventScope::default()
        },
        &json!({"graphId":graph}),
        now,
    )
}
pub(crate) fn reserved(graph: &DelegationGraphRecord) -> bool {
    graph
        .metadata
        .as_ref()
        .is_some_and(|m| m["kind"] == "agent_tasks")
}
pub(crate) fn reject_reserved(graph: &DelegationGraphRecord) -> Result<()> {
    if reserved(graph) {
        Err(invalid("agent task graphs have an atomic lifecycle owner"))
    } else {
        Ok(())
    }
}

impl SystemService {
    pub(crate) fn defer_tool_execution_to_agent_tasks(
        &self,
        request: &DeferToolExecution,
        graph_id: &str,
        tasks: &[DeferredAgentTask],
    ) -> Result<DeferToolExecutionReceipt> {
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let metadata = json!({"kind":"agent_tasks","parentSessionId":request.session_id,"parentTurnId":request.turn_id,"parentInputId":request.input_id,"parentJobId":request.session_job_id,"toolExecutionId":request.tool_execution_id,"toolAttemptId":request.tool_invocation_attempt_id,"sessionAttemptId":request.session_attempt_id,"sourceMessageId":request.source_message_id,"toolCallId":request.tool_call_id});
        if let Some(graph) = crate::delegation::get_graph_tx(&tx, graph_id)? {
            let nodes = nodes_tx(&tx, graph_id)?;
            if graph.metadata.as_ref() != Some(&metadata)
                || tasks.len() != nodes.len()
                || tasks.iter().any(|task| {
                    !nodes.iter().any(|n| {
                        n.id == task.id
                            && n.payload == serde_json::to_value(task).unwrap_or(Value::Null)
                    })
                })
            {
                return Err(invalid("conflicting repeated agent tasks handoff"));
            }
        } else {
            let owner = crate::tools::validate_deferred_tool_owner_tx(&tx, request, now)?;
            validation::validate(&tx, &owner, graph_id, tasks)?;
            tx.execute("INSERT INTO delegation_graph(id,principal_id,title,state,metadata_json,idempotency_key,created_at,updated_at,closed_at) VALUES(?,?,'Agent tasks','running',?,?,?, ?,NULL)",params![graph_id,owner.tool_execution.principal_id,metadata.to_string(),format!("agent-tasks:{}",request.tool_execution_id),now,now])?;
            for (ordinal, task) in tasks.iter().enumerate() {
                tx.execute("INSERT INTO session(id,title,kind,scope_kind,scope_id,status,revision,created_at,updated_at,archived_at) VALUES(?,?,'agent','agent_task',?,'active',1,?,?,NULL)",params![task.session_id,task.name,graph_id,now,now])?;
                let content =
                    json!([{"type":"text","id":format!("part_{}",task.id),"text":task.prompt}]);
                let mut origin = json!({"kind":"agent","sourceRef":request.turn_id,"parentRef":graph_id,"metadata":{"agentTaskGraphId":graph_id,"agentTaskId":task.id,"agentTaskAccess":task.access,"parentSessionId":request.session_id,"parentTurnId":request.turn_id}});
                if let Some(workspace) = &task.workspace {
                    origin["metadata"]["agentTaskWorkspace"] = serde_json::to_value(workspace)?;
                }
                crate::sessions::submit_session_turn_tx(
                    &tx,
                    &SubmitSessionTurn {
                        id: Some(task.input_id.clone()),
                        turn_id: Some(task.turn_id.clone()),
                        session_id: task.session_id.clone(),
                        principal_id: owner.tool_execution.principal_id.clone(),
                        queue: Some(owner.session_job.queue.clone()),
                        idempotency_key: format!("agent-task:{}", task.id),
                        input_type: Some("user".into()),
                        content,
                        origin: Some(origin),
                        intent: None,
                        run_control_policy: None,
                        expected_turn_id: None,
                        job_id: Some(task.job_id.clone()),
                        job_idempotency_key: Some(format!("agent-task:{}", task.id)),
                        execution_binding: task.execution_binding.clone(),
                        max_steps: Some(6),
                        history_revision: None,
                        regenerates_turn_id: None,
                        scheduled_at: None,
                        not_before: None,
                        priority: Some(owner.session_job.priority),
                        budget_grant_id: owner.session_job.budget_grant_id.clone(),
                    },
                    now,
                )?;
                tx.execute("INSERT INTO delegation_graph_node(id,graph_id,kind,principal_id,state,payload_json,scheduler_job_id,metadata_json,idempotency_key,created_at,updated_at,started_at,finished_at) VALUES(?,?,'agent_task',?,'running',?,?,?,?,?,?, ?,NULL)",params![task.id,graph_id,owner.tool_execution.principal_id,serde_json::to_string(task)?,task.job_id,json!({"ordinal":ordinal}).to_string(),format!("agent-task:{}",task.id),now,now,now])?;
            }
            crate::tools::suspend_deferred_tool_owner_tx(
                &tx,
                request,
                &json!({"kind":"agent_tasks","graphId":graph_id}),
                "agent_tasks",
                now,
            )?;
            event_tx(&tx, &request.session_id, &request.turn_id, graph_id, now)?;
        }
        let graph = crate::delegation::get_graph_tx(&tx, graph_id)?
            .ok_or_else(|| invalid("missing agent task graph"))?;
        let nodes = nodes_tx(&tx, graph_id)?;
        let jobs = tasks
            .iter()
            .map(|t| crate::scheduler::get_job_tx(&tx, &t.job_id))
            .collect::<Result<Vec<_>>>()?;
        let receipt = DeferToolExecutionReceipt {
            turn: crate::sessions::get_turn_tx(&tx, &request.turn_id)?,
            session_attempt: crate::turns::get_attempt_tx(&tx, &request.session_attempt_id)?,
            session_job: crate::scheduler::get_job_tx(&tx, &request.session_job_id)?,
            tool_execution: crate::tools::get_tool_execution_tx(&tx, &request.tool_execution_id)?,
            tool_invocation_attempt: crate::tools::get_tool_attempt_tx(
                &tx,
                &request.tool_invocation_attempt_id,
            )?,
            operation: DeferredToolOperationReceipt::AgentTasks {
                graph: Box::new(graph),
                nodes,
                jobs,
            },
        };
        tx.commit()?;
        Ok(receipt)
    }
}
