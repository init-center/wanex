use super::{
    repository::{get_operation_tx, get_optional_operation_tx},
    settlement::mark_recovery_tx,
    validation::{ensure_lease, is_terminal},
};
use crate::{
    event_store::append_event_tx, AcceptMediaGenerationOperation, BeginMediaGenerationOperation,
    EventScope, MediaGenerationBeginReceipt, MediaGenerationOperationRecord,
    MediaGenerationSuspendReceipt, Result, SuspendMediaGenerationOperation, SystemService,
    SystemServiceError,
};
use rusqlite::params;
use serde_json::json;
use uuid::Uuid;

impl SystemService {
    pub fn begin_media_generation(
        &self,
        request: &BeginMediaGenerationOperation,
    ) -> Result<Option<MediaGenerationBeginReceipt>> {
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let Some(operation) = get_optional_operation_tx(&tx, &request.operation_id)? else {
            tx.commit()?;
            return Ok(None);
        };
        let mut job = crate::scheduler::get_job_tx(&tx, &operation.job_id)?;
        if is_terminal(&operation.state) {
            tx.commit()?;
            return Ok(Some(MediaGenerationBeginReceipt {
                operation,
                job,
                action: "terminal".to_string(),
            }));
        }
        ensure_lease(&job, &request.worker_id, &request.lease_token)?;

        let action = match operation.state.as_str() {
            "queued" => {
                tx.execute(
                    "UPDATE media_generation_operation
                     SET state = 'submitting', dispatch_attempt = ?, updated_at = ?
                     WHERE id = ? AND state = 'queued'",
                    params![job.attempt, now, operation.id],
                )?;
                "started"
            }
            "submitting" if operation.dispatch_attempt == job.attempt => "started",
            "submitting" => {
                mark_recovery_tx(
                    &tx,
                    &operation.id,
                    &job,
                    &request.worker_id,
                    &request.lease_token,
                    json!({
                        "type": "ambiguous_provider_submission",
                        "reason": "provider acceptance was not durably checkpointed"
                    }),
                    now,
                )?;
                job = crate::scheduler::get_job_tx(&tx, &operation.job_id)?;
                "recovery_required"
            }
            "polling" => {
                tx.execute(
                    "UPDATE media_generation_operation SET next_poll_at = NULL, updated_at = ?
                     WHERE id = ? AND state = 'polling'",
                    params![now, operation.id],
                )?;
                "resume_polling"
            }
            "materializing" => "resume_materializing",
            "cancel_requested" => "cancel",
            state => {
                return Err(SystemServiceError::Invariant(format!(
                    "invalid media generation begin state: {state}"
                )))
            }
        };
        let operation = get_operation_tx(&tx, &operation.id)?;
        if action != "recovery_required" {
            append_event_tx(
                &tx,
                &format!("evt_{}", Uuid::now_v7()),
                "media_generation.claimed",
                &EventScope::default(),
                &json!({ "operationId": operation.id, "action": action }),
                now,
            )?;
        }
        tx.commit()?;
        Ok(Some(MediaGenerationBeginReceipt {
            operation,
            job,
            action: action.to_string(),
        }))
    }

    pub fn accept_media_generation(
        &self,
        request: &AcceptMediaGenerationOperation,
    ) -> Result<Option<MediaGenerationOperationRecord>> {
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let Some(operation) = get_optional_operation_tx(&tx, &request.operation_id)? else {
            tx.commit()?;
            return Ok(None);
        };
        let job = crate::scheduler::get_job_tx(&tx, &operation.job_id)?;
        ensure_lease(&job, &request.worker_id, &request.lease_token)?;
        if operation.state == "polling" {
            if operation.external_operation_id.as_deref() != Some(&request.external_operation_id) {
                return Err(SystemServiceError::Invariant(
                    "media generation external operation identity changed".to_string(),
                ));
            }
        } else if matches!(operation.state.as_str(), "submitting" | "cancel_requested") {
            tx.execute(
                "UPDATE media_generation_operation
                 SET state = CASE WHEN state = 'cancel_requested' THEN 'cancel_requested' ELSE 'polling' END,
                     external_operation_id = ?,
                     provider_checkpoint_json = ?, updated_at = ?
                 WHERE id = ? AND state IN ('submitting', 'cancel_requested')",
                params![
                    request.external_operation_id,
                    request
                        .provider_checkpoint
                        .as_ref()
                        .map(serde_json::to_string)
                        .transpose()?,
                    now,
                    operation.id
                ],
            )?;
        } else {
            return Err(SystemServiceError::Invariant(
                "media generation acceptance requires submitting state".to_string(),
            ));
        }
        let updated = get_operation_tx(&tx, &operation.id)?;
        append_event_tx(
            &tx,
            &format!("evt_{}", Uuid::now_v7()),
            "media_generation.accepted",
            &EventScope::default(),
            &json!({ "operationId": operation.id, "externalOperationId": request.external_operation_id }),
            now,
        )?;
        tx.commit()?;
        Ok(Some(updated))
    }

    pub fn suspend_media_generation(
        &self,
        request: &SuspendMediaGenerationOperation,
    ) -> Result<Option<MediaGenerationSuspendReceipt>> {
        if request.delay_ms <= 0 {
            return Err(SystemServiceError::InvalidInput(
                "media generation delay_ms must be positive".to_string(),
            ));
        }
        if !matches!(
            request.outcome.as_str(),
            "scheduled" | "pending" | "transient_error"
        ) {
            return Err(SystemServiceError::InvalidInput(format!(
                "invalid media generation poll outcome: {}",
                request.outcome
            )));
        }
        if request.outcome != "transient_error" && request.error.is_some() {
            return Err(SystemServiceError::InvalidInput(
                "non-error media generation suspension cannot carry an error".to_string(),
            ));
        }
        if request.outcome == "transient_error" && request.error.is_none() {
            return Err(SystemServiceError::InvalidInput(
                "transient media generation suspension requires error evidence".to_string(),
            ));
        }
        let now = crate::util::now_ms();
        let Some(next_poll_at) = now.checked_add(request.delay_ms) else {
            return Err(SystemServiceError::InvalidInput(
                "media generation delay_ms exceeds the supported range".to_string(),
            ));
        };
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let Some(operation) = get_optional_operation_tx(&tx, &request.operation_id)? else {
            tx.commit()?;
            return Ok(None);
        };
        let job = crate::scheduler::get_job_tx(&tx, &operation.job_id)?;
        ensure_lease(&job, &request.worker_id, &request.lease_token)?;
        if operation.state == "cancel_requested" {
            tx.commit()?;
            return Ok(Some(MediaGenerationSuspendReceipt {
                operation,
                job,
                action: "cancel".to_string(),
            }));
        }
        if operation.state != "polling" {
            return Err(SystemServiceError::Invariant(
                "media generation suspension requires polling state".to_string(),
            ));
        }
        let checkpoint = request
            .provider_checkpoint
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let progress = request
            .progress
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let error = request
            .error
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let consecutive_poll_failures = if request.outcome == "transient_error" {
            operation.consecutive_poll_failures + 1
        } else {
            0
        };
        tx.execute(
            "UPDATE media_generation_operation
             SET provider_checkpoint_json = COALESCE(?, provider_checkpoint_json),
                 progress_json = COALESCE(?, progress_json),
                 poll_count = poll_count + CASE WHEN ? = 'scheduled' THEN 0 ELSE 1 END,
                 consecutive_poll_failures = ?, next_poll_at = ?,
                 last_poll_error_json = ?, updated_at = ?
             WHERE id = ? AND state = 'polling'",
            params![
                checkpoint,
                progress,
                request.outcome,
                consecutive_poll_failures,
                next_poll_at,
                error,
                now,
                operation.id
            ],
        )?;
        let released = tx.execute(
            "UPDATE scheduler_job SET state = 'pending', not_before = ?,
             lease_owner = NULL, lease_token = NULL, lease_expires_at = NULL,
             result_json = NULL, last_error_json = NULL, updated_at = ?
             WHERE id = ? AND state = 'running' AND lease_owner = ? AND lease_token = ?",
            params![
                next_poll_at,
                now,
                job.id,
                request.worker_id,
                request.lease_token
            ],
        )?;
        if released != 1 {
            return Err(SystemServiceError::Invariant(
                "media generation suspension lost the active job lease".to_string(),
            ));
        }
        let updated = get_operation_tx(&tx, &operation.id)?;
        let job = crate::scheduler::get_job_tx(&tx, &operation.job_id)?;
        append_event_tx(
            &tx,
            &format!("evt_{}", Uuid::now_v7()),
            "media_generation.suspended",
            &EventScope::default(),
            &json!({
                "operationId": operation.id,
                "outcome": request.outcome,
                "nextPollAt": next_poll_at,
                "pollCount": updated.poll_count,
                "consecutivePollFailures": updated.consecutive_poll_failures
            }),
            now,
        )?;
        crate::scheduler::append_scheduler_event_tx(
            &tx,
            "scheduler.job.suspended",
            &job.id,
            &json!({
                "jobId": job.id,
                "notBefore": next_poll_at,
                "reason": "media_generation_poll"
            }),
            now,
        )?;
        tx.commit()?;
        Ok(Some(MediaGenerationSuspendReceipt {
            operation: updated,
            job,
            action: "suspended".to_string(),
        }))
    }
}
