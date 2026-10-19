use super::{
    repository::{
        collect_plan_operations, collect_plan_proposals, PLAN_PROPOSAL_OPERATION_SELECT,
        PLAN_PROPOSAL_SELECT,
    },
    validation::{
        validate_non_empty, validate_optional_non_empty, validate_optional_plan_state,
        validate_plan_reference_kind,
    },
};
use crate::{
    rows::{row_to_plan_proposal, row_to_plan_proposal_operation},
    ListPlanProposalOperations, ListPlanProposals, PlanProposalOperationRecord, PlanProposalRecord,
    Result, SystemService, SystemServiceError,
};
use rusqlite::{params, params_from_iter, OptionalExtension, ToSql};

impl SystemService {
    pub fn get_plan_proposal(&self, proposal_id: &str) -> Result<Option<PlanProposalRecord>> {
        validate_non_empty(proposal_id, "plan proposal id")?;
        let conn = self.connect()?;
        conn.query_row(
            &format!("{PLAN_PROPOSAL_SELECT} WHERE plan_proposal.id = ?"),
            params![proposal_id],
            row_to_plan_proposal,
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn list_plan_proposals(
        &self,
        request: &ListPlanProposals,
    ) -> Result<Vec<PlanProposalRecord>> {
        validate_optional_plan_state(request.state.as_deref())?;
        validate_optional_non_empty(request.principal_id.as_deref(), "principal_id")?;
        validate_optional_non_empty(request.source_session_id.as_deref(), "source_session_id")?;
        if request.reference_kind.is_some() != request.reference_id.is_some() {
            return Err(SystemServiceError::Invariant(
                "plan proposal reference_kind and reference_id must be provided together"
                    .to_string(),
            ));
        }
        if let Some(kind) = request.reference_kind.as_deref() {
            validate_plan_reference_kind(kind)?;
        }
        validate_optional_non_empty(request.reference_id.as_deref(), "reference_id")?;

        let mut sql = if request.reference_kind.is_some() {
            format!(
                "{PLAN_PROPOSAL_SELECT}
                 JOIN plan_proposal_reference ppr ON ppr.proposal_id = plan_proposal.id
                 WHERE 1 = 1"
            )
        } else {
            format!("{PLAN_PROPOSAL_SELECT} WHERE 1 = 1")
        };
        let mut values: Vec<Box<dyn ToSql>> = Vec::new();
        if let Some(principal_id) = &request.principal_id {
            sql.push_str(" AND plan_proposal.principal_id = ?");
            values.push(Box::new(principal_id.clone()));
        }
        if let Some(session_id) = &request.source_session_id {
            sql.push_str(" AND plan_proposal.source_session_id = ?");
            values.push(Box::new(session_id.clone()));
        }
        if let Some(state) = &request.state {
            sql.push_str(" AND plan_proposal.state = ?");
            values.push(Box::new(state.clone()));
        }
        if let (Some(reference_kind), Some(reference_id)) =
            (&request.reference_kind, &request.reference_id)
        {
            sql.push_str(" AND ppr.kind = ? AND ppr.reference_id = ?");
            values.push(Box::new(reference_kind.clone()));
            values.push(Box::new(reference_id.clone()));
        }
        sql.push_str(" ORDER BY plan_proposal.updated_at DESC, plan_proposal.id ASC LIMIT ?");
        values.push(Box::new(request.limit.unwrap_or(100).clamp(1, 1000)));

        let conn = self.connect()?;
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(
            params_from_iter(values.iter().map(|value| value.as_ref())),
            row_to_plan_proposal,
        )?;
        collect_plan_proposals(rows)
    }

    pub fn list_plan_proposal_operations(
        &self,
        request: &ListPlanProposalOperations,
    ) -> Result<Vec<PlanProposalOperationRecord>> {
        validate_non_empty(&request.proposal_id, "plan proposal operation proposal_id")?;
        let conn = self.connect()?;
        let mut stmt = conn.prepare(&format!(
            "{PLAN_PROPOSAL_OPERATION_SELECT}
             WHERE proposal_id = ? ORDER BY from_revision ASC, id ASC"
        ))?;
        let rows = stmt.query_map(params![request.proposal_id], row_to_plan_proposal_operation)?;
        collect_plan_operations(rows)
    }
}
