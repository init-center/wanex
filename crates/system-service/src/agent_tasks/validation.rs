use super::*;
pub(super) fn validate(
    tx: &rusqlite::Transaction<'_>,
    owner: &crate::tools::DeferredToolOwner,
    graph: &str,
    tasks: &[DeferredAgentTask],
) -> Result<()> {
    let parent = &owner.turn;
    let scope: Option<String> = tx.query_row(
        "SELECT scope_kind FROM session WHERE id=?",
        params![parent.session_id],
        |r| r.get(0),
    )?;
    match scope.as_deref() {
        None => {}
        Some("team") => crate::team::validate_private_child_parent_tx(tx, owner)?,
        _ => return Err(invalid("invalid or recursive agent task delegation")),
    }
    if owner.tool_execution.tool_name != "agent_delegate"
        || !graph.starts_with("dgraph_agent_")
        || graph.len() > 128
        || tasks.is_empty()
        || tasks.len() > 2
    {
        return Err(invalid("invalid or recursive agent task delegation"));
    }
    let previous:i64=tx.query_row("SELECT count(*) FROM delegation_graph_node n JOIN delegation_graph g ON g.id=n.graph_id WHERE json_extract(g.metadata_json,'$.kind')='agent_tasks' AND json_extract(g.metadata_json,'$.parentTurnId')=?",params![parent.id],|r|r.get(0))?;
    if previous + tasks.len() as i64 > 6 {
        return Err(invalid("agent task Turn limit reached"));
    }
    let mut identities = HashSet::new();
    for task in tasks {
        for id in [
            &task.id,
            &task.session_id,
            &task.input_id,
            &task.turn_id,
            &task.job_id,
        ] {
            if id.is_empty()
                || id.len() > 128
                || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
                || !identities.insert(id)
            {
                return Err(invalid(
                    "agent task identities must be distinct and bounded",
                ));
            }
        }
        if !["read_only", "isolated", "isolated_workspace"].contains(&task.access.as_str())
            || task.name.trim().is_empty()
            || task.name.chars().count() > 80
            || task.name.chars().any(char::is_control)
            || task.prompt.trim().is_empty()
            || task.prompt.len() > 32768
        {
            return Err(invalid("invalid agent task handoff"));
        }
        if (task.access == "isolated_workspace") != task.workspace.is_some() {
            return Err(invalid("agent task workspace must match explicit access"));
        }
        if let Some(workspace) = &task.workspace {
            // Protocol uses camel-case identity fields; native Workspace uses snake-case.
            let root = &workspace.root_identity;
            let expected = json!({"workspaceId": workspace.workspace_id, "rootIdentity": {"hostId":root.host_id,"generationKey":root.generation_key,"rootId":root.root_id,"device":root.device,"inode":root.inode}});
            if workspace.task_id != task.id.replacen("agenttask_", "wtsk_child_", 1)
                || !parent.execution_binding["workspaceRoots"]
                    .as_array()
                    .is_some_and(|roots| roots.contains(&expected))
            {
                return Err(invalid("agent task workspace is outside admitted roots"));
            }
        }
        let child = &task.execution_binding;
        let source = &parent.execution_binding;
        let child_limit = child["completion"].get("maxOutputTokens");
        let parent_limit = source["completion"].get("maxOutputTokens");
        let output_within_parent = match (parent_limit, child_limit) {
            (None, None) => true,
            (None, Some(child)) => child.as_u64().is_some_and(|n| n > 0),
            (Some(parent), Some(child)) => child
                .as_u64()
                .is_some_and(|n| n > 0 && parent.as_u64().is_some_and(|maximum| n <= maximum)),
            (Some(_), None) => false,
        };
        if let Some(roots) = child.get("workspaceRoots") {
            let roots = roots
                .as_array()
                .ok_or_else(|| invalid("invalid child workspace roots"))?;
            let admitted = source.get("workspaceRoots").and_then(Value::as_array);
            if roots
                .iter()
                .any(|root| !admitted.is_some_and(|entries| entries.contains(root)))
            {
                return Err(invalid("child workspace roots exceed parent authority"));
            }
        }
        for key in [
            "modelEndpoint",
            "permissionSnapshot",
            "executionEnvironment",
        ] {
            if child.get(key) != source.get(key) {
                return Err(invalid(
                    "agent task changes inherited execution authority or model",
                ));
            }
        }
        if !child["capabilityRoutes"]
            .as_array()
            .is_some_and(Vec::is_empty)
            || !child["resources"].as_array().is_some_and(Vec::is_empty)
            || !output_within_parent
        {
            return Err(invalid(
                "agent task exceeds its inherited resource/output limit",
            ));
        }
        let admitted = source["toolSnapshot"]["tools"]
            .as_array()
            .ok_or_else(|| invalid("parent tool snapshot missing"))?;
        let tools = child["toolSnapshot"]["tools"]
            .as_array()
            .ok_or_else(|| invalid("child tool snapshot missing"))?;
        let mut has_isolated = false;
        for tool in tools {
            let d = &tool["descriptor"];
            let isolated = task.access == "isolated"
                && d["risk"] == "mutating"
                && d["effectScope"] == "isolated"
                && d["concurrency"] == "exclusive";
            has_isolated |= isolated;
            let public_read = is_public_query_binding(tool);
            if !(public_read
                || (task.access == "isolated_workspace"
                    && d["executionTarget"] == "workspace"
                    && d.get("effectScope").is_none())
                || isolated
                || (task.access != "isolated_workspace"
                    && d["risk"] == "read_only"
                    && d.get("effectScope").is_none()))
                || d["resultMode"] != "immediate"
                || [
                    "agent_delegate",
                    "team_delegate",
                    "workspace_request_access",
                ]
                .iter()
                .any(|name| d["name"] == *name)
                || !admitted.contains(tool)
            {
                return Err(invalid(
                    "agent task must use an exact subset within its declared access",
                ));
            }
        }
        if task.access == "isolated" && !has_isolated {
            return Err(invalid("isolated agent task capability is unavailable"));
        }
    }
    Ok(())
}

// The Host owns these exact public-query implementations. A generic external
// tool and a server's self-reported read-only annotation carry no such grant.
pub(crate) fn is_public_query_binding(tool: &serde_json::Value) -> bool {
    let descriptor = &tool["descriptor"];
    let binding = &tool["runtimeBinding"];
    let implementation = match descriptor["name"].as_str() {
        Some("web_fetch") => "wanex.assistant-host.web-fetch",
        Some("weather_forecast") => "wanex.assistant-host.weather-forecast",
        _ => return false,
    };
    descriptor
        .get("userEffect")
        .is_none_or(|effect| effect == "observation")
        && descriptor["risk"] == "external"
        && descriptor.get("effectScope").is_none()
        && descriptor["resultMode"] == "immediate"
        && descriptor["concurrency"] == "parallel_safe"
        && descriptor["idempotent"] == true
        && binding["implementationId"] == implementation
        && (binding["implementationRevision"] == "1"
            || (descriptor["name"] == "weather_forecast"
                && binding["implementationRevision"] == "2"))
}
