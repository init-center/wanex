use super::{
    repository::{
        append_objective_state_event_tx, count_objective_attempts_tx,
        find_objective_attempt_by_key_tx, find_state_command_tx, get_objective_attempt_tx,
        get_objective_tx, record_state_command_tx, update_objective_tx,
    },
    validation::{
        digest_request, objective_limit_reason_tx, objective_revision_conflict,
        require_matching_digest, require_objective_revision, validate_admit_objective_attempt,
        validate_attempt_trigger, validate_objective_turn, validate_state_command,
    },
};
use crate::{
    budget::reserve_remaining_objective_budget_tx,
    event_store::append_event_tx,
    sessions::{session_has_unfinished_work_tx, submit_session_turn_tx},
    AdmitObjectiveAttempt, AdmitObjectiveAttemptReceipt, EventScope, ObjectiveAttemptRecord,
    Result, SubmitSessionTurnReceipt, SystemService, SystemServiceError,
};
use rusqlite::params;
use uuid::Uuid;

fn validate_attempt_submission(
    attempt: &ObjectiveAttemptRecord,
    submission: &SubmitSessionTurnReceipt,
) -> Result<()> {
    if attempt.input_id != submission.admission.input_id
        || attempt.turn_id != submission.turn.id
        || attempt.job_id != submission.job.id
        || attempt.execution_binding_digest != submission.turn.execution_binding_digest
        || attempt.budget_grant_id != submission.job.budget_grant_id
    {
        return Err(SystemServiceError::Invariant(
            "objective attempt idempotency resolved to a different Turn binding".to_string(),
        ));
    }
    Ok(())
}

fn validate_existing_attempt_tx(
    tx: &rusqlite::Transaction<'_>,
    attempt: &ObjectiveAttemptRecord,
    request: &AdmitObjectiveAttempt,
    request_digest: &str,
) -> Result<()> {
    if attempt.objective_id != request.objective_id
        || attempt.trigger != request.trigger
        || attempt.idempotency_key != request.idempotency_key
    {
        return Err(SystemServiceError::Invariant(
            "objective attempt idempotency key was reused".to_string(),
        ));
    }
    let stored_digest: String = tx.query_row(
        "SELECT request_digest FROM objective_attempt WHERE id = ?",
        params![attempt.id],
        |row| row.get(0),
    )?;
    require_matching_digest(&stored_digest, request_digest, "objective attempt")
}

impl SystemService {
    pub fn admit_objective_attempt(
        &self,
        request: &AdmitObjectiveAttempt,
    ) -> Result<AdmitObjectiveAttemptReceipt> {
        validate_admit_objective_attempt(request)?;
        let request_digest = digest_request(request)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;

        if let Some(existing) = find_objective_attempt_by_key_tx(&tx, &request.idempotency_key)? {
            validate_existing_attempt_tx(&tx, &existing, request, &request_digest)?;
            // The first admission may reserve a budget grant and inject it into
            // the durable Turn. Reconstruct that admission-owned field before
            // replaying the exact Session Turn request.
            let mut turn = request.turn.clone();
            if turn.budget_grant_id.is_none() {
                turn.budget_grant_id = existing.budget_grant_id.clone();
            }
            let submission = submit_session_turn_tx(&tx, &turn, now)?;
            validate_attempt_submission(&existing, &submission)?;
            let objective = get_objective_tx(&tx, &request.objective_id)?;
            tx.commit()?;
            return Ok(AdmitObjectiveAttemptReceipt::Admitted {
                objective: Box::new(objective),
                attempt: existing,
                submission: Box::new(submission),
            });
        }
        if let Some(existing) = find_state_command_tx(&tx, &request.idempotency_key)? {
            validate_state_command(
                &existing,
                &request.objective_id,
                "admit_limit",
                &request_digest,
            )?;
            let objective = get_objective_tx(&tx, &request.objective_id)?;
            tx.commit()?;
            return Ok(AdmitObjectiveAttemptReceipt::LimitReached { objective });
        }

        let objective = get_objective_tx(&tx, &request.objective_id)?;
        require_objective_revision(&objective, request.expected_revision)?;
        if objective.state != "active" {
            return Err(SystemServiceError::Conflict(format!(
                "objective is not eligible for admission: {}",
                objective.state
            )));
        }
        if objective.active_attempt_id.is_some() {
            return Err(SystemServiceError::Conflict(
                "objective already has an active attempt".to_string(),
            ));
        }
        validate_objective_turn(&objective, request)?;
        if session_has_unfinished_work_tx(&tx, &objective.session_id)? {
            return Err(SystemServiceError::Conflict(format!(
                "objective session has unfinished work: {}",
                objective.session_id
            )));
        }
        let attempt_number = count_objective_attempts_tx(&tx, &objective.id)? + 1;
        validate_attempt_trigger(request.trigger.as_str(), attempt_number)?;
        if let Some(reason_code) = objective_limit_reason_tx(&tx, &objective, attempt_number, now)?
        {
            let updated = update_objective_tx(
                &tx,
                &objective,
                "limit_reached",
                reason_code,
                None,
                None,
                true,
                now,
            )?;
            record_state_command_tx(
                &tx,
                &request.idempotency_key,
                &objective,
                &updated,
                "admit_limit",
                &request_digest,
                now,
            )?;
            append_objective_state_event_tx(&tx, &objective, &updated, "admit_limit", now)?;
            tx.commit()?;
            return Ok(AdmitObjectiveAttemptReceipt::LimitReached { objective: updated });
        }

        let budget_grant = match &objective.stop_policy.budget {
            Some(limit) => reserve_remaining_objective_budget_tx(
                &tx,
                &objective.id,
                &objective.principal_id,
                limit,
                &format!("objective:{}:{}", objective.id, request.idempotency_key),
                objective.stop_policy.deadline_at,
                now,
            )?,
            None => None,
        };
        if objective.stop_policy.budget.is_some() && budget_grant.is_none() {
            let updated = update_objective_tx(
                &tx,
                &objective,
                "limit_reached",
                "budget",
                None,
                None,
                true,
                now,
            )?;
            record_state_command_tx(
                &tx,
                &request.idempotency_key,
                &objective,
                &updated,
                "admit_limit",
                &request_digest,
                now,
            )?;
            append_objective_state_event_tx(&tx, &objective, &updated, "admit_limit", now)?;
            tx.commit()?;
            return Ok(AdmitObjectiveAttemptReceipt::LimitReached { objective: updated });
        }

        let mut turn = request.turn.clone();
        turn.budget_grant_id = budget_grant.as_ref().map(|grant| grant.id.clone());
        let submission = submit_session_turn_tx(&tx, &turn, now)?;
        let attempt_id = format!("objectiveatt_{}", Uuid::now_v7());
        tx.execute(
            "INSERT INTO objective_attempt (
                id, objective_id, attempt_number, input_id, turn_id, job_id,
                execution_binding_digest, trigger, budget_grant_id, request_digest,
                idempotency_key, bound_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                attempt_id,
                objective.id,
                attempt_number,
                submission.admission.input_id,
                submission.turn.id,
                submission.job.id,
                submission.turn.execution_binding_digest,
                request.trigger,
                budget_grant.as_ref().map(|grant| grant.id.as_str()),
                request_digest,
                request.idempotency_key,
                now,
            ],
        )?;
        let changed = tx.execute(
            "UPDATE objective
             SET active_attempt_id = ?, revision = revision + 1, updated_at = ?
             WHERE id = ? AND revision = ? AND state = 'active'
               AND active_attempt_id IS NULL",
            params![attempt_id, now, objective.id, objective.revision],
        )?;
        if changed != 1 {
            return Err(objective_revision_conflict(
                &objective.id,
                objective.revision,
            ));
        }
        let attempt = get_objective_attempt_tx(&tx, &attempt_id)?;
        let updated = get_objective_tx(&tx, &objective.id)?;
        append_event_tx(
            &tx,
            &format!("evt_{}", Uuid::now_v7()),
            "objective.attempt.admitted",
            &EventScope {
                session_id: Some(updated.session_id.clone()),
                turn_id: Some(attempt.turn_id.clone()),
                input_id: Some(attempt.input_id.clone()),
                objective_id: Some(updated.id.clone()),
                ..EventScope::default()
            },
            &serde_json::json!({
                "objectiveId": updated.id,
                "attemptId": attempt.id,
                "attemptNumber": attempt.attempt_number,
                "inputId": attempt.input_id,
                "turnId": attempt.turn_id,
                "jobId": attempt.job_id,
                "revision": updated.revision,
                "boundAt": now
            }),
            now,
        )?;
        tx.commit()?;
        Ok(AdmitObjectiveAttemptReceipt::Admitted {
            objective: Box::new(updated),
            attempt,
            submission: Box::new(submission),
        })
    }
}
