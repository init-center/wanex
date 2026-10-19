use super::{
    binding::{
        require_session_visible_media_inputs_tx, validate_frozen_media_route,
        validate_media_generation_binding,
    },
    repository::{find_by_idempotency_tx, find_by_tool_execution_tx, get_operation_tx},
};
use crate::{
    event_store::append_event_tx, scheduler::enqueue_job_tx, DeferToolExecution,
    DeferToolExecutionReceipt, DeferredToolOperationReceipt, EnqueueJob, EventScope,
    MediaGenerationOperationRecord, Result, RetryPolicy, SchedulerJobKind,
    SubmitMediaGenerationOperation, SystemService, SystemServiceError,
};
use rusqlite::params;
use serde_json::{json, Value};
use uuid::Uuid;

fn validate_submit(request: &SubmitMediaGenerationOperation) -> Result<()> {
    if request.principal_id.trim().is_empty() || request.idempotency_key.trim().is_empty() {
        return Err(SystemServiceError::InvalidInput(
            "media generation principal_id and idempotency_key are required".to_string(),
        ));
    }
    validate_media_generation_binding(&request.binding)?;
    Ok(())
}

fn ensure_same_deferred_request_tx(
    tx: &rusqlite::Transaction<'_>,
    operation: &MediaGenerationOperationRecord,
    request: &DeferToolExecution,
    binding: &Value,
) -> Result<()> {
    let relation = operation.conversation.as_ref().ok_or_else(|| {
        SystemServiceError::Invariant(
            "tool-linked media operation lost its conversation relation".to_string(),
        )
    })?;
    if relation.session_id != request.session_id
        || relation.turn_id != request.turn_id
        || relation.source_message_id != request.source_message_id
        || relation.tool_execution_id != request.tool_execution_id
        || relation.tool_call_id != request.tool_call_id
        || operation.binding != *binding
    {
        return Err(SystemServiceError::Invariant(
            "conflicting repeated deferred media handoff".to_string(),
        ));
    }
    let execution = crate::tools::get_tool_execution_tx(tx, &request.tool_execution_id)?;
    let attempt = crate::tools::get_tool_attempt_tx(tx, &request.tool_invocation_attempt_id)?;
    if execution.session_id != request.session_id
        || execution.turn_id != request.turn_id
        || execution.input_id != request.input_id
        || execution.source_message_id != request.source_message_id
        || execution.tool_call_id != request.tool_call_id
        || execution.current_invocation_attempt_id.as_deref()
            != Some(request.tool_invocation_attempt_id.as_str())
        || attempt.execution_id != request.tool_execution_id
        || attempt.session_attempt_id != request.session_attempt_id
        || attempt.job_id != request.session_job_id
        || attempt.worker_id != request.worker_id
    {
        return Err(SystemServiceError::Invariant(
            "conflicting repeated deferred media owner identity".to_string(),
        ));
    }
    Ok(())
}

fn deferred_receipt_tx(
    tx: &rusqlite::Transaction<'_>,
    request: &DeferToolExecution,
    operation: MediaGenerationOperationRecord,
) -> Result<DeferToolExecutionReceipt> {
    let job = crate::scheduler::get_job_tx(tx, &operation.job_id)?;
    Ok(DeferToolExecutionReceipt {
        turn: crate::sessions::get_turn_tx(tx, &request.turn_id)?,
        session_attempt: crate::turns::get_attempt_tx(tx, &request.session_attempt_id)?,
        session_job: crate::scheduler::get_job_tx(tx, &request.session_job_id)?,
        tool_execution: crate::tools::get_tool_execution_tx(tx, &request.tool_execution_id)?,
        tool_invocation_attempt: crate::tools::get_tool_attempt_tx(
            tx,
            &request.tool_invocation_attempt_id,
        )?,
        operation: DeferredToolOperationReceipt::MediaGeneration {
            record: Box::new(operation),
            job: Box::new(job),
        },
    })
}

fn validate_deferred_request(request: &DeferToolExecution, binding: &Value) -> Result<()> {
    if [
        request.session_id.as_str(),
        request.turn_id.as_str(),
        request.session_attempt_id.as_str(),
        request.input_id.as_str(),
        request.source_message_id.as_str(),
        request.session_job_id.as_str(),
        request.worker_id.as_str(),
        request.lease_token.as_str(),
        request.tool_execution_id.as_str(),
        request.tool_invocation_attempt_id.as_str(),
        request.tool_call_id.as_str(),
    ]
    .iter()
    .any(|value| value.is_empty())
    {
        return Err(SystemServiceError::InvalidInput(
            "deferred media handoff identity fields must not be empty".to_string(),
        ));
    }
    validate_media_generation_binding(binding)
}

impl SystemService {
    pub fn submit_media_generation(
        &self,
        request: &SubmitMediaGenerationOperation,
    ) -> Result<crate::MediaGenerationOperationSubmission> {
        validate_submit(request)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;

        if let Some(existing) = find_by_idempotency_tx(&tx, &request.idempotency_key)? {
            if existing.principal_id != request.principal_id || existing.binding != request.binding
            {
                return Err(SystemServiceError::Invariant(
                    "media generation idempotency key is bound to a different request".to_string(),
                ));
            }
            let job = crate::scheduler::get_job_tx(&tx, &existing.job_id)?;
            tx.commit()?;
            return Ok(crate::MediaGenerationOperationSubmission {
                operation: existing,
                job,
            });
        }

        let operation_id = request
            .id
            .clone()
            .unwrap_or_else(|| format!("mgen_{}", Uuid::now_v7()));
        let job_id = request
            .job_id
            .clone()
            .unwrap_or_else(|| format!("job_{}", Uuid::now_v7()));
        let job = enqueue_job_tx(
            &tx,
            &EnqueueJob {
                id: Some(job_id.clone()),
                kind: SchedulerJobKind::MediaGenerate,
                queue: None,
                principal_id: request.principal_id.clone(),
                payload: json!({ "operationId": operation_id }),
                scheduled_at: None,
                not_before: None,
                priority: request.priority,
                concurrency_key: Some(format!("media-generation:{operation_id}")),
                max_attempts: Some(1),
                retry_policy: Some(RetryPolicy::default()),
                idempotency_key: Some(format!("media-generation-job:{}", request.idempotency_key)),
                budget_grant_id: None,
            },
            now,
        )?;
        tx.execute(
            "INSERT INTO media_generation_operation (
                id, job_id, principal_id, idempotency_key,
                session_id, turn_id, source_message_id, tool_execution_id, tool_call_id,
                state, binding_json,
                dispatch_attempt, external_operation_id, provider_checkpoint_json,
                poll_count, consecutive_poll_failures, next_poll_at,
                last_poll_error_json, output_references_json, output_resource_ids_json, progress_json,
                error_json, cancel_requested_at, cancel_reason, created_at,
                updated_at, finished_at
             ) VALUES (?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, 'queued', ?, 0, NULL, NULL, 0, 0, NULL, NULL,
                       '[]', '[]', NULL, NULL, NULL, NULL, ?, ?, NULL)",
            params![
                operation_id,
                job_id,
                request.principal_id,
                request.idempotency_key,
                serde_json::to_string(&request.binding)?,
                now,
                now
            ],
        )?;
        let operation = get_operation_tx(&tx, &operation_id)?;
        append_event_tx(
            &tx,
            &format!("evt_{}", Uuid::now_v7()),
            "media_generation.queued",
            &EventScope::default(),
            &json!({ "operationId": operation_id, "jobId": job.id }),
            now,
        )?;
        tx.commit()?;
        Ok(crate::MediaGenerationOperationSubmission { operation, job })
    }

    pub(crate) fn defer_tool_execution_to_media_generation(
        &self,
        request: &DeferToolExecution,
        binding: &Value,
        priority: Option<i64>,
    ) -> Result<DeferToolExecutionReceipt> {
        validate_deferred_request(request, binding)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;

        if let Some(existing) = find_by_tool_execution_tx(&tx, &request.tool_execution_id)? {
            ensure_same_deferred_request_tx(&tx, &existing, request, binding)?;
            let receipt = deferred_receipt_tx(&tx, request, existing)?;
            tx.commit()?;
            return Ok(receipt);
        }

        let owner = crate::tools::validate_deferred_tool_owner_tx(&tx, request, now)?;
        validate_frozen_media_route(
            &owner.turn.execution_binding,
            &owner.tool_execution.descriptor,
            binding,
        )?;
        require_session_visible_media_inputs_tx(&tx, &request.session_id, binding)?;

        let operation_id = format!("mgen_{}", Uuid::now_v7());
        let media_job_id = format!("job_{}", Uuid::now_v7());
        let media_job = enqueue_job_tx(
            &tx,
            &EnqueueJob {
                id: Some(media_job_id.clone()),
                kind: SchedulerJobKind::MediaGenerate,
                queue: None,
                principal_id: owner.tool_execution.principal_id.clone(),
                payload: json!({ "operationId": operation_id }),
                scheduled_at: None,
                not_before: None,
                priority,
                concurrency_key: Some(format!("media-generation:{operation_id}")),
                max_attempts: Some(1),
                retry_policy: Some(RetryPolicy::default()),
                idempotency_key: Some(format!(
                    "media-generation-tool-job:{}",
                    owner.tool_execution.id
                )),
                budget_grant_id: None,
            },
            now,
        )?;
        tx.execute(
            "INSERT INTO media_generation_operation (
                id, job_id, principal_id, idempotency_key,
                session_id, turn_id, source_message_id, tool_execution_id, tool_call_id,
                state, binding_json, dispatch_attempt, external_operation_id,
                provider_checkpoint_json, poll_count, consecutive_poll_failures,
                next_poll_at, last_poll_error_json, output_references_json,
                output_resource_ids_json, progress_json, error_json,
                cancel_requested_at, cancel_reason, created_at, updated_at, finished_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, 0, NULL, NULL,
                       0, 0, NULL, NULL, '[]', '[]', NULL, NULL, NULL, NULL, ?, ?, NULL)",
            params![
                operation_id,
                media_job_id,
                owner.tool_execution.principal_id,
                format!("media-generation-tool:{}", owner.tool_execution.id),
                request.session_id,
                request.turn_id,
                request.source_message_id,
                request.tool_execution_id,
                request.tool_call_id,
                serde_json::to_string(binding)?,
                now,
                now
            ],
        )?;

        crate::tools::suspend_deferred_tool_owner_tx(
            &tx,
            request,
            &json!({
                "mediaOperationId": operation_id,
                "mediaJobId": media_job.id
            }),
            "deferred_tool_media_generation",
            now,
        )?;
        append_event_tx(
            &tx,
            &format!("evt_{}", Uuid::now_v7()),
            "media_generation.queued",
            &EventScope {
                session_id: Some(request.session_id.clone()),
                turn_id: Some(request.turn_id.clone()),
                attempt_id: Some(request.session_attempt_id.clone()),
                input_id: Some(request.input_id.clone()),
                message_id: Some(request.source_message_id.clone()),
                ..EventScope::default()
            },
            &json!({
                "operationId": operation_id,
                "jobId": media_job.id,
                "toolExecutionId": request.tool_execution_id
            }),
            now,
        )?;

        let operation = get_operation_tx(&tx, &operation_id)?;
        let receipt = deferred_receipt_tx(&tx, request, operation)?;
        tx.commit()?;
        Ok(receipt)
    }
}
