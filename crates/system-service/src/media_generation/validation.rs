use crate::{Result, SystemServiceError};

pub(super) fn validate_terminal_outcome(outcome: &str) -> Result<()> {
    if matches!(outcome, "failed" | "cancelled" | "recovery_required") {
        Ok(())
    } else {
        Err(SystemServiceError::InvalidInput(format!(
            "invalid media generation terminal outcome: {outcome}"
        )))
    }
}

pub(super) fn validate_completed_poll_outcome(outcome: &str) -> Result<()> {
    if matches!(outcome, "none" | "completed") {
        Ok(())
    } else {
        Err(SystemServiceError::InvalidInput(format!(
            "invalid successful media generation poll outcome: {outcome}"
        )))
    }
}

pub(super) fn ensure_successful_poll_source(state: &str, outcome: &str) -> Result<()> {
    let valid = match state {
        "polling" => outcome == "completed",
        "submitting" | "materializing" => outcome == "none",
        _ => false,
    };
    if valid {
        Ok(())
    } else {
        Err(SystemServiceError::Invariant(format!(
            "media generation poll outcome {outcome} is invalid for {state} state"
        )))
    }
}

pub(super) fn validate_terminal_poll_outcome(outcome: &str) -> Result<()> {
    if matches!(
        outcome,
        "none" | "completed" | "provider_failure" | "transient_error"
    ) {
        Ok(())
    } else {
        Err(SystemServiceError::InvalidInput(format!(
            "invalid media generation terminal poll outcome: {outcome}"
        )))
    }
}

pub(super) fn is_terminal(state: &str) -> bool {
    matches!(
        state,
        "succeeded" | "failed" | "cancelled" | "recovery_required"
    )
}

pub(super) fn ensure_lease(
    job: &crate::SchedulerJobRecord,
    worker_id: &str,
    lease_token: &str,
) -> Result<()> {
    if job.state != "running"
        || job.lease_owner.as_deref() != Some(worker_id)
        || job.lease_token.as_deref() != Some(lease_token)
    {
        return Err(SystemServiceError::Invariant(
            "media generation operation does not own the active job lease".to_string(),
        ));
    }
    Ok(())
}
