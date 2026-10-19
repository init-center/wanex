use super::{
    conversation::settle_linked_conversation_tx,
    repository::{get_operation_tx, get_optional_operation_tx},
    validation::{
        ensure_lease, ensure_successful_poll_source, is_terminal, validate_completed_poll_outcome,
        validate_terminal_outcome, validate_terminal_poll_outcome,
    },
};
use crate::{
    event_store::append_event_tx, CompleteMediaGenerationOperation, EventScope,
    MediaGenerationOperationRecord, RecordMediaGenerationOutputs, RequestMediaGenerationCancel,
    Result, SettleMediaGenerationOperation, SystemService, SystemServiceError,
};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use uuid::Uuid;

fn complete_job_for_operation_tx(
    tx: &rusqlite::Transaction<'_>,
    job: &crate::SchedulerJobRecord,
    result: Option<&Value>,
    now: i64,
) -> Result<()> {
    let updated = tx.execute(
        "UPDATE scheduler_job SET state = 'succeeded', lease_owner = NULL,
         lease_token = NULL, lease_expires_at = NULL, result_json = ?,
         last_error_json = NULL, updated_at = ?, finished_at = ?
         WHERE id = ? AND state = 'running' AND lease_owner = ? AND lease_token = ?",
        params![
            result.map(serde_json::to_string).transpose()?,
            now,
            now,
            job.id,
            job.lease_owner,
            job.lease_token
        ],
    )?;
    if updated != 1 {
        return Err(SystemServiceError::Invariant(
            "media generation completion lost the active job lease".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn mark_recovery_tx(
    tx: &rusqlite::Transaction<'_>,
    operation_id: &str,
    job: &crate::SchedulerJobRecord,
    worker_id: &str,
    lease_token: &str,
    error: Value,
    now: i64,
) -> Result<()> {
    tx.execute(
        "UPDATE media_generation_operation SET state = 'recovery_required',
         error_json = ?, updated_at = ?, finished_at = ? WHERE id = ?
         AND state = 'submitting'",
        params![serde_json::to_string(&error)?, now, now, operation_id],
    )?;
    tx.execute(
        "UPDATE scheduler_job SET state = 'failed', lease_owner = NULL,
         lease_token = NULL, lease_expires_at = NULL, last_error_json = ?,
         updated_at = ?, finished_at = ? WHERE id = ? AND state = 'running'
         AND lease_owner = ? AND lease_token = ?",
        params![
            serde_json::to_string(&error)?,
            now,
            now,
            job.id,
            worker_id,
            lease_token
        ],
    )?;
    let operation = get_operation_tx(tx, operation_id)?;
    settle_linked_conversation_tx(tx, &operation, now)?;
    Ok(())
}

impl SystemService {
    pub fn record_media_generation_outputs(
        &self,
        request: &RecordMediaGenerationOutputs,
    ) -> Result<Option<MediaGenerationOperationRecord>> {
        validate_completed_poll_outcome(&request.poll_outcome)?;
        if request.output_references.is_empty() {
            return Err(SystemServiceError::InvalidInput(
                "media generation output references must not be empty".to_string(),
            ));
        }
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let Some(operation) = get_optional_operation_tx(&tx, &request.operation_id)? else {
            tx.commit()?;
            return Ok(None);
        };
        let job = crate::scheduler::get_job_tx(&tx, &operation.job_id)?;
        ensure_lease(&job, &request.worker_id, &request.lease_token)?;
        if !matches!(operation.state.as_str(), "submitting" | "polling") {
            return Err(SystemServiceError::Invariant(
                "media generation outputs require submitting or polling state".to_string(),
            ));
        }
        ensure_successful_poll_source(&operation.state, &request.poll_outcome)?;
        tx.execute(
            "UPDATE media_generation_operation
             SET state = 'materializing', output_references_json = ?,
                 progress_json = ?,
                 poll_count = poll_count + CASE WHEN ? = 'completed' THEN 1 ELSE 0 END,
                 consecutive_poll_failures = CASE WHEN ? = 'completed' THEN 0 ELSE consecutive_poll_failures END,
                 last_poll_error_json = CASE WHEN ? = 'completed' THEN NULL ELSE last_poll_error_json END,
                 next_poll_at = NULL, updated_at = ?
             WHERE id = ? AND state IN ('submitting', 'polling')",
            params![
                serde_json::to_string(&request.output_references)?,
                request
                    .progress
                    .as_ref()
                    .map(serde_json::to_string)
                    .transpose()?,
                request.poll_outcome,
                request.poll_outcome,
                request.poll_outcome,
                now,
                operation.id
            ],
        )?;
        let updated = get_operation_tx(&tx, &operation.id)?;
        tx.commit()?;
        Ok(Some(updated))
    }

    pub fn complete_media_generation(
        &self,
        request: &CompleteMediaGenerationOperation,
    ) -> Result<Option<MediaGenerationOperationRecord>> {
        validate_completed_poll_outcome(&request.poll_outcome)?;
        if request.output_resource_ids.is_empty() {
            return Err(SystemServiceError::InvalidInput(
                "media generation must publish at least one output resource".to_string(),
            ));
        }
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let Some(operation) = get_optional_operation_tx(&tx, &request.operation_id)? else {
            tx.commit()?;
            return Ok(None);
        };
        if operation.state == "succeeded" {
            tx.commit()?;
            return Ok(Some(operation));
        }
        let job = crate::scheduler::get_job_tx(&tx, &operation.job_id)?;
        ensure_lease(&job, &request.worker_id, &request.lease_token)?;
        if operation.cancel_requested_at.is_some() {
            return Err(SystemServiceError::Invariant(
                "cancelled media generation cannot publish outputs".to_string(),
            ));
        }
        if !matches!(
            operation.state.as_str(),
            "submitting" | "polling" | "materializing"
        ) {
            return Err(SystemServiceError::Invariant(
                "media generation completion requires an active state".to_string(),
            ));
        }
        ensure_successful_poll_source(&operation.state, &request.poll_outcome)?;
        let mut output_ids = std::collections::HashSet::new();
        for resource_id in &request.output_resource_ids {
            if !output_ids.insert(resource_id.as_str()) {
                return Err(SystemServiceError::InvalidInput(format!(
                    "media generation output resource is duplicated: {resource_id}"
                )));
            }
            let state: Option<String> = tx
                .query_row(
                    "SELECT state FROM resource WHERE id = ?",
                    params![resource_id],
                    |row| row.get(0),
                )
                .optional()?;
            if state.as_deref() != Some("available") {
                return Err(SystemServiceError::Invariant(format!(
                    "media generation output resource is not available: {resource_id}"
                )));
            }
            crate::resources::require_media_output_provenance_tx(&tx, resource_id, &operation.id)?;
        }
        tx.execute(
            "UPDATE media_generation_operation
             SET state = 'succeeded', output_resource_ids_json = ?,
                 progress_json = ?, error_json = NULL,
                 poll_count = poll_count + CASE WHEN ? = 'completed' THEN 1 ELSE 0 END,
                 consecutive_poll_failures = CASE WHEN ? = 'completed' THEN 0 ELSE consecutive_poll_failures END,
                 last_poll_error_json = CASE WHEN ? = 'completed' THEN NULL ELSE last_poll_error_json END,
                 next_poll_at = NULL,
                 updated_at = ?, finished_at = ?
             WHERE id = ? AND state NOT IN ('succeeded', 'failed', 'cancelled', 'recovery_required')",
            params![
                serde_json::to_string(&request.output_resource_ids)?,
                request.result.as_ref().map(serde_json::to_string).transpose()?,
                request.poll_outcome,
                request.poll_outcome,
                request.poll_outcome,
                now,
                now,
                operation.id
            ],
        )?;
        complete_job_for_operation_tx(&tx, &job, request.result.as_ref(), now)?;
        let updated = get_operation_tx(&tx, &operation.id)?;
        settle_linked_conversation_tx(&tx, &updated, now)?;
        append_event_tx(
            &tx,
            &format!("evt_{}", Uuid::now_v7()),
            "media_generation.succeeded",
            &EventScope::default(),
            &json!({ "operationId": operation.id, "resourceIds": request.output_resource_ids }),
            now,
        )?;
        tx.commit()?;
        Ok(Some(updated))
    }

    pub fn settle_media_generation(
        &self,
        request: &SettleMediaGenerationOperation,
    ) -> Result<Option<MediaGenerationOperationRecord>> {
        validate_terminal_outcome(&request.outcome)?;
        validate_terminal_poll_outcome(&request.poll_outcome)?;
        if request.poll_outcome != "none" && request.outcome != "failed" {
            return Err(SystemServiceError::InvalidInput(
                "failed provider poll outcome requires failed media settlement".to_string(),
            ));
        }
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let Some(operation) = get_optional_operation_tx(&tx, &request.operation_id)? else {
            tx.commit()?;
            return Ok(None);
        };
        if is_terminal(&operation.state) {
            tx.commit()?;
            return Ok(Some(operation));
        }
        let job = crate::scheduler::get_job_tx(&tx, &operation.job_id)?;
        ensure_lease(&job, &request.worker_id, &request.lease_token)?;
        if request.poll_outcome != "none" && operation.state != "polling" {
            return Err(SystemServiceError::Invariant(
                "media generation poll settlement requires polling state".to_string(),
            ));
        }
        let error = request.error.clone().unwrap_or_else(|| {
            json!({
                "type": request.outcome,
                "reason": request.reason
            })
        });
        tx.execute(
            "UPDATE media_generation_operation
             SET state = ?, error_json = ?, cancel_reason = COALESCE(cancel_reason, ?),
                 poll_count = poll_count + CASE WHEN ? = 'none' THEN 0 ELSE 1 END,
                 consecutive_poll_failures = CASE
                   WHEN ? = 'transient_error' THEN consecutive_poll_failures + 1
                   WHEN ? = 'none' THEN consecutive_poll_failures
                   ELSE 0
                 END,
                 last_poll_error_json = CASE
                   WHEN ? = 'transient_error' THEN ?
                   WHEN ? = 'none' THEN last_poll_error_json
                   ELSE NULL
                 END,
                 next_poll_at = NULL, updated_at = ?, finished_at = ?
             WHERE id = ? AND state NOT IN ('succeeded', 'failed', 'cancelled', 'recovery_required')",
            params![
                request.outcome,
                serde_json::to_string(&error)?,
                request.reason,
                request.poll_outcome,
                request.poll_outcome,
                request.poll_outcome,
                request.poll_outcome,
                serde_json::to_string(&error)?,
                request.poll_outcome,
                now,
                now,
                operation.id
            ],
        )?;
        let job_state = if request.outcome == "cancelled" {
            "cancelled"
        } else {
            "failed"
        };
        tx.execute(
            "UPDATE scheduler_job
             SET state = ?, lease_owner = NULL, lease_token = NULL,
                 lease_expires_at = NULL, result_json = NULL, last_error_json = ?,
                 updated_at = ?, finished_at = ?
             WHERE id = ? AND state = 'running' AND lease_owner = ? AND lease_token = ?",
            params![
                job_state,
                serde_json::to_string(&error)?,
                now,
                now,
                job.id,
                request.worker_id,
                request.lease_token
            ],
        )?;
        let updated = get_operation_tx(&tx, &operation.id)?;
        settle_linked_conversation_tx(&tx, &updated, now)?;
        append_event_tx(
            &tx,
            &format!("evt_{}", Uuid::now_v7()),
            &format!("media_generation.{}", request.outcome),
            &EventScope::default(),
            &json!({ "operationId": operation.id, "error": error }),
            now,
        )?;
        tx.commit()?;
        Ok(Some(updated))
    }

    pub fn request_media_generation_cancel(
        &self,
        request: &RequestMediaGenerationCancel,
    ) -> Result<Option<MediaGenerationOperationRecord>> {
        if request.reason.trim().is_empty() {
            return Err(SystemServiceError::InvalidInput(
                "media generation cancel reason must not be empty".to_string(),
            ));
        }
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let Some(operation) = get_optional_operation_tx(&tx, &request.operation_id)? else {
            tx.commit()?;
            return Ok(None);
        };
        if is_terminal(&operation.state) || operation.state == "cancel_requested" {
            tx.commit()?;
            return Ok(Some(operation));
        }
        let job = crate::scheduler::get_job_tx(&tx, &operation.job_id)?;
        if matches!(job.state.as_str(), "pending" | "ready" | "retry_scheduled")
            && operation.state == "queued"
            && operation.external_operation_id.is_none()
        {
            tx.execute(
                "UPDATE media_generation_operation
                 SET state = 'cancelled', cancel_requested_at = ?, cancel_reason = ?,
                     next_poll_at = NULL, updated_at = ?, finished_at = ? WHERE id = ?",
                params![now, request.reason, now, now, operation.id],
            )?;
            tx.execute(
                "UPDATE scheduler_job SET state = 'cancelled', last_error_json = ?,
                 updated_at = ?, finished_at = ? WHERE id = ? AND state IN ('pending', 'ready', 'retry_scheduled')",
                params![
                    serde_json::to_string(&json!({ "type": "cancelled", "reason": request.reason }))?,
                    now,
                    now,
                    job.id
                ],
            )?;
        } else {
            tx.execute(
                "UPDATE media_generation_operation
                 SET state = 'cancel_requested', cancel_requested_at = ?,
                     cancel_reason = ?, next_poll_at = NULL, updated_at = ?
                 WHERE id = ? AND state NOT IN ('succeeded', 'failed', 'cancelled', 'recovery_required')",
                params![now, request.reason, now, operation.id],
            )?;
            if matches!(job.state.as_str(), "pending" | "ready" | "retry_scheduled") {
                tx.execute(
                    "UPDATE scheduler_job SET state = 'ready', not_before = NULL,
                     updated_at = ? WHERE id = ? AND state IN ('pending', 'ready', 'retry_scheduled')",
                    params![now, job.id],
                )?;
            }
        }
        let updated = get_operation_tx(&tx, &operation.id)?;
        append_event_tx(
            &tx,
            &format!("evt_{}", Uuid::now_v7()),
            "media_generation.cancel_requested",
            &EventScope::default(),
            &json!({ "operationId": operation.id, "reason": request.reason }),
            now,
        )?;
        tx.commit()?;
        Ok(Some(updated))
    }
}
