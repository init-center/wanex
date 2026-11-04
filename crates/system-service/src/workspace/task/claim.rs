use super::super::apply_claim::claim_token_hash;
use super::repository::{
    append_task_event, assert_same_run, existing_claim_result, get_active_attempt_tx,
    get_attempt_tx, get_run_tx, require_live_attempt_tx, require_run_tx, snapshot_tx,
};
use super::validation::{
    checked_lease, validate_begin, validate_claim, validate_continuation, validate_identity,
    validate_lease,
};
use crate::{
    BeginWorkspaceTaskRun, ClaimWorkspaceTaskContinuation, ClaimWorkspaceTaskRecovery,
    RenewWorkspaceTaskRun, Result, SystemService, SystemServiceError, WorkspaceTaskAttemptRecord,
    WorkspaceTaskClaimResult,
};
use rusqlite::params;

impl SystemService {
    pub fn begin_workspace_task_run(
        &self,
        request: &BeginWorkspaceTaskRun,
    ) -> Result<WorkspaceTaskClaimResult> {
        validate_begin(request)?;
        let token_hash = claim_token_hash(&request.claim_token);
        let now = crate::util::now_ms();
        let lease_expires_at = checked_lease(now, request.lease_ms)?;
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;

        crate::agent_tasks::validate_workspace_task_tx(&tx, request)?;
        if let Some(existing) = get_run_tx(&tx, &request.id)? {
            assert_same_run(&existing, request)?;
            let result = existing_claim_result(&tx, existing, request, &token_hash, now)?;
            tx.commit()?;
            return Ok(result);
        }
        if get_attempt_tx(&tx, &request.attempt_id)?.is_some() {
            return Err(SystemServiceError::Conflict(format!(
                "workspace task attempt id is already used: {}",
                request.attempt_id
            )));
        }
        tx.execute(
            "INSERT INTO workspace_task_run (
                id, workspace_id, principal_id, access, repository_id, isolation_id,
                execution_environment_json, job_id, agent_id, state,
                resource_ids_json, created_at, updated_at,
                strategy, host_id, generation_key, root_id, root_device, root_inode, isolation_kind
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'preparing', '[]', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                request.id,
                request.workspace_id,
                request.principal_id,
                request.access,
                request.isolation_identity.repository_id,
                request.isolation_identity.id,
                serde_json::to_string(&request.execution_environment)?,
                request.job_id,
                request.agent_id,
                now,
                now,
                request.strategy,
                request.root_identity.host_id,
                request.root_identity.generation_key,
                request.root_identity.root_id,
                request.root_identity.device,
                request.root_identity.inode,
                request.isolation_identity.kind
            ],
        )?;
        tx.execute(
            "INSERT INTO workspace_task_attempt (
                id, run_id, owner_id, claim_token_sha256, kind, state,
                lease_expires_at, started_at, updated_at
             ) VALUES (?, ?, ?, ?, 'execution', 'active', ?, ?, ?)",
            params![
                request.attempt_id,
                request.id,
                request.owner_id,
                token_hash,
                lease_expires_at,
                now,
                now
            ],
        )?;
        append_task_event(
            &tx,
            "workspace.task_run.begun",
            &request.id,
            "preparing",
            now,
        )?;
        let snapshot = snapshot_tx(&tx, require_run_tx(&tx, &request.id)?)?;
        tx.commit()?;
        Ok(WorkspaceTaskClaimResult {
            status: "claimed".to_string(),
            snapshot,
        })
    }

    pub fn claim_workspace_task_recovery(
        &self,
        request: &ClaimWorkspaceTaskRecovery,
    ) -> Result<WorkspaceTaskClaimResult> {
        validate_claim(
            &request.run_id,
            &request.attempt_id,
            &request.owner_id,
            &request.claim_token,
            request.lease_ms,
        )?;
        let now = crate::util::now_ms();
        let lease_expires_at = checked_lease(now, request.lease_ms)?;
        let token_hash = claim_token_hash(&request.claim_token);
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        let run = require_run_tx(&tx, &request.run_id)?;
        if run.state == "released" {
            let snapshot = snapshot_tx(&tx, run)?;
            tx.commit()?;
            return Ok(WorkspaceTaskClaimResult {
                status: "already_terminal".to_string(),
                snapshot,
            });
        }
        if run.state == "attention" {
            return Err(SystemServiceError::Conflict(
                "workspace task attention requires an explicit resolution policy".to_string(),
            ));
        }
        if let Some(active) = get_active_attempt_tx(&tx, &request.run_id)? {
            if active.lease_expires_at > now {
                let snapshot = snapshot_tx(&tx, run)?;
                tx.commit()?;
                return Ok(WorkspaceTaskClaimResult {
                    status: "busy".to_string(),
                    snapshot,
                });
            }
            tx.execute(
                "UPDATE workspace_task_attempt
                 SET state = 'expired', failure_json = ?, updated_at = ?, finished_at = ?
                 WHERE id = ? AND state = 'active'",
                params![
                    serde_json::to_string(&serde_json::json!({
                        "type": "workspace_task.lease_expired"
                    }))?,
                    now,
                    now,
                    active.id
                ],
            )?;
        }
        if get_attempt_tx(&tx, &request.attempt_id)?.is_some() {
            return Err(SystemServiceError::Conflict(format!(
                "workspace task attempt id is already used: {}",
                request.attempt_id
            )));
        }
        tx.execute(
            "INSERT INTO workspace_task_attempt (
                id, run_id, owner_id, claim_token_sha256, kind, state,
                lease_expires_at, started_at, updated_at
             ) VALUES (?, ?, ?, ?, 'recovery', 'active', ?, ?, ?)",
            params![
                request.attempt_id,
                request.run_id,
                request.owner_id,
                token_hash,
                lease_expires_at,
                now,
                now
            ],
        )?;
        append_task_event(
            &tx,
            "workspace.task_run.recovery_claimed",
            &request.run_id,
            &run.state,
            now,
        )?;
        let snapshot = snapshot_tx(&tx, require_run_tx(&tx, &request.run_id)?)?;
        tx.commit()?;
        Ok(WorkspaceTaskClaimResult {
            status: "claimed".to_string(),
            snapshot,
        })
    }

    pub fn claim_workspace_task_continuation(
        &self,
        request: &ClaimWorkspaceTaskContinuation,
    ) -> Result<WorkspaceTaskClaimResult> {
        validate_continuation(request)?;
        let now = crate::util::now_ms();
        let lease_expires_at = checked_lease(now, request.lease_ms)?;
        let token_hash = claim_token_hash(&request.claim_token);
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        let run = require_run_tx(&tx, &request.run_id)?;

        if run.state == "released" {
            let snapshot = snapshot_tx(&tx, run)?;
            tx.commit()?;
            return Ok(WorkspaceTaskClaimResult {
                status: "already_terminal".to_string(),
                snapshot,
            });
        }

        if run.state != "attention" {
            if let Some(active) = get_active_attempt_tx(&tx, &request.run_id)? {
                if active.id == request.attempt_id
                    && active.owner_id == request.owner_id
                    && active.claim_token_sha256 == token_hash
                    && active.kind == "continuation"
                {
                    let snapshot = snapshot_tx(&tx, run)?;
                    tx.commit()?;
                    return Ok(WorkspaceTaskClaimResult {
                        status: "claimed".to_string(),
                        snapshot,
                    });
                }
                let snapshot = snapshot_tx(&tx, run)?;
                tx.commit()?;
                return Ok(WorkspaceTaskClaimResult {
                    status: "busy".to_string(),
                    snapshot,
                });
            }
            return Err(SystemServiceError::Conflict(
                "workspace task continuation requires an attention task".to_string(),
            ));
        }

        if run.changeset_id.is_some() || run.proposal_id.is_some() {
            return Err(SystemServiceError::Conflict(
                "workspace task with proposed changes cannot be continued as execution".to_string(),
            ));
        }
        if run.execution_environment != request.execution_environment {
            return Err(SystemServiceError::Conflict(
                "workspace task continuation execution environment changed".to_string(),
            ));
        }
        if get_active_attempt_tx(&tx, &request.run_id)?.is_some() {
            return Err(SystemServiceError::Invariant(
                "workspace task attention unexpectedly has an active attempt".to_string(),
            ));
        }
        if get_attempt_tx(&tx, &request.attempt_id)?.is_some() {
            return Err(SystemServiceError::Conflict(format!(
                "workspace task attempt id is already used: {}",
                request.attempt_id
            )));
        }

        tx.execute(
            "INSERT INTO workspace_task_attempt (
                id, run_id, owner_id, claim_token_sha256, kind, state,
                lease_expires_at, started_at, updated_at
             ) VALUES (?, ?, ?, ?, 'continuation', 'active', ?, ?, ?)",
            params![
                request.attempt_id,
                request.run_id,
                request.owner_id,
                token_hash,
                lease_expires_at,
                now,
                now
            ],
        )?;
        tx.execute(
            "UPDATE workspace_task_run
             SET state = CASE WHEN strategy = 'git_worktree' AND base_revision IS NULL
                              THEN 'preparing' ELSE 'active' END,
                 execution_outcome = NULL, outcome = NULL,
                 summary = NULL, failure_json = NULL, updated_at = ?, finished_at = NULL
             WHERE id = ? AND state = 'attention'",
            params![now, request.run_id],
        )?;
        append_task_event(
            &tx,
            "workspace.task_run.continuation_claimed",
            &request.run_id,
            if run.strategy == "git_worktree" && run.isolation_identity.base_revision.is_none() {
                "preparing"
            } else {
                "active"
            },
            now,
        )?;
        let snapshot = snapshot_tx(&tx, require_run_tx(&tx, &request.run_id)?)?;
        tx.commit()?;
        Ok(WorkspaceTaskClaimResult {
            status: "claimed".to_string(),
            snapshot,
        })
    }

    pub fn renew_workspace_task_run(
        &self,
        request: &RenewWorkspaceTaskRun,
    ) -> Result<WorkspaceTaskAttemptRecord> {
        validate_identity(&request.run_id, &request.attempt_id, &request.claim_token)?;
        validate_lease(request.lease_ms)?;
        let now = crate::util::now_ms();
        let lease_expires_at = checked_lease(now, request.lease_ms)?;
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        require_run_tx(&tx, &request.run_id)?;
        require_live_attempt_tx(
            &tx,
            &request.run_id,
            &request.attempt_id,
            &request.claim_token,
            now,
        )?;
        tx.execute(
            "UPDATE workspace_task_attempt SET lease_expires_at = ?, updated_at = ?
             WHERE id = ? AND run_id = ? AND state = 'active'",
            params![lease_expires_at, now, request.attempt_id, request.run_id],
        )?;
        let attempt = get_attempt_tx(&tx, &request.attempt_id)?.ok_or_else(|| {
            SystemServiceError::Invariant("workspace task renewal lost attempt".to_string())
        })?;
        tx.commit()?;
        Ok(attempt)
    }
}
