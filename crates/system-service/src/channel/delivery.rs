use super::{
    repository::{
        append_channel_event_tx, get_channel_delivery_by_id_tx, get_scheduler_job_by_id_tx,
        CHANNEL_DELIVERY_SELECT,
    },
    validation::{
        validate_complete_channel_delivery, validate_fail_channel_delivery,
        validate_submit_channel_delivery,
    },
};
use crate::{
    connector::require_connector_capability_tx,
    rows::row_to_channel_delivery,
    scheduler::{complete_job_tx, enqueue_job_tx, fail_job_tx},
    ChannelDeliveryAcknowledgement, ChannelDeliveryRecord, ChannelDeliverySubmission,
    CompleteChannelDelivery, CompleteJob, EnqueueJob, FailChannelDelivery, FailJob, Result,
    SchedulerJobKind, SchedulerJobRecord, SubmitChannelDelivery, SystemService, SystemServiceError,
};
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

fn validate_channel_delivery_job(
    delivery: &ChannelDeliveryRecord,
    job: &SchedulerJobRecord,
) -> Result<()> {
    if job.kind != "channel.delivery" {
        return Err(SystemServiceError::Invariant(format!(
            "channel delivery job has invalid kind: {}",
            job.kind
        )));
    }
    if delivery.scheduler_job_id.as_deref() != Some(&job.id) {
        return Err(SystemServiceError::Invariant(
            "channel delivery scheduler job mismatch".to_string(),
        ));
    }
    Ok(())
}

impl SystemService {
    pub fn submit_channel_delivery(
        &self,
        request: &SubmitChannelDelivery,
    ) -> Result<ChannelDeliverySubmission> {
        validate_submit_channel_delivery(request)?;
        let id = request
            .id
            .clone()
            .unwrap_or_else(|| format!("chdel_{}", Uuid::now_v7()));
        let payload_json = serde_json::to_string(&request.payload)?;
        let metadata_json = request
            .metadata
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        require_connector_capability_tx(&tx, &request.connector_id, "channel.deliver")?;

        if let Some(idempotency_key) = &request.idempotency_key {
            let existing = tx
                .query_row(
                    &format!("{CHANNEL_DELIVERY_SELECT} WHERE idempotency_key = ?"),
                    params![idempotency_key],
                    row_to_channel_delivery,
                )
                .optional()?;
            if let Some(delivery) = existing {
                let job = get_scheduler_job_by_id_tx(
                    &tx,
                    delivery.scheduler_job_id.as_deref().ok_or_else(|| {
                        SystemServiceError::Invariant(format!(
                            "channel delivery missing scheduler job: {}",
                            delivery.id
                        ))
                    })?,
                )?;
                tx.commit()?;
                return Ok(ChannelDeliverySubmission { delivery, job });
            }
        }

        tx.execute(
            "INSERT INTO channel_delivery (
                id, connector_id, channel_kind, channel_id, target_external_identity_id,
                external_thread_id, principal_id, payload_json, state, metadata_json,
                scheduler_job_id, idempotency_key, created_at, updated_at, finished_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, NULL, ?, ?, ?, NULL)",
            params![
                id,
                request.connector_id,
                request.channel_kind,
                request.channel_id,
                request.target_external_identity_id,
                request.external_thread_id,
                request.principal_id,
                payload_json,
                metadata_json,
                request.idempotency_key,
                now,
                now
            ],
        )?;
        let job_idempotency_key = request
            .idempotency_key
            .as_ref()
            .map(|key| format!("channel.delivery:{key}:job"))
            .unwrap_or_else(|| format!("channel.delivery:{id}:job"));
        let job = enqueue_job_tx(
            &tx,
            &EnqueueJob {
                id: request.job_id.clone(),
                kind: SchedulerJobKind::ChannelDelivery,
                queue: None,
                principal_id: request.principal_id.clone(),
                payload: serde_json::json!({
                    "deliveryId": id,
                    "connectorId": request.connector_id,
                    "channelKind": request.channel_kind,
                    "channelId": request.channel_id,
                    "targetExternalIdentityId": request.target_external_identity_id,
                    "externalThreadId": request.external_thread_id,
                    "payload": request.payload
                }),
                scheduled_at: request.scheduled_at,
                not_before: request.not_before,
                priority: request.priority,
                concurrency_key: None,
                max_attempts: request.max_attempts,
                retry_policy: request.retry_policy.clone(),
                idempotency_key: Some(job_idempotency_key),
                budget_grant_id: request.budget_grant_id.clone(),
            },
            now,
        )?;
        tx.execute(
            "UPDATE channel_delivery
             SET scheduler_job_id = ?, updated_at = ?
             WHERE id = ?",
            params![job.id, now, id],
        )?;
        append_channel_event_tx(
            &tx,
            "channel.delivery.submitted",
            &serde_json::json!({
                "deliveryId": id,
                "jobId": job.id,
                "connectorId": request.connector_id,
                "channelKind": request.channel_kind,
                "channelId": request.channel_id
            }),
            now,
        )?;
        let delivery = get_channel_delivery_by_id_tx(&tx, &id)?.ok_or_else(|| {
            SystemServiceError::Invariant(format!("channel delivery insert missing: {id}"))
        })?;
        tx.commit()?;
        Ok(ChannelDeliverySubmission { delivery, job })
    }

    pub fn complete_channel_delivery(
        &self,
        request: &CompleteChannelDelivery,
    ) -> Result<Option<ChannelDeliveryAcknowledgement>> {
        validate_complete_channel_delivery(request)?;
        let metadata_json = request
            .metadata
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let delivery =
            get_channel_delivery_by_id_tx(&tx, &request.delivery_id)?.ok_or_else(|| {
                SystemServiceError::Invariant(format!(
                    "channel delivery does not exist: {}",
                    request.delivery_id
                ))
            })?;
        let job_id = delivery.scheduler_job_id.as_deref().ok_or_else(|| {
            SystemServiceError::Invariant(format!(
                "channel delivery missing scheduler job: {}",
                delivery.id
            ))
        })?;
        let job = get_scheduler_job_by_id_tx(&tx, job_id)?;
        validate_channel_delivery_job(&delivery, &job)?;
        if delivery.state == "sent" && job.state == "succeeded" {
            tx.commit()?;
            return Ok(Some(ChannelDeliveryAcknowledgement { delivery, job }));
        }
        if delivery.state != "pending" {
            return Err(SystemServiceError::Invariant(format!(
                "channel delivery cannot be completed from state: {}",
                delivery.state
            )));
        }

        let Some(completed_job) = complete_job_tx(
            &tx,
            &CompleteJob {
                job_id: job_id.to_string(),
                worker_id: request.worker_id.clone(),
                lease_token: request.lease_token.clone(),
                result: request.result.clone(),
            },
            now,
        )?
        else {
            tx.commit()?;
            return Ok(None);
        };
        tx.execute(
            "UPDATE channel_delivery
             SET state = 'sent',
                 metadata_json = COALESCE(?, metadata_json),
                 updated_at = ?,
                 finished_at = ?
             WHERE id = ? AND state = 'pending'",
            params![metadata_json, now, now, delivery.id],
        )?;
        append_channel_event_tx(
            &tx,
            "channel.delivery.sent",
            &serde_json::json!({
                "deliveryId": delivery.id,
                "jobId": completed_job.id,
                "connectorId": delivery.connector_id,
                "channelKind": delivery.channel_kind,
                "channelId": delivery.channel_id
            }),
            now,
        )?;
        let updated_delivery =
            get_channel_delivery_by_id_tx(&tx, &delivery.id)?.ok_or_else(|| {
                SystemServiceError::Invariant(format!(
                    "channel delivery complete missing: {}",
                    delivery.id
                ))
            })?;
        tx.commit()?;
        Ok(Some(ChannelDeliveryAcknowledgement {
            delivery: updated_delivery,
            job: completed_job,
        }))
    }

    pub fn fail_channel_delivery(
        &self,
        request: &FailChannelDelivery,
    ) -> Result<Option<ChannelDeliveryAcknowledgement>> {
        validate_fail_channel_delivery(request)?;
        let metadata_json = request
            .metadata
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let delivery =
            get_channel_delivery_by_id_tx(&tx, &request.delivery_id)?.ok_or_else(|| {
                SystemServiceError::Invariant(format!(
                    "channel delivery does not exist: {}",
                    request.delivery_id
                ))
            })?;
        let job_id = delivery.scheduler_job_id.as_deref().ok_or_else(|| {
            SystemServiceError::Invariant(format!(
                "channel delivery missing scheduler job: {}",
                delivery.id
            ))
        })?;
        let job = get_scheduler_job_by_id_tx(&tx, job_id)?;
        validate_channel_delivery_job(&delivery, &job)?;
        if delivery.state == "failed" && job.state == "failed" {
            tx.commit()?;
            return Ok(Some(ChannelDeliveryAcknowledgement { delivery, job }));
        }
        if delivery.state != "pending" {
            return Err(SystemServiceError::Invariant(format!(
                "channel delivery cannot be failed from state: {}",
                delivery.state
            )));
        }

        let Some(failed_job) = fail_job_tx(
            &tx,
            &FailJob {
                job_id: job_id.to_string(),
                worker_id: request.worker_id.clone(),
                lease_token: request.lease_token.clone(),
                error: request.error.clone(),
            },
            now,
        )?
        else {
            tx.commit()?;
            return Ok(None);
        };
        let terminal = failed_job.state == "failed";
        tx.execute(
            "UPDATE channel_delivery
             SET state = ?,
                 metadata_json = COALESCE(?, metadata_json),
                 updated_at = ?,
                 finished_at = ?
             WHERE id = ? AND state = 'pending'",
            params![
                if terminal { "failed" } else { "pending" },
                metadata_json,
                now,
                if terminal { Some(now) } else { None },
                delivery.id
            ],
        )?;
        append_channel_event_tx(
            &tx,
            if terminal {
                "channel.delivery.failed"
            } else {
                "channel.delivery.retry_scheduled"
            },
            &serde_json::json!({
                "deliveryId": delivery.id,
                "jobId": failed_job.id,
                "connectorId": delivery.connector_id,
                "channelKind": delivery.channel_kind,
                "channelId": delivery.channel_id,
                "jobState": failed_job.state,
                "error": request.error
            }),
            now,
        )?;
        let updated_delivery =
            get_channel_delivery_by_id_tx(&tx, &delivery.id)?.ok_or_else(|| {
                SystemServiceError::Invariant(format!(
                    "channel delivery fail missing: {}",
                    delivery.id
                ))
            })?;
        tx.commit()?;
        Ok(Some(ChannelDeliveryAcknowledgement {
            delivery: updated_delivery,
            job: failed_job,
        }))
    }
}
