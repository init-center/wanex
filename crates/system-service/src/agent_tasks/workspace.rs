use super::*;

/// Resource evidence can delay child publication after an internal recovery
/// transition has already closed its Turn/job. Never collect in this owner.
pub(super) fn workspace_ready_tx(
    tx: &rusqlite::Transaction<'_>,
    task: &DeferredAgentTask,
    principal: &str,
    succeeded: bool,
    now: i64,
) -> Result<bool> {
    let Some(binding) = &task.workspace else {
        return Ok(true);
    };
    let Some(run) = crate::workspace::task_run_tx(tx, &binding.task_id)? else {
        let observed: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM provider_invocation WHERE turn_id=?) OR EXISTS(SELECT 1 FROM tool_execution WHERE turn_id=?)",params![task.turn_id,task.turn_id],|r|r.get(0))?;
        return Ok(!succeeded && !observed);
    };
    if run.workspace_id != binding.workspace_id
        || run.principal_id != principal
        || run.strategy != "git_worktree"
        || run.access != "writable"
        || run.root_identity != binding.root_identity
        || run.job_id.as_deref() != Some(&task.job_id)
        || run.agent_id.as_deref() != Some(&task.session_id)
    {
        return Err(invalid("child workspace does not match admitted execution"));
    }
    if run.state == "released" || (run.state == "attention" && !succeeded) {
        return Ok(true);
    }
    if !succeeded {
        return crate::workspace::mark_expired_execution_attention_tx(tx, &binding.task_id, now);
    }
    Ok(false)
}

pub(crate) fn has_workspace_execution_tx(
    tx: &rusqlite::Transaction<'_>,
    job_id: &str,
) -> Result<bool> {
    tx.query_row("SELECT EXISTS(SELECT 1 FROM delegation_graph_node n JOIN delegation_graph g ON g.id=n.graph_id WHERE n.scheduler_job_id=? AND json_extract(g.metadata_json,'$.kind')='agent_tasks' AND json_extract(n.payload_json,'$.access')='isolated_workspace')",params![job_id],|r|r.get(0)).map_err(Into::into)
}

/// Reuse scheduler maintenance for expired resources whose Turn was already
/// terminated by Tool recovery. A still-live workspace owner remains fenced in.
pub(crate) fn reconcile_expired_workspace_tasks_tx(
    tx: &rusqlite::Transaction<'_>,
    now: i64,
) -> Result<()> {
    let jobs = {
        let mut stmt = tx.prepare("SELECT j.id FROM delegation_graph_node n JOIN delegation_graph g ON g.id=n.graph_id JOIN scheduler_job j ON j.id=n.scheduler_job_id JOIN workspace_task_run r ON r.id=json_extract(n.payload_json,'$.workspace.task_id') JOIN workspace_task_attempt a ON a.run_id=r.id AND a.state='active' WHERE json_extract(g.metadata_json,'$.kind')='agent_tasks' AND n.state='running' AND j.state IN ('failed','cancelled') AND a.lease_expires_at<=? ORDER BY a.lease_expires_at,j.id LIMIT 100")?;
        let rows = stmt.query_map(params![now], |r| r.get::<_, String>(0))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    for job in jobs {
        settle_workspace_task_tx(tx, Some(&job), now)?;
    }
    Ok(())
}

pub(crate) fn settle_workspace_task_tx(
    tx: &rusqlite::Transaction<'_>,
    job_id: Option<&str>,
    now: i64,
) -> Result<()> {
    let Some(job_id) = job_id else { return Ok(()) };
    if !has_workspace_execution_tx(tx, job_id)? {
        return Ok(());
    }
    let job = crate::scheduler::get_job_tx(tx, job_id)?;
    if matches!(job.state.as_str(), "succeeded" | "failed" | "cancelled") {
        settle_child_tx(tx, &job, now)?;
        if let Some(grant) = job.budget_grant_id.as_deref() {
            crate::scheduler::commit_job_budget_tx(tx, grant, now)?;
        }
    }
    Ok(())
}

pub(crate) fn validate_workspace_task_tx(
    tx: &rusqlite::Transaction<'_>,
    request: &crate::BeginWorkspaceTaskRun,
) -> Result<()> {
    let Some(job) = request.job_id.as_deref() else {
        return Ok(());
    };
    let payload: Option<String> = tx.query_row("SELECT n.payload_json FROM delegation_graph_node n JOIN delegation_graph g ON g.id=n.graph_id WHERE n.scheduler_job_id=? AND json_extract(g.metadata_json,'$.kind')='agent_tasks'",params![job],|r|r.get(0)).optional()?;
    let Some(payload) = payload else {
        return Ok(());
    };
    let task: DeferredAgentTask = serde_json::from_str(&payload)?;
    let Some(binding) = &task.workspace else {
        return Err(invalid("child has no persistent workspace capability"));
    };
    let turn = crate::sessions::get_turn_tx(tx, &task.turn_id)?;
    let job = crate::scheduler::get_job_tx(tx, job)?;
    if request.id != binding.task_id
        || request.workspace_id != binding.workspace_id
        || request.root_identity != binding.root_identity
        || request.agent_id.as_deref() != Some(&task.session_id)
        || request.principal_id != job.principal_id
        || request.strategy != "git_worktree"
        || request.access != "writable"
        || turn.state != "running"
    {
        return Err(invalid("child workspace admission does not match its plan"));
    }
    Ok(())
}
