use crate::{
    ChannelBindingRecord, CompleteChannelDelivery, FailChannelDelivery, IngestChannelInboundEvent,
    ProjectChannelInboundEvent, PutChannelBinding, Result, SubmitChannelDelivery,
    SystemServiceError,
};

pub(super) fn validate_put_channel_binding(request: &PutChannelBinding) -> Result<()> {
    validate_non_empty("connector_id", &request.connector_id)?;
    validate_non_empty("channel_kind", &request.channel_kind)?;
    validate_non_empty("channel_id", &request.channel_id)?;
    validate_non_empty("external_identity_id", &request.external_identity_id)?;
    validate_non_empty("principal_id", &request.principal_id)?;
    validate_optional_filter("id", request.id.as_deref())?;
    validate_optional_filter("idempotency_key", request.idempotency_key.as_deref())?;
    Ok(())
}

pub(super) fn validate_ingest_channel_inbound_event(
    request: &IngestChannelInboundEvent,
) -> Result<()> {
    validate_non_empty("connector_id", &request.connector_id)?;
    validate_non_empty("channel_kind", &request.channel_kind)?;
    validate_non_empty("channel_id", &request.channel_id)?;
    validate_non_empty("external_event_id", &request.external_event_id)?;
    validate_non_empty(
        "sender_external_identity_id",
        &request.sender_external_identity_id,
    )?;
    validate_optional_filter("id", request.id.as_deref())?;
    validate_optional_filter("external_thread_id", request.external_thread_id.as_deref())?;
    validate_optional_filter("principal_id", request.principal_id.as_deref())?;
    validate_optional_filter("idempotency_key", request.idempotency_key.as_deref())?;
    Ok(())
}

pub(super) fn validate_submit_channel_delivery(request: &SubmitChannelDelivery) -> Result<()> {
    validate_non_empty("connector_id", &request.connector_id)?;
    validate_non_empty("channel_kind", &request.channel_kind)?;
    validate_non_empty("channel_id", &request.channel_id)?;
    validate_non_empty("principal_id", &request.principal_id)?;
    validate_optional_filter("id", request.id.as_deref())?;
    validate_optional_filter(
        "target_external_identity_id",
        request.target_external_identity_id.as_deref(),
    )?;
    validate_optional_filter("external_thread_id", request.external_thread_id.as_deref())?;
    validate_optional_filter("job_id", request.job_id.as_deref())?;
    validate_optional_filter("idempotency_key", request.idempotency_key.as_deref())?;
    Ok(())
}

pub(super) fn validate_complete_channel_delivery(request: &CompleteChannelDelivery) -> Result<()> {
    validate_non_empty("delivery_id", &request.delivery_id)?;
    validate_non_empty("worker_id", &request.worker_id)?;
    validate_non_empty("lease_token", &request.lease_token)?;
    Ok(())
}

pub(super) fn validate_fail_channel_delivery(request: &FailChannelDelivery) -> Result<()> {
    validate_non_empty("delivery_id", &request.delivery_id)?;
    validate_non_empty("worker_id", &request.worker_id)?;
    validate_non_empty("lease_token", &request.lease_token)?;
    Ok(())
}

pub(super) fn validate_project_channel_inbound_event(
    request: &ProjectChannelInboundEvent,
) -> Result<()> {
    validate_non_empty("inbound_event_id", &request.inbound_event_id)?;
    validate_optional_filter("id", request.id.as_deref())?;
    validate_optional_filter("idempotency_key", request.idempotency_key.as_deref())?;
    Ok(())
}

pub(super) fn validate_projection_target_kind(kind: &str) -> Result<()> {
    if !matches!(
        kind,
        "session.turn" | "team.message" | "workspace.task" | "ignored"
    ) {
        return Err(SystemServiceError::Invariant(format!(
            "invalid channel projection target kind: {kind}"
        )));
    }
    Ok(())
}

fn validate_non_empty(name: &str, value: &str) -> Result<()> {
    if value.is_empty() {
        return Err(SystemServiceError::Invariant(format!(
            "channel {name} must not be empty"
        )));
    }
    Ok(())
}

pub(super) fn validate_optional_filter(name: &str, value: Option<&str>) -> Result<()> {
    if value == Some("") {
        return Err(SystemServiceError::Invariant(format!(
            "channel {name} must not be empty"
        )));
    }
    Ok(())
}

fn validate_channel_binding_state(state: &str) -> Result<()> {
    if !matches!(state, "active" | "revoked") {
        return Err(SystemServiceError::Invariant(format!(
            "invalid channel binding state: {state}"
        )));
    }
    Ok(())
}

pub(super) fn validate_optional_channel_binding_state(state: Option<&str>) -> Result<()> {
    if let Some(state) = state {
        validate_channel_binding_state(state)?;
    }
    Ok(())
}

pub(super) fn validate_channel_inbound_event_state(state: &str) -> Result<()> {
    if !matches!(state, "received" | "projected" | "ignored" | "failed") {
        return Err(SystemServiceError::Invariant(format!(
            "invalid channel inbound event state: {state}"
        )));
    }
    Ok(())
}

pub(super) fn validate_optional_channel_inbound_event_state(state: Option<&str>) -> Result<()> {
    if let Some(state) = state {
        validate_channel_inbound_event_state(state)?;
    }
    Ok(())
}

pub(super) fn validate_existing_channel_binding(
    record: &ChannelBindingRecord,
    request: &PutChannelBinding,
) -> Result<()> {
    if record.connector_id != request.connector_id
        || record.channel_kind != request.channel_kind
        || record.channel_id != request.channel_id
        || record.external_identity_id != request.external_identity_id
        || record.principal_id != request.principal_id
    {
        return Err(SystemServiceError::Invariant(
            "channel binding idempotency conflict".to_string(),
        ));
    }
    Ok(())
}
