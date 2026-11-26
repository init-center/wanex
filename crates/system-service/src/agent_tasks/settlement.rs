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
    let mut result = json!({
        "reason":reason,"taskId":task.id,"name":task.name,"state":state,
        "text":text,"truncated":truncated,
    });
    if state == "succeeded" {
        if let Some(query_outcome) = public_query_outcome_tx(tx, task)? {
            result["queryOutcome"] = json!(query_outcome);
        }
    }
    Ok(result)
}

fn public_query_outcome_tx(
    tx: &rusqlite::Transaction<'_>,
    task: &DeferredAgentTask,
) -> Result<Option<&'static str>> {
    let admitted = &task.execution_binding["toolSnapshot"]["tools"];
    let Some(tools) = admitted.as_array() else {
        return Ok(None);
    };
    let web = tools.iter().any(|tool| {
        tool["descriptor"]["name"] == "web_fetch"
            && super::validation::is_public_query_binding(tool)
    });
    let weather = tools.iter().any(|tool| {
        tool["descriptor"]["name"] == "weather_forecast"
            && super::validation::is_public_query_binding(tool)
    });
    if !web && !weather {
        return Ok(None);
    }
    let mut stmt = tx.prepare(
        "SELECT tool_name, input_json, state, content_json FROM tool_execution
         WHERE session_id = ? AND turn_id = ? AND tool_name IN ('web_fetch','weather_forecast')
         ORDER BY updated_at ASC, id ASC",
    )?;
    let mut rows = stmt.query(params![task.session_id, task.turn_id])?;
    let mut outcomes = std::collections::BTreeMap::new();
    while let Some(row) = rows.next()? {
        let name: String = row.get(0)?;
        if (name == "web_fetch" && !web) || (name == "weather_forecast" && !weather) {
            continue;
        }
        let input: String = row.get(1)?;
        let execution_state: String = row.get(2)?;
        let content: Option<String> = row.get(3)?;
        let content: Option<Value> = content.as_deref().map(serde_json::from_str).transpose()?;
        let expected_kind = if name == "web_fetch" {
            "public_query.web"
        } else {
            "public_query.weather"
        };
        let query = content
            .as_ref()
            .and_then(Value::as_array)
            .and_then(|parts| {
                parts.iter().find_map(|part| {
                    let value = &part["value"];
                    (part["type"] == "json" && value["kind"] == expected_kind)
                        .then_some(&value["status"])
                })
            });
        let status = match (execution_state.as_str(), query.and_then(Value::as_str)) {
            ("succeeded", Some("found")) => "found",
            ("succeeded", Some("partial")) if name == "weather_forecast" => "partial",
            (_, Some("timeout")) => "timeout",
            (_, Some("not_found")) => "not_found",
            _ => "unavailable",
        };
        outcomes.insert((name, input), status);
    }
    if outcomes.is_empty() {
        return Ok(Some("unavailable"));
    }
    let found = outcomes
        .values()
        .filter(|outcome| **outcome == "found")
        .count();
    Ok(Some(if found == outcomes.len() {
        "found"
    } else if found > 0 || outcomes.values().any(|status| *status == "partial") {
        "partial"
    } else if outcomes.values().all(|status| *status == "timeout") {
        "timeout"
    } else if outcomes.values().all(|status| *status == "not_found") {
        "not_found"
    } else {
        "unavailable"
    }))
}
