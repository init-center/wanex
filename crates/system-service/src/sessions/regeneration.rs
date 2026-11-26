use crate::{Result, SessionTurnRecord};
use rusqlite::{params, Transaction};
use serde_json::{json, Value};

/// Only a fresh, user-requested turn. Attempt recovery has separate ownership.
pub(crate) fn regeneration_blocker_tx(
    tx: &Transaction<'_>,
    source: &SessionTurnRecord,
) -> Result<Option<&'static str>> {
    const STALE: &str = "regeneration target is no longer the latest terminal turn";
    if !settled(&source.state) {
        return Ok(Some(STALE));
    }
    let head: String = tx.query_row(
        "SELECT id FROM session_turn WHERE session_id=? ORDER BY rowid DESC LIMIT 1",
        [&source.session_id],
        |r| r.get(0),
    )?;
    if head != source.id {
        return Ok(Some(STALE));
    }
    Ok(has_effects_tx(tx, source, true)?
        .then_some("regeneration cannot replay a turn with possible side effects"))
}

fn settled(state: &str) -> bool {
    matches!(state, "succeeded" | "failed" | "cancelled" | "interrupted")
}

fn has_effects_tx(
    tx: &Transaction<'_>,
    turn: &SessionTurnRecord,
    allow_children: bool,
) -> Result<bool> {
    let mut q = tx.prepare(
        "SELECT id,tool_name,descriptor_json,state,attempt_count,
                EXISTS(SELECT 1 FROM tool_execution_attempt a WHERE a.execution_id=e.id AND a.state='succeeded')
         FROM tool_execution e
         WHERE turn_id=? AND attempt_count>0",
    )?;
    let mut rows = q.query([&turn.id])?;
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        let name: String = row.get(1)?;
        let mut descriptor: Value = serde_json::from_str(&row.get::<_, String>(2)?)?;
        let state: String = row.get(3)?;
        let count: i64 = row.get(4)?;
        // A fenced pre-dispatch cancellation is proof even for a writing tool.
        if state == "cancelled" {
            let never_dispatched: i64 = tx.query_row(
            "SELECT count(*) FROM tool_execution_attempt WHERE execution_id=? AND state='cancelled'
             AND json_extract(error_json,'$.phase')='before_dispatch'", [&id], |r| r.get::<_, i64>(0),
            )?;
            if never_dispatched == count {
                continue;
            }
        }
        let binding = descriptor
            .as_object_mut()
            .and_then(|d| d.remove("runtimeBinding"));
        let Some(binding) = binding else {
            return Ok(true);
        };
        let Some(owner) = binding["implementationId"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
        else {
            return Ok(true);
        };
        if binding["implementationRevision"]
            .as_str()
            .is_none_or(|s| s.trim().is_empty())
            || descriptor["name"] != name
            || owner.starts_with("wanex.mcp.client:")
        {
            return Ok(true);
        }
        let entry = json!({"descriptor": descriptor, "runtimeBinding": binding});
        if !turn.execution_binding["toolSnapshot"]["tools"]
            .as_array()
            .is_some_and(|tools| tools.contains(&entry))
        {
            return Ok(true);
        }
        let effect = descriptor.get("userEffect");
        if descriptor["resultMode"] == "immediate"
            && descriptor.get("effectScope").is_none()
            && (effect.is_none()
                && (descriptor["risk"] == "read_only"
                    || crate::agent_tasks::is_public_query_binding(&entry))
                || effect.is_some_and(|e| e == "observation")
                    && (descriptor["risk"] == "external" || descriptor["risk"] == "read_only"))
        {
            continue;
        }
        // A user-supplied recovery result cannot certify what the implementation did.
        let single_success = state == "succeeded" && count == 1 && row.get::<_, bool>(5)?;
        if single_success
            && effect.is_none()
            && descriptor["risk"] == "mutating"
            && descriptor["resultMode"] == "immediate"
            && descriptor.get("effectScope").is_none()
            && descriptor["unchangedResult"]
                .as_object()
                .is_some_and(|o| !o.is_empty())
        {
            let raw: Option<String> = tx.query_row(
                "SELECT content_json FROM tool_execution WHERE id=?",
                [&id],
                |r| r.get(0),
            )?;
            if let Some(raw) = raw {
                let content: Value = serde_json::from_str(&raw)?;
                if content == json!([{"type":"json","value":descriptor["unchangedResult"]}]) {
                    continue;
                }
            }
        }
        if effect.is_none()
            && single_success
            && descriptor["risk"] == "mutating"
            && descriptor["effectScope"] == "authorization"
            && descriptor["idempotent"] == true
            && descriptor["concurrency"] == "exclusive"
            && descriptor["resultMode"] == "immediate"
        {
            continue;
        }
        if allow_children
            && effect.is_none()
            && count == 1
            && name == "agent_delegate"
            && owner == "wanex.runtime.agent-delegate"
            && descriptor["risk"] == "external"
            && descriptor["resultMode"] == "deferred"
            && settled(&state)
            && children_are_observations_tx(tx, turn, &id)?
        {
            continue;
        }
        return Ok(true);
    }
    Ok(false)
}

fn children_are_observations_tx(
    tx: &Transaction<'_>,
    parent: &SessionTurnRecord,
    execution: &str,
) -> Result<bool> {
    // Graph admission creates all nodes atomically. Count the expected tasks as
    // well as checking their durable identities so a missing child cannot pass.
    let mut q = tx.prepare(
        "SELECT json_array_length(e.input_json,'$.tasks'), n.state, n.payload_json, n.scheduler_job_id,
                EXISTS(SELECT 1 FROM workspace_task_run w WHERE w.id=json_extract(n.payload_json,'$.workspace.task_id'))
         FROM tool_execution e JOIN tool_execution_attempt a ON a.execution_id=e.id
         JOIN delegation_graph g ON g.idempotency_key='agent-tasks:'||e.id
         JOIN delegation_graph_node n ON n.graph_id=g.id
         JOIN session s ON s.id=json_extract(n.payload_json,'$.session_id') AND s.scope_kind='agent_task' AND s.scope_id=g.id
         WHERE e.id=? AND g.state IN ('succeeded','failed','cancelled') AND n.kind='agent_task'
         AND json_extract(g.metadata_json,'$.kind')='agent_tasks'
         AND json_extract(g.metadata_json,'$.parentSessionId')=e.session_id
         AND json_extract(g.metadata_json,'$.parentTurnId')=e.turn_id
         AND json_extract(g.metadata_json,'$.parentInputId')=e.input_id
         AND json_extract(g.metadata_json,'$.parentJobId')=?
         AND json_extract(g.metadata_json,'$.sourceMessageId')=e.source_message_id
         AND json_extract(g.metadata_json,'$.toolCallId')=e.tool_call_id
         AND json_extract(g.metadata_json,'$.toolExecutionId')=e.id
         AND json_extract(g.metadata_json,'$.toolAttemptId')=a.id
         AND json_extract(g.metadata_json,'$.sessionAttemptId')=a.session_attempt_id",
    )?;
    let mut rows = q.query(params![execution, parent.job_id])?;
    let mut seen = 0;
    let mut expected = None;
    while let Some(row) = rows.next()? {
        expected = row.get::<_, Option<i64>>(0)?;
        let state: String = row.get(1)?;
        let task: Value = serde_json::from_str(&row.get::<_, String>(2)?)?;
        let job: String = row.get(3)?;
        let Some(id) = task["turn_id"].as_str() else {
            return Ok(false);
        };
        let Some(turn) = super::get_optional_turn_tx(tx, id)? else {
            return Ok(false);
        };
        if !settled(&state)
            || !settled(&turn.state)
            || row.get::<_, bool>(4)?
            || turn.job_id != job
            || task["job_id"] != job
            || task["input_id"] != turn.primary_input_id
            || task["session_id"] != turn.session_id
            || has_effects_tx(tx, &turn, false)?
        {
            return Ok(false);
        }
        seen += 1;
    }
    Ok(seen > 0 && Some(seen) == expected)
}
