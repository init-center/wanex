use super::{
    repository::{
        get_plan_operation_by_idempotency_tx, get_plan_proposal_operation_tx, get_plan_proposal_tx,
        PLAN_PROPOSAL_SELECT,
    },
    source::require_exact_source_head_tx,
    validation::{
        operation_target_state, plan_revision_conflict, validate_create_plan_proposal,
        validate_existing_plan_operation, validate_existing_plan_proposal,
        validate_record_plan_proposal_operation,
    },
};
use crate::{
    event_store::append_event_tx, rows::row_to_plan_proposal,
    sessions::session_has_unfinished_work_tx, CreatePlanProposal, EventScope,
    PlanProposalOperationRecord, PlanProposalRecord, PlanProposalReferenceRecord, Result,
    SystemService, SystemServiceError,
};
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

fn insert_plan_references_tx(
    tx: &rusqlite::Transaction<'_>,
    proposal_id: &str,
    references: &[PlanProposalReferenceRecord],
    now: i64,
) -> Result<()> {
    for reference in references {
        tx.execute(
            "INSERT INTO plan_proposal_reference (
                proposal_id, kind, reference_id, role, metadata_json, created_at
             ) VALUES (?, ?, ?, ?, ?, ?)",
            params![
                proposal_id,
                reference.kind,
                reference.reference_id,
                reference.role.as_deref().unwrap_or(""),
                reference
                    .metadata
                    .as_ref()
                    .map(serde_json::to_string)
                    .transpose()?,
                now,
            ],
        )?;
    }
    Ok(())
}

impl SystemService {
    pub fn create_plan_proposal(&self, request: &CreatePlanProposal) -> Result<PlanProposalRecord> {
        validate_create_plan_proposal(request)?;
        let id = request
            .id
            .clone()
            .unwrap_or_else(|| format!("planp_{}", Uuid::now_v7()));
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;

        if let Some(record) = tx
            .query_row(
                &format!("{PLAN_PROPOSAL_SELECT} WHERE idempotency_key = ?"),
                params![request.idempotency_key],
                row_to_plan_proposal,
            )
            .optional()?
        {
            validate_existing_plan_proposal(&record, request)?;
            tx.commit()?;
            return Ok(record);
        }
        if let Some(record) = get_plan_proposal_tx(&tx, &id)? {
            validate_existing_plan_proposal(&record, request)?;
            tx.commit()?;
            return Ok(record);
        }

        require_exact_source_head_tx(&tx, request)?;
        if session_has_unfinished_work_tx(&tx, &request.source.session_id)? {
            return Err(SystemServiceError::Conflict(format!(
                "plan source session has unfinished work: {}",
                request.source.session_id
            )));
        }

        tx.execute(
            "INSERT INTO plan_proposal (
                id, principal_id, revision, source_session_id,
                source_head_sequence, source_head_message_id, source_head_turn_id,
                analysis_input_digest, planning_request_json,
                generation_endpoint_id, generation_endpoint_digest,
                generation_protocol_id, generation_provider_id, generation_model_id,
                generated_at, generation_output_digest, generation_output_json,
                title, summary, steps_json, references_json, state, idempotency_key,
                execution_input_id, execution_turn_id, execution_job_id,
                execution_binding_digest, execution_digest,
                execution_idempotency_key, execution_bound_at,
                created_at, updated_at, decided_at
             ) VALUES (
                ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                'open', ?, NULL, NULL, NULL, NULL, NULL, NULL, NULL, ?, ?, NULL
             )",
            params![
                id,
                request.principal_id,
                request.source.session_id,
                request.source.head_sequence,
                request.source.head_message_id,
                request.source.head_turn_id,
                request.source.analysis_input_digest,
                serde_json::to_string(&request.source.planning_request)?,
                request.generation.endpoint_id,
                request.generation.endpoint_digest,
                request.generation.protocol_id,
                request.generation.provider_id,
                request.generation.model_id,
                request.generation.generated_at,
                request.generation.output_digest,
                serde_json::to_string(&request.generation.output)?,
                request.content.title,
                request.content.summary,
                serde_json::to_string(&request.content.steps)?,
                serde_json::to_string(&request.content.references)?,
                request.idempotency_key,
                now,
                now,
            ],
        )?;
        insert_plan_references_tx(&tx, &id, &request.content.references, now)?;
        append_event_tx(
            &tx,
            &format!("evt_{}", Uuid::now_v7()),
            "plan.proposal.created",
            &EventScope {
                session_id: Some(request.source.session_id.clone()),
                plan_proposal_id: Some(id.clone()),
                ..EventScope::default()
            },
            &serde_json::json!({
                "proposalId": id,
                "principalId": request.principal_id,
                "revision": 1,
                "sourceSessionId": request.source.session_id,
                "sourceHeadSequence": request.source.head_sequence,
                "state": "open",
                "updatedAt": now
            }),
            now,
        )?;
        let record = get_plan_proposal_tx(&tx, &id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!("plan proposal insert missing: {id}"))
        })?;
        tx.commit()?;
        Ok(record)
    }

    pub fn record_plan_proposal_operation(
        &self,
        request: &crate::RecordPlanProposalOperation,
    ) -> Result<PlanProposalOperationRecord> {
        validate_record_plan_proposal_operation(request)?;
        let id = request
            .id
            .clone()
            .unwrap_or_else(|| format!("planop_{}", Uuid::now_v7()));
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;

        if let Some(existing) = get_plan_operation_by_idempotency_tx(&tx, &request.idempotency_key)?
        {
            validate_existing_plan_operation(&existing, request)?;
            tx.commit()?;
            return Ok(existing);
        }
        if let Some(existing) = get_plan_proposal_operation_tx(&tx, &id)? {
            validate_existing_plan_operation(&existing, request)?;
            tx.commit()?;
            return Ok(existing);
        }

        let proposal = get_plan_proposal_tx(&tx, &request.proposal_id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!(
                "plan proposal does not exist: {}",
                request.proposal_id
            ))
        })?;
        if proposal.revision != request.expected_revision {
            return Err(plan_revision_conflict(
                &request.proposal_id,
                request.expected_revision,
                proposal.revision,
            ));
        }
        if proposal.state != "open" {
            return Err(SystemServiceError::Conflict(format!(
                "plan proposal is not open: {}",
                request.proposal_id
            )));
        }
        let to_state = operation_target_state(&request.operation)?;
        let to_revision = proposal.revision + 1;
        let content_json = request
            .content
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;

        let updated = if request.operation == "revise" {
            let content = request.content.as_ref().ok_or_else(|| {
                SystemServiceError::Invariant(
                    "revise plan operation requires replacement content".to_string(),
                )
            })?;
            tx.execute(
                "UPDATE plan_proposal
                 SET revision = ?, title = ?, summary = ?, steps_json = ?,
                     references_json = ?, updated_at = ?
                 WHERE id = ? AND state = 'open' AND revision = ?",
                params![
                    to_revision,
                    content.title,
                    content.summary,
                    serde_json::to_string(&content.steps)?,
                    serde_json::to_string(&content.references)?,
                    now,
                    request.proposal_id,
                    request.expected_revision,
                ],
            )?
        } else {
            tx.execute(
                "UPDATE plan_proposal
                 SET revision = ?, state = ?, updated_at = ?, decided_at = ?
                 WHERE id = ? AND state = 'open' AND revision = ?",
                params![
                    to_revision,
                    to_state,
                    now,
                    now,
                    request.proposal_id,
                    request.expected_revision,
                ],
            )?
        };
        if updated != 1 {
            return Err(plan_revision_conflict(
                &request.proposal_id,
                request.expected_revision,
                proposal.revision,
            ));
        }
        if let Some(content) = &request.content {
            tx.execute(
                "DELETE FROM plan_proposal_reference WHERE proposal_id = ?",
                params![request.proposal_id],
            )?;
            insert_plan_references_tx(&tx, &request.proposal_id, &content.references, now)?;
        }
        tx.execute(
            "INSERT INTO plan_proposal_operation (
                id, proposal_id, operation, actor_kind, actor_id,
                from_state, to_state, from_revision, to_revision,
                content_json, reason, idempotency_key, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                id,
                request.proposal_id,
                request.operation,
                request.actor_kind,
                request.actor_id,
                proposal.state,
                to_state,
                proposal.revision,
                to_revision,
                content_json,
                request.reason,
                request.idempotency_key,
                now,
            ],
        )?;
        append_event_tx(
            &tx,
            &format!("evt_{}", Uuid::now_v7()),
            "plan.proposal.operation_recorded",
            &EventScope {
                session_id: Some(proposal.source.session_id.clone()),
                plan_proposal_id: Some(request.proposal_id.clone()),
                ..EventScope::default()
            },
            &serde_json::json!({
                "proposalId": request.proposal_id,
                "operationId": id,
                "operation": request.operation,
                "actorKind": request.actor_kind,
                "actorId": request.actor_id,
                "fromState": proposal.state,
                "toState": to_state,
                "fromRevision": proposal.revision,
                "toRevision": to_revision,
                "updatedAt": now
            }),
            now,
        )?;
        let record = get_plan_proposal_operation_tx(&tx, &id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!("plan operation insert missing: {id}"))
        })?;
        tx.commit()?;
        Ok(record)
    }
}
