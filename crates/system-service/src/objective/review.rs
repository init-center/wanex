use super::{
    repository::{
        append_objective_state_event_tx, consecutive_blocked_reviews_tx,
        find_objective_review_by_key_tx, get_objective_attempt_tx, get_objective_review_tx,
        get_objective_tx, get_objective_verification_tx, list_objective_verifications_tx,
        update_objective_tx,
    },
    validation::{
        digest_request, require_matching_digest, require_objective_revision,
        require_terminal_attempt_turn_tx, validate_non_empty, validate_optional_bounded_text,
        validate_review_objective_attempt, validate_sha256, validate_verification_result,
        MAX_OBJECTIVE_ITEMS,
    },
};
use crate::{
    budget::objective_budget_has_remaining_tx, event_store::append_event_tx, EventScope,
    ObjectiveAttemptRecord, ObjectiveAttemptReviewRecord, ObjectiveRecord,
    ObjectiveVerificationRecord, ObjectiveVerificationSubmission, Result, ReviewObjectiveAttempt,
    ReviewObjectiveAttemptReceipt, SystemService, SystemServiceError,
};
use rusqlite::params;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

fn validate_verification_submissions(
    objective: &ObjectiveRecord,
    submissions: &[ObjectiveVerificationSubmission],
    disposition: &str,
) -> Result<()> {
    if submissions.len() > MAX_OBJECTIVE_ITEMS {
        return Err(SystemServiceError::Invariant(
            "objective verification submission is too large".to_string(),
        ));
    }
    let requirements: HashMap<_, _> = objective
        .verification_policy
        .requirements
        .iter()
        .map(|requirement| (requirement.id.as_str(), requirement))
        .collect();
    let mut seen = HashSet::new();
    let mut passed = HashSet::new();
    let mut has_blocked = false;
    for submission in submissions {
        let requirement = requirements
            .get(submission.requirement_id.as_str())
            .ok_or_else(|| {
                SystemServiceError::Invariant(format!(
                    "objective verification references unknown requirement: {}",
                    submission.requirement_id
                ))
            })?;
        if !seen.insert(submission.requirement_id.as_str()) {
            return Err(SystemServiceError::Invariant(
                "objective verification requirement is duplicated".to_string(),
            ));
        }
        if submission.verifier_kind != requirement.verifier_kind
            || submission.verifier_ref != requirement.verifier_ref
        {
            return Err(SystemServiceError::Invariant(
                "objective verification authority does not match frozen policy".to_string(),
            ));
        }
        validate_verification_result(&submission.result)?;
        validate_optional_bounded_text(
            submission.reason.as_deref(),
            "objective verification reason",
        )?;
        if submission.evidence.is_empty() || submission.evidence.len() > MAX_OBJECTIVE_ITEMS {
            return Err(SystemServiceError::Invariant(
                "objective verification evidence must be bounded and non-empty".to_string(),
            ));
        }
        for evidence in &submission.evidence {
            validate_verification_evidence(evidence)?;
        }
        if submission.result == "passed" {
            passed.insert(submission.requirement_id.as_str());
        }
        has_blocked |= submission.result == "blocked";
    }
    let all_passed = passed.len() == requirements.len();
    if disposition == "succeeded" && !all_passed {
        return Err(SystemServiceError::Invariant(
            "objective success requires every frozen verification requirement to pass".to_string(),
        ));
    }
    if disposition != "succeeded" && all_passed {
        return Err(SystemServiceError::Invariant(
            "a fully verified objective must settle as succeeded".to_string(),
        ));
    }
    if disposition == "blocked" && !has_blocked {
        return Err(SystemServiceError::Invariant(
            "a blocked objective review requires blocked verification evidence".to_string(),
        ));
    }
    Ok(())
}

fn validate_verification_evidence(evidence: &crate::ObjectiveVerificationEvidence) -> Result<()> {
    if !matches!(
        evidence.kind.as_str(),
        "provider_output"
            | "resource"
            | "tool_execution"
            | "runtime_projection"
            | "human_attestation"
    ) {
        return Err(SystemServiceError::Invariant(
            "objective verification evidence kind is invalid".to_string(),
        ));
    }
    validate_non_empty(
        &evidence.reference_id,
        "objective verification evidence reference_id",
    )?;
    validate_sha256(&evidence.digest, "objective verification evidence digest")
}

fn review_next_state_tx(
    tx: &rusqlite::Transaction<'_>,
    objective: &ObjectiveRecord,
    disposition: &str,
    attempt_number: i64,
    now: i64,
) -> Result<(&'static str, &'static str, bool)> {
    match disposition {
        "succeeded" => return Ok(("succeeded", "verification_succeeded", true)),
        "failed" => return Ok(("failed", "unrecoverable_failure", true)),
        _ => {}
    }
    if objective.state == "paused" {
        return Ok(("paused", "user_paused", false));
    }
    if attempt_number >= objective.stop_policy.max_attempts {
        return Ok(("limit_reached", "max_attempts", true));
    }
    if objective
        .stop_policy
        .deadline_at
        .is_some_and(|deadline| now >= deadline)
    {
        return Ok(("limit_reached", "deadline", true));
    }
    if let Some(limit) = &objective.stop_policy.budget {
        if !objective_budget_has_remaining_tx(tx, &objective.id, limit)? {
            return Ok(("limit_reached", "budget", true));
        }
    }
    if disposition == "blocked" {
        let blocked = consecutive_blocked_reviews_tx(tx, &objective.id)?;
        if blocked >= objective.stop_policy.max_consecutive_blocked_attempts {
            return Ok(("blocked", "verification_blocked", false));
        }
    }
    Ok(("active", "verification_failed", false))
}

fn insert_verifications_tx(
    tx: &rusqlite::Transaction<'_>,
    objective: &ObjectiveRecord,
    attempt: &ObjectiveAttemptRecord,
    review_id: &str,
    submissions: &[ObjectiveVerificationSubmission],
    now: i64,
) -> Result<Vec<ObjectiveVerificationRecord>> {
    let mut records = Vec::with_capacity(submissions.len());
    for submission in submissions {
        let id = format!("objectivever_{}", Uuid::now_v7());
        tx.execute(
            "INSERT INTO objective_verification (
                id, objective_id, attempt_id, review_id, requirement_id,
                verifier_kind, verifier_ref, result, reason, evidence_json, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                id,
                objective.id,
                attempt.id,
                review_id,
                submission.requirement_id,
                submission.verifier_kind,
                submission.verifier_ref,
                submission.result,
                submission.reason,
                serde_json::to_string(&submission.evidence)?,
                now,
            ],
        )?;
        append_event_tx(
            tx,
            &format!("evt_{}", Uuid::now_v7()),
            "objective.verification.recorded",
            &EventScope {
                session_id: Some(objective.session_id.clone()),
                turn_id: Some(attempt.turn_id.clone()),
                input_id: Some(attempt.input_id.clone()),
                objective_id: Some(objective.id.clone()),
                ..EventScope::default()
            },
            &serde_json::json!({
                "objectiveId": objective.id,
                "attemptId": attempt.id,
                "verificationId": id,
                "requirementId": submission.requirement_id,
                "result": submission.result,
                "createdAt": now
            }),
            now,
        )?;
        records.push(get_objective_verification_tx(tx, &id)?);
    }
    Ok(records)
}

fn validate_existing_review_tx(
    tx: &rusqlite::Transaction<'_>,
    review: &ObjectiveAttemptReviewRecord,
    request: &ReviewObjectiveAttempt,
    request_digest: &str,
) -> Result<()> {
    if review.objective_id != request.objective_id
        || review.attempt_id != request.attempt_id
        || review.disposition != request.disposition
    {
        return Err(SystemServiceError::Invariant(
            "objective review idempotency key was reused".to_string(),
        ));
    }
    let stored_digest: String = tx.query_row(
        "SELECT request_digest FROM objective_attempt_review WHERE id = ?",
        params![review.id],
        |row| row.get(0),
    )?;
    require_matching_digest(&stored_digest, request_digest, "objective review")
}

impl SystemService {
    pub fn review_objective_attempt(
        &self,
        request: &ReviewObjectiveAttempt,
    ) -> Result<ReviewObjectiveAttemptReceipt> {
        validate_review_objective_attempt(request)?;
        let submissions: Vec<ObjectiveVerificationSubmission> =
            serde_json::from_value(request.verifications.clone()).map_err(|error| {
                SystemServiceError::Invariant(format!(
                    "objective verifications are invalid: {error}"
                ))
            })?;
        let request_digest = digest_request(request)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        if let Some(existing) = find_objective_review_by_key_tx(&tx, &request.idempotency_key)? {
            validate_existing_review_tx(&tx, &existing, request, &request_digest)?;
            let objective = get_objective_tx(&tx, &request.objective_id)?;
            let attempt = get_objective_attempt_tx(&tx, &request.attempt_id)?;
            let verifications = list_objective_verifications_tx(&tx, &existing.id)?;
            tx.commit()?;
            return Ok(ReviewObjectiveAttemptReceipt {
                objective,
                attempt,
                review: existing,
                verifications,
            });
        }
        let objective = get_objective_tx(&tx, &request.objective_id)?;
        require_objective_revision(&objective, request.expected_revision)?;
        if !matches!(objective.state.as_str(), "active" | "paused") {
            return Err(SystemServiceError::Conflict(format!(
                "objective attempt cannot be reviewed in state {}",
                objective.state
            )));
        }
        if objective.active_attempt_id.as_deref() != Some(request.attempt_id.as_str()) {
            return Err(SystemServiceError::Conflict(
                "objective review does not target the active attempt".to_string(),
            ));
        }
        let attempt = get_objective_attempt_tx(&tx, &request.attempt_id)?;
        if attempt.objective_id != objective.id {
            return Err(SystemServiceError::Invariant(
                "objective attempt belongs to a different objective".to_string(),
            ));
        }
        require_terminal_attempt_turn_tx(&tx, &attempt)?;
        validate_verification_submissions(&objective, &submissions, &request.disposition)?;
        let review_id = request
            .id
            .clone()
            .unwrap_or_else(|| format!("objectivereview_{}", Uuid::now_v7()));
        tx.execute(
            "INSERT INTO objective_attempt_review (
                id, objective_id, attempt_id, disposition, reason,
                request_digest, idempotency_key, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                review_id,
                objective.id,
                attempt.id,
                request.disposition,
                request.reason,
                request_digest,
                request.idempotency_key,
                now,
            ],
        )?;
        let verifications =
            insert_verifications_tx(&tx, &objective, &attempt, &review_id, &submissions, now)?;
        let (to_state, reason_code, close) = review_next_state_tx(
            &tx,
            &objective,
            &request.disposition,
            attempt.attempt_number,
            now,
        )?;
        let updated = update_objective_tx(
            &tx,
            &objective,
            to_state,
            reason_code,
            request.reason.as_deref(),
            None,
            close,
            now,
        )?;
        let review = get_objective_review_tx(&tx, &review_id)?;
        append_event_tx(
            &tx,
            &format!("evt_{}", Uuid::now_v7()),
            "objective.attempt.reviewed",
            &EventScope {
                session_id: Some(objective.session_id.clone()),
                turn_id: Some(attempt.turn_id.clone()),
                input_id: Some(attempt.input_id.clone()),
                objective_id: Some(objective.id.clone()),
                ..EventScope::default()
            },
            &serde_json::json!({
                "objectiveId": objective.id,
                "attemptId": attempt.id,
                "reviewId": review.id,
                "disposition": review.disposition,
                "revision": updated.revision,
                "state": updated.state,
                "reviewedAt": now
            }),
            now,
        )?;
        append_objective_state_event_tx(&tx, &objective, &updated, "attempt_review", now)?;
        tx.commit()?;
        Ok(ReviewObjectiveAttemptReceipt {
            objective: updated,
            attempt,
            review,
            verifications,
        })
    }
}
