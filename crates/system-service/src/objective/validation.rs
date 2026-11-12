use crate::{
    budget::objective_budget_has_remaining_tx, turns::is_terminal_turn_state,
    AdmitObjectiveAttempt, ChangeObjectiveState, ListObjectives, ObjectiveAttemptRecord,
    ObjectiveRecord, ReconcileObjectiveCancellation, RequestObjectiveCancel, Result,
    ReviewObjectiveAttempt, SystemServiceError,
};
use rusqlite::{params, OptionalExtension};
use std::collections::HashSet;

const TERMINAL_OBJECTIVE_STATES: &[&str] = &["limit_reached", "succeeded", "failed", "cancelled"];

const LIVE_OBJECTIVE_STATES: &[&str] = &["active", "paused", "blocked", "cancel_requested"];

pub(super) const MAX_OBJECTIVE_ATTEMPTS: i64 = 1_000;

pub(super) const MAX_BLOCKED_ATTEMPTS: i64 = 100;

pub(super) const MAX_OBJECTIVE_ITEMS: usize = 128;

pub(super) const MAX_OBJECTIVE_TEXT_BYTES: usize = 64 * 1024;

pub(super) const MAX_REASON_BYTES: usize = 4 * 1024;

#[derive(Debug)]
pub(super) struct StateCommandRecord {
    pub(super) objective_id: String,
    pub(super) command: String,
    pub(super) request_digest: String,
}

pub(super) fn validate_list_objectives(request: &ListObjectives) -> Result<()> {
    validate_optional_non_empty(request.session_id.as_deref(), "objective list session_id")?;
    validate_optional_non_empty(
        request.principal_id.as_deref(),
        "objective list principal_id",
    )?;
    if let Some(states) = &request.states {
        if states.is_empty()
            || states.len() > LIVE_OBJECTIVE_STATES.len() + TERMINAL_OBJECTIVE_STATES.len()
        {
            return Err(SystemServiceError::Invariant(
                "objective list states must be bounded and non-empty".to_string(),
            ));
        }
        let mut unique = HashSet::new();
        for state in states {
            validate_objective_state(state)?;
            if !unique.insert(state) {
                return Err(SystemServiceError::Invariant(
                    "objective list states must be unique".to_string(),
                ));
            }
        }
    }
    Ok(())
}

pub(super) fn validate_change_objective_state(request: &ChangeObjectiveState) -> Result<()> {
    validate_non_empty(&request.objective_id, "objective state objective_id")?;
    validate_non_empty(&request.idempotency_key, "objective state idempotency_key")?;
    validate_optional_bounded_text(request.reason.as_deref(), "objective state reason")
}

pub(super) fn validate_admit_objective_attempt(request: &AdmitObjectiveAttempt) -> Result<()> {
    validate_non_empty(&request.objective_id, "objective admission objective_id")?;
    validate_non_empty(
        &request.idempotency_key,
        "objective admission idempotency_key",
    )?;
    validate_attempt_trigger_kind(&request.trigger)?;
    if request.turn.budget_grant_id.is_some() {
        return Err(SystemServiceError::Invariant(
            "objective admission owns budget grant selection".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn validate_objective_turn(
    objective: &ObjectiveRecord,
    request: &AdmitObjectiveAttempt,
) -> Result<()> {
    let turn = &request.turn;
    if turn.session_id != objective.session_id {
        return Err(SystemServiceError::Invariant(
            "objective attempt must target its bound session".to_string(),
        ));
    }
    if turn.principal_id != objective.principal_id {
        return Err(SystemServiceError::Invariant(
            "objective attempt principal must match the objective".to_string(),
        ));
    }
    let origin = turn.origin.as_ref().and_then(serde_json::Value::as_object);
    if origin
        .and_then(|value| value.get("kind"))
        .and_then(|value| value.as_str())
        != Some("objective")
        || origin
            .and_then(|value| value.get("sourceRef"))
            .and_then(|value| value.as_str())
            != Some(objective.id.as_str())
        || origin.is_some_and(|value| {
            value
                .keys()
                .any(|key| !matches!(key.as_str(), "kind" | "sourceRef" | "metadata"))
                || value
                    .get("metadata")
                    .is_some_and(|metadata| !metadata.is_object())
        })
    {
        return Err(SystemServiceError::Invariant(
            "objective attempt requires an exact Objective origin".to_string(),
        ));
    }
    if turn
        .input_type
        .as_deref()
        .is_some_and(|value| value != "user")
        || turn
            .intent
            .as_deref()
            .is_some_and(|value| value != "normal")
        || turn.run_control_policy.is_some()
        || turn.expected_turn_id.is_some()
        || turn.regenerates_turn_id.is_some()
        || turn.scheduled_at.is_some()
        || turn.not_before.is_some()
    {
        return Err(SystemServiceError::Invariant(
            "objective attempt must be a fresh immediate normal turn".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn validate_review_objective_attempt(request: &ReviewObjectiveAttempt) -> Result<()> {
    validate_optional_non_empty(request.id.as_deref(), "objective review id")?;
    validate_non_empty(&request.objective_id, "objective review objective_id")?;
    validate_non_empty(&request.attempt_id, "objective review attempt_id")?;
    validate_non_empty(&request.idempotency_key, "objective review idempotency_key")?;
    validate_optional_bounded_text(request.reason.as_deref(), "objective review reason")?;
    if !matches!(
        request.disposition.as_str(),
        "continue" | "blocked" | "succeeded" | "failed"
    ) {
        return Err(SystemServiceError::Invariant(
            "objective review disposition is invalid".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn validate_request_objective_cancel(request: &RequestObjectiveCancel) -> Result<()> {
    validate_non_empty(&request.objective_id, "objective cancel objective_id")?;
    validate_bounded_text(&request.reason, "objective cancel reason", MAX_REASON_BYTES)?;
    validate_non_empty(&request.idempotency_key, "objective cancel idempotency_key")
}

pub(super) fn validate_reconcile_objective_cancellation(
    request: &ReconcileObjectiveCancellation,
) -> Result<()> {
    validate_non_empty(
        &request.objective_id,
        "objective cancellation reconciliation objective_id",
    )?;
    validate_non_empty(
        &request.attempt_id,
        "objective cancellation reconciliation attempt_id",
    )?;
    validate_non_empty(
        &request.idempotency_key,
        "objective cancellation reconciliation idempotency_key",
    )
}

pub(super) fn objective_limit_reason_tx<'a>(
    tx: &rusqlite::Transaction<'_>,
    objective: &ObjectiveRecord,
    next_attempt_number: i64,
    now: i64,
) -> Result<Option<&'a str>> {
    if next_attempt_number > objective.stop_policy.max_attempts {
        return Ok(Some("max_attempts"));
    }
    if objective
        .stop_policy
        .deadline_at
        .is_some_and(|deadline| now >= deadline)
    {
        return Ok(Some("deadline"));
    }
    if let Some(limit) = &objective.stop_policy.budget {
        if !objective_budget_has_remaining_tx(tx, &objective.id, limit)? {
            return Ok(Some("budget"));
        }
    }
    Ok(None)
}

pub(super) fn require_terminal_attempt_turn_tx(
    tx: &rusqlite::Transaction<'_>,
    attempt: &ObjectiveAttemptRecord,
) -> Result<()> {
    let identity: Option<(String, String, String, String)> = tx
        .query_row(
            "SELECT state, primary_input_id, job_id, execution_binding_digest
             FROM session_turn WHERE id = ?",
            params![attempt.turn_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .optional()?;
    let Some((state, input_id, job_id, binding_digest)) = identity else {
        return Err(SystemServiceError::Invariant(
            "objective attempt turn does not exist".to_string(),
        ));
    };
    if input_id != attempt.input_id
        || job_id != attempt.job_id
        || binding_digest != attempt.execution_binding_digest
    {
        return Err(SystemServiceError::Invariant(
            "objective attempt canonical execution binding changed".to_string(),
        ));
    }
    if !is_terminal_turn_state(&state) {
        return Err(SystemServiceError::Conflict(format!(
            "objective attempt turn is not terminal: {state}"
        )));
    }
    Ok(())
}

pub(super) fn validate_state_command(
    command: &StateCommandRecord,
    objective_id: &str,
    expected_command: &str,
    request_digest: &str,
) -> Result<()> {
    if command.objective_id != objective_id || command.command != expected_command {
        return Err(SystemServiceError::Invariant(
            "objective state idempotency key was reused for another command".to_string(),
        ));
    }
    require_matching_digest(
        &command.request_digest,
        request_digest,
        "objective state command",
    )
}

pub(super) fn require_objective_revision(
    objective: &ObjectiveRecord,
    expected_revision: i64,
) -> Result<()> {
    if objective.revision != expected_revision {
        return Err(objective_revision_conflict(
            &objective.id,
            expected_revision,
        ));
    }
    Ok(())
}

pub(super) fn objective_revision_conflict(
    objective_id: &str,
    expected_revision: i64,
) -> SystemServiceError {
    SystemServiceError::Conflict(format!(
        "objective revision changed: {objective_id} expected {expected_revision}"
    ))
}

pub(super) fn map_live_objective_conflict(error: rusqlite::Error) -> SystemServiceError {
    if matches!(
        &error,
        rusqlite::Error::SqliteFailure(code, _)
            if code.code == rusqlite::ErrorCode::ConstraintViolation
    ) {
        return SystemServiceError::Conflict(
            "session already has a nonterminal objective".to_string(),
        );
    }
    error.into()
}

pub(super) fn validate_attempt_trigger(trigger: &str, attempt_number: i64) -> Result<()> {
    validate_attempt_trigger_kind(trigger)?;
    if (attempt_number == 1 && trigger != "initial") || (attempt_number > 1 && trigger == "initial")
    {
        return Err(SystemServiceError::Invariant(
            "objective attempt trigger does not match attempt number".to_string(),
        ));
    }
    Ok(())
}

fn validate_attempt_trigger_kind(trigger: &str) -> Result<()> {
    if !matches!(
        trigger,
        "initial" | "automatic_continuation" | "user_resume"
    ) {
        return Err(SystemServiceError::Invariant(
            "objective attempt trigger is invalid".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn validate_objective_state(state: &str) -> Result<()> {
    if LIVE_OBJECTIVE_STATES.contains(&state) || TERMINAL_OBJECTIVE_STATES.contains(&state) {
        Ok(())
    } else {
        Err(SystemServiceError::Invariant(
            "objective state is invalid".to_string(),
        ))
    }
}

pub(super) fn validate_reason_code(code: &str) -> Result<()> {
    if matches!(
        code,
        "created"
            | "user_paused"
            | "user_resumed"
            | "verification_inconclusive"
            | "execution_recovery_required"
            | "verification_succeeded"
            | "verification_blocked"
            | "max_attempts"
            | "deadline"
            | "budget"
            | "verification_failed"
            | "cancel_requested"
            | "cancelled"
            | "unrecoverable_failure"
    ) {
        Ok(())
    } else {
        Err(SystemServiceError::Invariant(
            "objective reason code is invalid".to_string(),
        ))
    }
}

pub(super) fn validate_verifier_kind(kind: &str) -> Result<()> {
    if matches!(kind, "model" | "script" | "human" | "runtime") {
        Ok(())
    } else {
        Err(SystemServiceError::Invariant(
            "objective verifier kind is invalid".to_string(),
        ))
    }
}

pub(super) fn validate_verification_result(result: &str) -> Result<()> {
    if matches!(result, "passed" | "failed" | "inconclusive" | "blocked") {
        Ok(())
    } else {
        Err(SystemServiceError::Invariant(
            "objective verification result is invalid".to_string(),
        ))
    }
}

pub(super) fn is_terminal_objective_state(state: &str) -> bool {
    TERMINAL_OBJECTIVE_STATES.contains(&state)
}

pub(super) fn parse_json_value<T: serde::de::DeserializeOwned>(
    value: &serde_json::Value,
    name: &str,
) -> Result<T> {
    serde_json::from_value(value.clone())
        .map_err(|error| SystemServiceError::Invariant(format!("{name} is invalid: {error}")))
}

pub(super) fn validate_string_list(values: &[String], name: &str) -> Result<()> {
    if values.len() > MAX_OBJECTIVE_ITEMS {
        return Err(SystemServiceError::Invariant(format!(
            "{name} is too large"
        )));
    }
    for value in values {
        validate_bounded_text(value, name, MAX_REASON_BYTES)?;
    }
    Ok(())
}

pub(super) fn validate_non_empty(value: &str, name: &str) -> Result<()> {
    if value.trim().is_empty() {
        return Err(SystemServiceError::Invariant(format!(
            "{name} must not be empty"
        )));
    }
    Ok(())
}

pub(super) fn validate_optional_non_empty(value: Option<&str>, name: &str) -> Result<()> {
    if let Some(value) = value {
        validate_non_empty(value, name)?;
    }
    Ok(())
}

pub(super) fn validate_bounded_text(value: &str, name: &str, max_bytes: usize) -> Result<()> {
    validate_non_empty(value, name)?;
    if value.len() > max_bytes {
        return Err(SystemServiceError::Invariant(format!(
            "{name} exceeds {max_bytes} bytes"
        )));
    }
    Ok(())
}

pub(super) fn validate_optional_bounded_text(value: Option<&str>, name: &str) -> Result<()> {
    if let Some(value) = value {
        validate_bounded_text(value, name, MAX_REASON_BYTES)?;
    }
    Ok(())
}

pub(super) fn validate_sha256(value: &str, name: &str) -> Result<()> {
    if value.len() != 64 || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(SystemServiceError::Invariant(format!(
            "{name} must be a SHA-256 hex digest"
        )));
    }
    Ok(())
}

pub(super) fn digest_request<T: serde::Serialize>(request: &T) -> Result<String> {
    Ok(crate::util::hex_sha256(&serde_json::to_vec(request)?))
}

pub(super) fn require_matching_digest(stored: &str, requested: &str, name: &str) -> Result<()> {
    if stored != requested {
        return Err(SystemServiceError::Invariant(format!(
            "conflicting repeated {name}"
        )));
    }
    Ok(())
}
