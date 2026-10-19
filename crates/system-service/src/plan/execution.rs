use super::{
    repository::get_plan_proposal_tx,
    source::require_exact_source_record_head_tx,
    validation::{digest_json, plan_revision_conflict, validate_execute_approved_plan},
};
use crate::{
    event_store::append_event_tx,
    sessions::{session_has_unfinished_work_tx, submit_session_turn_tx},
    EventScope, ExecuteApprovedPlan, ExecuteApprovedPlanReceipt, Result, SubmitSessionTurnReceipt,
    SystemService, SystemServiceError,
};
use rusqlite::params;
use uuid::Uuid;

fn validate_existing_plan_submission(
    binding: &crate::PlanProposalExecutionBindingRecord,
    submission: &SubmitSessionTurnReceipt,
    request: &crate::SubmitSessionTurn,
) -> Result<()> {
    if binding.input_id != submission.admission.input_id
        || binding.turn_id != submission.turn.id
        || binding.job_id != submission.job.id
        || binding.execution_binding_digest != submission.turn.execution_binding_digest
        || submission.turn.execution_binding != request.execution_binding
        || submission.turn.max_steps != request.max_steps.unwrap_or(32)
        || submission.turn.regenerates_turn_id != request.regenerates_turn_id
        || request
            .id
            .as_ref()
            .is_some_and(|id| id != &binding.input_id)
        || request
            .turn_id
            .as_ref()
            .is_some_and(|id| id != &binding.turn_id)
        || request
            .job_id
            .as_ref()
            .is_some_and(|id| id != &binding.job_id)
    {
        return Err(SystemServiceError::Invariant(
            "conflicting repeated approved plan execution".to_string(),
        ));
    }
    Ok(())
}

fn plan_execution_digest(
    proposal_id: &str,
    revision: i64,
    submission: &SubmitSessionTurnReceipt,
) -> Result<String> {
    digest_json(&serde_json::json!({
        "proposalId": proposal_id,
        "revision": revision,
        "inputId": submission.admission.input_id,
        "turnId": submission.turn.id,
        "jobId": submission.job.id,
        "executionBindingDigest": submission.turn.execution_binding_digest
    }))
}

impl SystemService {
    pub fn execute_approved_plan(
        &self,
        request: &ExecuteApprovedPlan,
    ) -> Result<ExecuteApprovedPlanReceipt> {
        validate_execute_approved_plan(request)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        let proposal = get_plan_proposal_tx(&tx, &request.proposal_id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!(
                "plan proposal does not exist: {}",
                request.proposal_id
            ))
        })?;
        if proposal.state != "approved" {
            return Err(SystemServiceError::Conflict(format!(
                "plan proposal is not approved: {}",
                request.proposal_id
            )));
        }
        if proposal.revision != request.expected_revision {
            return Err(plan_revision_conflict(
                &request.proposal_id,
                request.expected_revision,
                proposal.revision,
            ));
        }
        if request.turn.session_id != proposal.source.session_id {
            return Err(SystemServiceError::Invariant(
                "plan execution turn must target the source session".to_string(),
            ));
        }

        if let Some(existing_binding) = &proposal.execution {
            let existing_key: String = tx.query_row(
                "SELECT execution_idempotency_key FROM plan_proposal WHERE id = ?",
                params![request.proposal_id],
                |row| row.get(0),
            )?;
            if existing_key != request.idempotency_key {
                return Err(SystemServiceError::Conflict(format!(
                    "plan proposal already has an execution binding: {}",
                    request.proposal_id
                )));
            }
            let submission = submit_session_turn_tx(&tx, &request.turn, now)?;
            validate_existing_plan_submission(existing_binding, &submission, &request.turn)?;
            tx.commit()?;
            return Ok(ExecuteApprovedPlanReceipt {
                proposal,
                submission,
            });
        }

        require_exact_source_record_head_tx(&tx, &proposal)?;
        if session_has_unfinished_work_tx(&tx, &proposal.source.session_id)? {
            return Err(SystemServiceError::Conflict(format!(
                "plan source session has unfinished work: {}",
                proposal.source.session_id
            )));
        }

        let submission = submit_session_turn_tx(&tx, &request.turn, now)?;
        let execution_digest = plan_execution_digest(&proposal.id, proposal.revision, &submission)?;
        let updated = tx.execute(
            "UPDATE plan_proposal
             SET execution_input_id = ?, execution_turn_id = ?, execution_job_id = ?,
                 execution_binding_digest = ?, execution_digest = ?,
                 execution_idempotency_key = ?, execution_bound_at = ?, updated_at = ?
             WHERE id = ? AND state = 'approved' AND revision = ?
               AND execution_input_id IS NULL",
            params![
                submission.admission.input_id,
                submission.turn.id,
                submission.job.id,
                submission.turn.execution_binding_digest,
                execution_digest,
                request.idempotency_key,
                now,
                now,
                request.proposal_id,
                request.expected_revision,
            ],
        )?;
        if updated != 1 {
            return Err(SystemServiceError::Conflict(format!(
                "plan proposal execution binding changed concurrently: {}",
                request.proposal_id
            )));
        }
        append_event_tx(
            &tx,
            &format!("evt_{}", Uuid::now_v7()),
            "plan.proposal.execution_bound",
            &EventScope {
                session_id: Some(proposal.source.session_id.clone()),
                turn_id: Some(submission.turn.id.clone()),
                input_id: Some(submission.admission.input_id.clone()),
                plan_proposal_id: Some(proposal.id.clone()),
                ..EventScope::default()
            },
            &serde_json::json!({
                "proposalId": proposal.id,
                "revision": proposal.revision,
                "inputId": submission.admission.input_id,
                "turnId": submission.turn.id,
                "jobId": submission.job.id,
                "executionDigest": execution_digest,
                "boundAt": now
            }),
            now,
        )?;
        let proposal = get_plan_proposal_tx(&tx, &request.proposal_id)?.ok_or_else(|| {
            SystemServiceError::Invariant(
                "executed plan proposal disappeared in transaction".to_string(),
            )
        })?;
        tx.commit()?;
        Ok(ExecuteApprovedPlanReceipt {
            proposal,
            submission,
        })
    }
}
