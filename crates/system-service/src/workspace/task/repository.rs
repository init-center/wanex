use super::super::apply_claim::claim_token_hash;
use crate::event_store::append_event_tx;
use crate::{
    BeginWorkspaceTaskRun, EventScope, Result, SystemServiceError, WorkspaceTaskAttemptRecord,
    WorkspaceTaskClaimResult, WorkspaceTaskRunRecord, WorkspaceTaskRunSnapshot,
};
use rusqlite::{params, OptionalExtension, Transaction};
use serde_json::Value;
use uuid::Uuid;

pub(super) const RUN_SELECT: &str = "SELECT
    id, workspace_id, principal_id, access, repository_id, isolation_id,
    execution_environment_json, job_id, agent_id, state, base_revision, runtime_ref,
    execution_outcome, outcome, summary, resource_ids_json, changeset_id, proposal_id,
    failure_json, created_at, updated_at, finished_at,
    strategy, host_id, generation_key, root_id, root_device, root_inode, isolation_kind
 FROM workspace_task_run";

pub(super) const ATTEMPT_SELECT: &str = "SELECT
    id, run_id, owner_id, claim_token_sha256, kind, state,
    lease_expires_at, failure_json, started_at, updated_at, finished_at
 FROM workspace_task_attempt";

pub(super) fn existing_claim_result(
    tx: &Transaction<'_>,
    run: WorkspaceTaskRunRecord,
    request: &BeginWorkspaceTaskRun,
    token_hash: &str,
    now: i64,
) -> Result<WorkspaceTaskClaimResult> {
    if run.state == "released" {
        return Ok(WorkspaceTaskClaimResult {
            status: "already_terminal".to_string(),
            snapshot: snapshot_tx(tx, run)?,
        });
    }
    let active = get_active_attempt_tx(tx, &run.id)?;
    if run.state == "attention" {
        return Ok(WorkspaceTaskClaimResult {
            status: "busy".to_string(),
            snapshot: WorkspaceTaskRunSnapshot {
                run,
                active_attempt: active,
            },
        });
    }
    let Some(attempt) = get_attempt_tx(tx, &request.attempt_id)? else {
        return Ok(WorkspaceTaskClaimResult {
            status: "busy".to_string(),
            snapshot: WorkspaceTaskRunSnapshot {
                run,
                active_attempt: active,
            },
        });
    };
    if attempt.run_id != run.id
        || attempt.owner_id != request.owner_id
        || attempt.claim_token_sha256 != token_hash
        || attempt.kind != "execution"
    {
        return Err(SystemServiceError::Conflict(
            "workspace task begin replay changed attempt identity".to_string(),
        ));
    }
    let status = match active.as_ref() {
        Some(active) if active.id == attempt.id && active.lease_expires_at > now => "claimed",
        _ => "busy",
    };
    Ok(WorkspaceTaskClaimResult {
        status: status.to_string(),
        snapshot: WorkspaceTaskRunSnapshot {
            run,
            active_attempt: active,
        },
    })
}

pub(super) fn assert_same_run(
    run: &WorkspaceTaskRunRecord,
    request: &BeginWorkspaceTaskRun,
) -> Result<()> {
    if run.workspace_id != request.workspace_id
        || run.principal_id != request.principal_id
        || run.access != request.access
        || run.strategy != request.strategy
        || run.root_identity != request.root_identity
        || run.isolation_identity.id != request.isolation_identity.id
        || run.isolation_identity.kind != request.isolation_identity.kind
        || run.isolation_identity.repository_id != request.isolation_identity.repository_id
        || run.execution_environment != request.execution_environment
        || run.job_id != request.job_id
        || run.agent_id != request.agent_id
    {
        return Err(SystemServiceError::Conflict(format!(
            "workspace task run id already exists with different identity: {}",
            request.id
        )));
    }
    Ok(())
}

pub(super) fn snapshot_tx(
    tx: &Transaction<'_>,
    run: WorkspaceTaskRunRecord,
) -> Result<WorkspaceTaskRunSnapshot> {
    let active_attempt = get_active_attempt_tx(tx, &run.id)?;
    Ok(WorkspaceTaskRunSnapshot {
        run,
        active_attempt,
    })
}

pub(super) fn require_run_tx(tx: &Transaction<'_>, run_id: &str) -> Result<WorkspaceTaskRunRecord> {
    get_run_tx(tx, run_id)?.ok_or_else(|| {
        SystemServiceError::NotFound(format!("workspace task run does not exist: {run_id}"))
    })
}

pub(crate) fn get_run_tx(
    tx: &Transaction<'_>,
    run_id: &str,
) -> Result<Option<WorkspaceTaskRunRecord>> {
    tx.query_row(
        &format!("{RUN_SELECT} WHERE id = ?"),
        params![run_id],
        row_to_run,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_attempt_tx(
    tx: &Transaction<'_>,
    attempt_id: &str,
) -> Result<Option<WorkspaceTaskAttemptRecord>> {
    tx.query_row(
        &format!("{ATTEMPT_SELECT} WHERE id = ?"),
        params![attempt_id],
        row_to_attempt,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_active_attempt_tx(
    tx: &Transaction<'_>,
    run_id: &str,
) -> Result<Option<WorkspaceTaskAttemptRecord>> {
    tx.query_row(
        &format!("{ATTEMPT_SELECT} WHERE run_id = ? AND state = 'active'"),
        params![run_id],
        row_to_attempt,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_active_attempts_by_run_tx(
    tx: &Transaction<'_>,
    run_ids: &[&str],
) -> Result<std::collections::HashMap<String, WorkspaceTaskAttemptRecord>> {
    use rusqlite::{params_from_iter, types::Value as SqlValue};
    use std::collections::HashMap;
    if run_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let placeholders = vec!["?"; run_ids.len()].join(", ");
    let mut stmt = tx.prepare(&format!(
        "{ATTEMPT_SELECT} WHERE state = 'active' AND run_id IN ({placeholders})"
    ))?;
    let sql_params = run_ids
        .iter()
        .map(|id| SqlValue::Text((*id).to_string()))
        .collect::<Vec<_>>();
    let rows = stmt.query_map(params_from_iter(sql_params), row_to_attempt)?;
    let mut map = HashMap::with_capacity(run_ids.len());
    for row in rows {
        let attempt = row?;
        map.insert(attempt.run_id.clone(), attempt);
    }
    Ok(map)
}

pub(super) fn require_live_attempt_tx(
    tx: &Transaction<'_>,
    run_id: &str,
    attempt_id: &str,
    claim_token: &str,
    now: i64,
) -> Result<WorkspaceTaskAttemptRecord> {
    let attempt = get_attempt_tx(tx, attempt_id)?.ok_or_else(|| {
        SystemServiceError::Conflict("workspace task attempt does not exist".to_string())
    })?;
    if attempt.run_id != run_id
        || attempt.state != "active"
        || attempt.claim_token_sha256 != claim_token_hash(claim_token)
        || attempt.lease_expires_at <= now
    {
        return Err(SystemServiceError::Conflict(
            "workspace task attempt is not the live exact owner".to_string(),
        ));
    }
    Ok(attempt)
}

pub(super) fn require_exact_attempt_tx(
    tx: &Transaction<'_>,
    run_id: &str,
    attempt_id: &str,
    claim_token: &str,
) -> Result<WorkspaceTaskAttemptRecord> {
    let attempt = get_attempt_tx(tx, attempt_id)?.ok_or_else(|| {
        SystemServiceError::Conflict("workspace task attempt does not exist".to_string())
    })?;
    if attempt.run_id != run_id || attempt.claim_token_sha256 != claim_token_hash(claim_token) {
        return Err(SystemServiceError::Conflict(
            "workspace task attempt identity does not match".to_string(),
        ));
    }
    Ok(attempt)
}

pub(super) fn finish_attempt_tx(
    tx: &Transaction<'_>,
    attempt_id: &str,
    state: &str,
    failure: Option<&Value>,
    now: i64,
) -> Result<()> {
    tx.execute(
        "UPDATE workspace_task_attempt
         SET state = ?, failure_json = ?, updated_at = ?, finished_at = ?
         WHERE id = ? AND state = 'active'",
        params![
            state,
            failure.map(serde_json::to_string).transpose()?,
            now,
            now,
            attempt_id
        ],
    )?;
    Ok(())
}

pub(super) fn row_to_run(row: &rusqlite::Row<'_>) -> rusqlite::Result<WorkspaceTaskRunRecord> {
    let execution_environment_json: String = row.get(6)?;
    let resources_json: String = row.get(15)?;
    let failure_json: Option<String> = row.get(18)?;
    Ok(WorkspaceTaskRunRecord {
        id: row.get(0)?,
        workspace_id: row.get(1)?,
        principal_id: row.get(2)?,
        access: row.get(3)?,
        strategy: row.get(22)?,
        root_identity: crate::WorkspaceTaskRootIdentity {
            host_id: row.get(23)?,
            generation_key: row.get(24)?,
            root_id: row.get(25)?,
            device: row.get(26)?,
            inode: row.get(27)?,
        },
        isolation_identity: crate::WorkspaceTaskIsolationIdentity {
            id: row.get(5)?,
            kind: row.get(28)?,
            repository_id: row.get(4)?,
            base_revision: row.get(10)?,
            runtime_ref: row.get(11)?,
        },
        execution_environment: serde_json::from_str(&execution_environment_json).map_err(
            |error| {
                rusqlite::Error::FromSqlConversionFailure(
                    6,
                    rusqlite::types::Type::Text,
                    Box::new(error),
                )
            },
        )?,
        job_id: row.get(7)?,
        agent_id: row.get(8)?,
        state: row.get(9)?,
        execution_outcome: row.get(12)?,
        outcome: row.get(13)?,
        summary: row.get(14)?,
        resource_ids: serde_json::from_str(&resources_json).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                15,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?,
        changeset_id: row.get(16)?,
        proposal_id: row.get(17)?,
        failure: failure_json
            .map(|raw| serde_json::from_str(&raw))
            .transpose()
            .map_err(|error| {
                rusqlite::Error::FromSqlConversionFailure(
                    18,
                    rusqlite::types::Type::Text,
                    Box::new(error),
                )
            })?,
        created_at: row.get(19)?,
        updated_at: row.get(20)?,
        finished_at: row.get(21)?,
    })
}

pub(super) fn row_to_attempt(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<WorkspaceTaskAttemptRecord> {
    let failure_json: Option<String> = row.get(7)?;
    Ok(WorkspaceTaskAttemptRecord {
        id: row.get(0)?,
        run_id: row.get(1)?,
        owner_id: row.get(2)?,
        claim_token_sha256: row.get(3)?,
        kind: row.get(4)?,
        state: row.get(5)?,
        lease_expires_at: row.get(6)?,
        failure: failure_json
            .map(|raw| serde_json::from_str(&raw))
            .transpose()
            .map_err(|error| {
                rusqlite::Error::FromSqlConversionFailure(
                    7,
                    rusqlite::types::Type::Text,
                    Box::new(error),
                )
            })?,
        started_at: row.get(8)?,
        updated_at: row.get(9)?,
        finished_at: row.get(10)?,
    })
}

pub(super) fn append_task_event(
    tx: &Transaction<'_>,
    event_type: &str,
    run_id: &str,
    state: &str,
    now: i64,
) -> Result<()> {
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        event_type,
        &EventScope::default(),
        &serde_json::json!({ "runId": run_id, "state": state, "updatedAt": now }),
        now,
    )
}

pub(super) fn collect<T>(rows: impl Iterator<Item = rusqlite::Result<T>>) -> Result<Vec<T>> {
    let mut records = Vec::new();
    for row in rows {
        records.push(row?);
    }
    Ok(records)
}
