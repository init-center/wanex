use crate::{
    rows::{row_to_plan_proposal, row_to_plan_proposal_operation},
    PlanProposalOperationRecord, PlanProposalRecord, Result,
};
use rusqlite::{params, OptionalExtension};

pub(super) const PLAN_PROPOSAL_SELECT: &str = "SELECT
    plan_proposal.id, plan_proposal.principal_id, plan_proposal.revision,
    plan_proposal.source_session_id, plan_proposal.source_head_sequence,
    plan_proposal.source_head_message_id, plan_proposal.source_head_turn_id,
    plan_proposal.analysis_input_digest, plan_proposal.planning_request_json,
    plan_proposal.generation_endpoint_id, plan_proposal.generation_endpoint_digest,
    plan_proposal.generation_protocol_id, plan_proposal.generation_provider_id,
    plan_proposal.generation_model_id, plan_proposal.generated_at,
    plan_proposal.generation_output_digest, plan_proposal.generation_output_json,
    plan_proposal.title, plan_proposal.summary, plan_proposal.steps_json,
    plan_proposal.references_json, plan_proposal.state,
    plan_proposal.execution_input_id, plan_proposal.execution_turn_id,
    plan_proposal.execution_job_id, plan_proposal.execution_binding_digest,
    plan_proposal.execution_digest, plan_proposal.execution_bound_at,
    plan_proposal.created_at, plan_proposal.updated_at, plan_proposal.decided_at
 FROM plan_proposal";

pub(super) const PLAN_PROPOSAL_OPERATION_SELECT: &str = "SELECT
    id, proposal_id, operation, actor_kind, actor_id, from_state, to_state,
    from_revision, to_revision, content_json, reason, created_at
 FROM plan_proposal_operation";

pub(super) fn get_plan_proposal_tx(
    tx: &rusqlite::Transaction<'_>,
    proposal_id: &str,
) -> Result<Option<PlanProposalRecord>> {
    tx.query_row(
        &format!("{PLAN_PROPOSAL_SELECT} WHERE plan_proposal.id = ?"),
        params![proposal_id],
        row_to_plan_proposal,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_plan_proposal_operation_tx(
    tx: &rusqlite::Transaction<'_>,
    operation_id: &str,
) -> Result<Option<PlanProposalOperationRecord>> {
    tx.query_row(
        &format!("{PLAN_PROPOSAL_OPERATION_SELECT} WHERE id = ?"),
        params![operation_id],
        row_to_plan_proposal_operation,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_plan_operation_by_idempotency_tx(
    tx: &rusqlite::Transaction<'_>,
    idempotency_key: &str,
) -> Result<Option<PlanProposalOperationRecord>> {
    tx.query_row(
        &format!("{PLAN_PROPOSAL_OPERATION_SELECT} WHERE idempotency_key = ?"),
        params![idempotency_key],
        row_to_plan_proposal_operation,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn collect_plan_proposals(
    rows: impl Iterator<Item = rusqlite::Result<PlanProposalRecord>>,
) -> Result<Vec<PlanProposalRecord>> {
    rows.collect::<std::result::Result<Vec<_>, _>>()
        .map_err(Into::into)
}

pub(super) fn collect_plan_operations(
    rows: impl Iterator<Item = rusqlite::Result<PlanProposalOperationRecord>>,
) -> Result<Vec<PlanProposalOperationRecord>> {
    rows.collect::<std::result::Result<Vec<_>, _>>()
        .map_err(Into::into)
}
