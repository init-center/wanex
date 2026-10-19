use super::json::json_from_column;
use crate::{
    ObjectiveAttemptRecord, ObjectiveAttemptReviewRecord, ObjectiveRecord, ObjectiveStateReason,
    ObjectiveVerificationRecord,
};

pub(crate) fn row_to_objective(row: &rusqlite::Row<'_>) -> rusqlite::Result<ObjectiveRecord> {
    let boundaries_json: String = row.get(4)?;
    let constraints_json: String = row.get(5)?;
    let success_criteria_json: String = row.get(6)?;
    let verification_policy_json: String = row.get(7)?;
    let stop_policy_json: String = row.get(8)?;
    Ok(ObjectiveRecord {
        id: row.get(0)?,
        session_id: row.get(1)?,
        principal_id: row.get(2)?,
        objective: row.get(3)?,
        boundaries: json_from_column(&boundaries_json, 4)?,
        constraints: json_from_column(&constraints_json, 5)?,
        success_criteria: json_from_column(&success_criteria_json, 6)?,
        verification_policy: json_from_column(&verification_policy_json, 7)?,
        stop_policy: json_from_column(&stop_policy_json, 8)?,
        revision: row.get(9)?,
        state: row.get(10)?,
        reason: ObjectiveStateReason {
            code: row.get(11)?,
            detail: row.get(12)?,
        },
        active_attempt_id: row.get(13)?,
        created_at: row.get(14)?,
        updated_at: row.get(15)?,
        closed_at: row.get(16)?,
    })
}

pub(crate) fn row_to_objective_attempt(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ObjectiveAttemptRecord> {
    Ok(ObjectiveAttemptRecord {
        id: row.get(0)?,
        objective_id: row.get(1)?,
        attempt_number: row.get(2)?,
        input_id: row.get(3)?,
        turn_id: row.get(4)?,
        job_id: row.get(5)?,
        execution_binding_digest: row.get(6)?,
        trigger: row.get(7)?,
        budget_grant_id: row.get(8)?,
        idempotency_key: row.get(9)?,
        bound_at: row.get(10)?,
    })
}

pub(crate) fn row_to_objective_attempt_review(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ObjectiveAttemptReviewRecord> {
    Ok(ObjectiveAttemptReviewRecord {
        id: row.get(0)?,
        objective_id: row.get(1)?,
        attempt_id: row.get(2)?,
        disposition: row.get(3)?,
        reason: row.get(4)?,
        created_at: row.get(5)?,
    })
}

pub(crate) fn row_to_objective_verification(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ObjectiveVerificationRecord> {
    let evidence_json: String = row.get(8)?;
    Ok(ObjectiveVerificationRecord {
        id: row.get(0)?,
        objective_id: row.get(1)?,
        attempt_id: row.get(2)?,
        requirement_id: row.get(3)?,
        verifier_kind: row.get(4)?,
        verifier_ref: row.get(5)?,
        result: row.get(6)?,
        reason: row.get(7)?,
        evidence: json_from_column(&evidence_json, 8)?,
        created_at: row.get(9)?,
    })
}
