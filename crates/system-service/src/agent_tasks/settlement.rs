use super::*;

pub(crate) fn waiting_graph_tx(
    tx: &rusqlite::Transaction<'_>,
    turn: &str,
) -> Result<Option<String>> {
    let mut stmt=tx.prepare("SELECT id FROM delegation_graph WHERE json_extract(metadata_json,'$.kind')='agent_tasks' AND json_extract(metadata_json,'$.parentTurnId')=? AND state='running' LIMIT 2")?;
    let graphs = stmt
        .query_map(params![turn], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if graphs.len() > 1 {
        return Err(invalid("multiple waiting agent task owners"));
    }
    Ok(graphs.into_iter().next())
}
pub(crate) fn settle_child_tx(
    tx: &rusqlite::Transaction<'_>,
    job: &SchedulerJobRecord,
    now: i64,
) -> Result<()> {
    let graph:Option<String>=tx.query_row("SELECT n.graph_id FROM delegation_graph_node n JOIN delegation_graph g ON g.id=n.graph_id WHERE n.scheduler_job_id=? AND json_extract(g.metadata_json,'$.kind')='agent_tasks'",params![job.id],|r|r.get(0)).optional()?;
    let Some(graph) = graph else { return Ok(()) };
    let nodes = nodes_tx(tx, &graph)?;
    let node = nodes
        .iter()
        .find(|n| n.scheduler_job_id.as_deref() == Some(job.id.as_str()))
        .ok_or_else(|| invalid("missing child node"))?;
    let task: DeferredAgentTask = serde_json::from_value(node.payload.clone())?;
    let turn = crate::sessions::get_turn_tx(tx, &task.turn_id)?;
    if turn.session_id != task.session_id
        || turn.primary_input_id != task.input_id
        || turn.job_id != job.id
        || !crate::turns::is_terminal_turn_state(&turn.state)
        || !matches!(job.state.as_str(), "succeeded" | "failed" | "cancelled")
    {
        return Err(invalid("agent child terminal identity mismatch"));
    }
    let state = match turn.state.as_str() {
        "succeeded" => "succeeded",
        "cancelled" | "interrupted" => "cancelled",
        _ => "failed",
    };
    if !super::workspace::workspace_ready_tx(
        tx,
        &task,
        &job.principal_id,
        state == "succeeded",
        now,
    )? {
        return Ok(());
    }
    if node.state == "running" {
        let result = child_result_tx(tx, &task, state)?;
        let mut metadata = node.metadata.clone().unwrap_or(json!({}));
        metadata["result"] = result;
        tx.execute("UPDATE delegation_graph_node SET state=?,metadata_json=?,updated_at=?,finished_at=? WHERE id=? AND state='running'",params![state,metadata.to_string(),now,now,node.id])?;
    } else if node.state != state {
        return Err(invalid("conflicting child task terminal result"));
    }
    finish_tx(tx, &graph, now)
}
pub(crate) fn cancel_tx(
    tx: &rusqlite::Transaction<'_>,
    parent: &crate::SessionTurnRecord,
    reason: &str,
    now: i64,
) -> Result<Vec<String>> {
    let graph = waiting_graph_tx(tx, &parent.id)?
        .ok_or_else(|| invalid("missing waiting child task graph"))?;
    let record = crate::delegation::get_graph_tx(tx, &graph)?
        .ok_or_else(|| invalid("missing task graph"))?;
    let metadata = record
        .metadata
        .ok_or_else(|| invalid("missing task metadata"))?;
    if metadata["parentSessionId"] != parent.session_id
        || metadata["parentJobId"] != parent.job_id
        || parent.state != "cancel_requested"
        || parent.current_attempt_id.is_some()
    {
        return Err(invalid("invalid agent tasks cancellation parent"));
    }
    let mut jobs = Vec::new();
    for node in nodes_tx(tx, &graph)? {
        let task: DeferredAgentTask = serde_json::from_value(node.payload)?;
        let turn = crate::sessions::get_turn_tx(tx, &task.turn_id)?;
        if crate::turns::is_terminal_turn_state(&turn.state) {
            continue;
        }
        let receipt = crate::turns::request_session_turn_cancel_tx(
            tx,
            &crate::RequestSessionTurnCancel {
                session_id: task.session_id,
                turn_id: task.turn_id,
                input_id: task.input_id,
                job_id: task.job_id.clone(),
                reason: reason.chars().take(2048).collect(),
            },
            now,
        )?;
        if receipt.status == "cancel_requested" {
            jobs.push(task.job_id);
        }
        jobs.extend(receipt.cascade_job_ids);
    }
    finish_tx(tx, &graph, now)?;
    Ok(jobs)
}
fn finish_tx(tx: &rusqlite::Transaction<'_>, graph_id: &str, now: i64) -> Result<()> {
    let graph = crate::delegation::get_graph_tx(tx, graph_id)?
        .ok_or_else(|| invalid("missing agent task graph"))?;
    if graph.state != "running" {
        return Ok(());
    }
    let m = graph
        .metadata
        .as_ref()
        .ok_or_else(|| invalid("missing agent task metadata"))?;
    let parent_id = m["parentTurnId"]
        .as_str()
        .ok_or_else(|| invalid("missing agent task parent"))?;
    let parent = crate::sessions::get_turn_tx(tx, parent_id)?;
    event_tx(tx, &parent.session_id, &parent.id, graph_id, now)?;
    let nodes = nodes_tx(tx, graph_id)?;
    if nodes.iter().any(|n| n.state == "running") {
        return Ok(());
    }
    let cancelled = parent.state == "cancel_requested";
    let state = if cancelled {
        "cancelled"
    } else if nodes.iter().all(|n| n.state == "succeeded") {
        "succeeded"
    } else {
        "failed"
    };
    let mut results = Vec::new();
    for node in nodes {
        let result = node
            .metadata
            .as_ref()
            .and_then(|m| m.get("result"))
            .ok_or_else(|| invalid("terminal child is missing its immutable result"))?;
        results.push(result.clone());
    }
    tx.execute("UPDATE delegation_graph SET state=?,updated_at=?,closed_at=? WHERE id=? AND state='running'",params![state,now,now,graph_id])?;
    let execution_id = m["toolExecutionId"]
        .as_str()
        .ok_or_else(|| invalid("missing agent task Tool"))?;
    let content = [ToolResultContentPart::Json {
        value: json!({"kind":"agent.tasks_result","graphId":graph_id,"state":state,"tasks":results}),
    }];
    let execution = crate::tools::settle_waiting_tool_execution_tx(
        tx,
        execution_id,
        if cancelled { "failed" } else { "succeeded" },
        &content,
        None,
        now,
    )?;
    crate::tools::wake_waiting_tool_parent_tx(tx, &execution, "agent_tasks", graph_id, state, now)
}

fn child_result_tx(
    tx: &rusqlite::Transaction<'_>,
    task: &DeferredAgentTask,
    state: &str,
) -> Result<Value> {
    let mut text = String::new();
    let mut truncated = false;
    if state == "succeeded" {
        let message =
            crate::turns::get_terminal_assistant_message_tx(tx, &task.session_id, &task.turn_id)?
                .ok_or_else(|| invalid("successful child has no final assistant output"))?;
        if let Some(parts) = message.content.as_array() {
            for part in parts {
                if part["type"] == "text" {
                    if let Some(value) = part["text"].as_str() {
                        text.push_str(value);
                    }
                }
            }
        }
        if text.len() > 8192 {
            let mut end = 8192;
            while !text.is_char_boundary(end) {
                end -= 1;
            }
            text.truncate(end);
            truncated = true;
        }
    }
    let turn = crate::sessions::get_turn_tx(tx, &task.turn_id)?;
    let reason = match turn.state.as_str() {
        "succeeded" => None,
        "cancelled" => Some("cancelled"),
        "interrupted" | "recovery_required" => Some("interrupted"),
        _ => Some("failed"),
    };
    Ok(
        json!({"reason":reason,"taskId":task.id,"name":task.name,"state":state,"text":text,"truncated":truncated}),
    )
}
