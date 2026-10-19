use super::validation::{
    objective_revision_conflict, validate_list_objectives, validate_non_empty,
    validate_objective_state, validate_reason_code, validate_verification_result,
    StateCommandRecord,
};
use crate::{
    event_store::append_event_tx,
    rows::{
        row_to_objective, row_to_objective_attempt, row_to_objective_attempt_review,
        row_to_objective_verification,
    },
    EventScope, ListObjectiveAttemptReviews, ListObjectiveAttempts, ListObjectiveVerifications,
    ListObjectives, ObjectiveAttemptRecord, ObjectiveAttemptReviewRecord, ObjectiveRecord,
    ObjectiveVerificationRecord, Result, SystemService, SystemServiceError,
};
use rusqlite::{params, params_from_iter, OptionalExtension, ToSql};
use uuid::Uuid;

const OBJECTIVE_SELECT: &str =
    "SELECT id, session_id, principal_id, objective, boundaries_json, constraints_json,
            success_criteria_json, verification_policy_json, stop_policy_json,
            revision, state, reason_code, reason_detail, active_attempt_id,
            created_at, updated_at, closed_at
     FROM objective";

const OBJECTIVE_ATTEMPT_SELECT: &str =
    "SELECT id, objective_id, attempt_number, input_id, turn_id, job_id,
            execution_binding_digest, trigger, budget_grant_id, idempotency_key, bound_at
     FROM objective_attempt";

const OBJECTIVE_REVIEW_SELECT: &str =
    "SELECT id, objective_id, attempt_id, disposition, reason, created_at
     FROM objective_attempt_review";

const OBJECTIVE_VERIFICATION_SELECT: &str =
    "SELECT id, objective_id, attempt_id, requirement_id, verifier_kind,
            verifier_ref, result, reason, evidence_json, created_at
     FROM objective_verification";

#[allow(clippy::too_many_arguments)]
pub(super) fn update_objective_tx(
    tx: &rusqlite::Transaction<'_>,
    objective: &ObjectiveRecord,
    state: &str,
    reason_code: &str,
    reason_detail: Option<&str>,
    active_attempt_id: Option<&str>,
    close: bool,
    now: i64,
) -> Result<ObjectiveRecord> {
    validate_objective_state(state)?;
    validate_reason_code(reason_code)?;
    let closed_at = close.then_some(now);
    let changed = tx.execute(
        "UPDATE objective
         SET state = ?, reason_code = ?, reason_detail = ?, active_attempt_id = ?,
             revision = revision + 1, updated_at = ?, closed_at = ?
         WHERE id = ? AND revision = ?",
        params![
            state,
            reason_code,
            reason_detail,
            active_attempt_id,
            now,
            closed_at,
            objective.id,
            objective.revision,
        ],
    )?;
    if changed != 1 {
        return Err(objective_revision_conflict(
            &objective.id,
            objective.revision,
        ));
    }
    get_objective_tx(tx, &objective.id)
}

pub(super) fn record_state_command_tx(
    tx: &rusqlite::Transaction<'_>,
    idempotency_key: &str,
    before: &ObjectiveRecord,
    after: &ObjectiveRecord,
    command: &str,
    request_digest: &str,
    now: i64,
) -> Result<()> {
    tx.execute(
        "INSERT INTO objective_state_command (
            idempotency_key, objective_id, command, request_digest,
            from_revision, to_revision, from_state, to_state, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params![
            idempotency_key,
            before.id,
            command,
            request_digest,
            before.revision,
            after.revision,
            before.state,
            after.state,
            now,
        ],
    )?;
    Ok(())
}

pub(super) fn append_objective_state_event_tx(
    tx: &rusqlite::Transaction<'_>,
    before: &ObjectiveRecord,
    after: &ObjectiveRecord,
    cause: &str,
    now: i64,
) -> Result<()> {
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        "objective.state_changed",
        &EventScope {
            session_id: Some(after.session_id.clone()),
            objective_id: Some(after.id.clone()),
            ..EventScope::default()
        },
        &serde_json::json!({
            "objectiveId": after.id,
            "fromRevision": before.revision,
            "toRevision": after.revision,
            "fromState": before.state,
            "toState": after.state,
            "reason": after.reason,
            "cause": cause,
            "updatedAt": now
        }),
        now,
    )?;
    Ok(())
}

pub(super) fn find_state_command_tx(
    tx: &rusqlite::Transaction<'_>,
    idempotency_key: &str,
) -> Result<Option<StateCommandRecord>> {
    tx.query_row(
        "SELECT objective_id, command, request_digest
         FROM objective_state_command WHERE idempotency_key = ?",
        params![idempotency_key],
        |row| {
            Ok(StateCommandRecord {
                objective_id: row.get(0)?,
                command: row.get(1)?,
                request_digest: row.get(2)?,
            })
        },
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn find_objective_by_create_key_tx(
    tx: &rusqlite::Transaction<'_>,
    idempotency_key: &str,
) -> Result<Option<ObjectiveRecord>> {
    tx.query_row(
        &format!("{OBJECTIVE_SELECT} WHERE create_idempotency_key = ?"),
        params![idempotency_key],
        row_to_objective,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_objective_tx(
    tx: &rusqlite::Transaction<'_>,
    objective_id: &str,
) -> Result<ObjectiveRecord> {
    tx.query_row(
        &format!("{OBJECTIVE_SELECT} WHERE id = ?"),
        params![objective_id],
        row_to_objective,
    )
    .optional()?
    .ok_or_else(|| {
        SystemServiceError::Invariant(format!("objective does not exist: {objective_id}"))
    })
}

fn get_optional_objective_conn(
    conn: &rusqlite::Connection,
    objective_id: &str,
) -> Result<Option<ObjectiveRecord>> {
    conn.query_row(
        &format!("{OBJECTIVE_SELECT} WHERE id = ?"),
        params![objective_id],
        row_to_objective,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_objective_attempt_tx(
    tx: &rusqlite::Transaction<'_>,
    attempt_id: &str,
) -> Result<ObjectiveAttemptRecord> {
    tx.query_row(
        &format!("{OBJECTIVE_ATTEMPT_SELECT} WHERE id = ?"),
        params![attempt_id],
        row_to_objective_attempt,
    )
    .optional()?
    .ok_or_else(|| {
        SystemServiceError::Invariant(format!("objective attempt does not exist: {attempt_id}"))
    })
}

pub(super) fn find_objective_attempt_by_key_tx(
    tx: &rusqlite::Transaction<'_>,
    idempotency_key: &str,
) -> Result<Option<ObjectiveAttemptRecord>> {
    tx.query_row(
        &format!("{OBJECTIVE_ATTEMPT_SELECT} WHERE idempotency_key = ?"),
        params![idempotency_key],
        row_to_objective_attempt,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_objective_review_tx(
    tx: &rusqlite::Transaction<'_>,
    review_id: &str,
) -> Result<ObjectiveAttemptReviewRecord> {
    tx.query_row(
        &format!("{OBJECTIVE_REVIEW_SELECT} WHERE id = ?"),
        params![review_id],
        row_to_objective_attempt_review,
    )
    .map_err(Into::into)
}

pub(super) fn find_objective_review_by_key_tx(
    tx: &rusqlite::Transaction<'_>,
    idempotency_key: &str,
) -> Result<Option<ObjectiveAttemptReviewRecord>> {
    tx.query_row(
        &format!("{OBJECTIVE_REVIEW_SELECT} WHERE idempotency_key = ?"),
        params![idempotency_key],
        row_to_objective_attempt_review,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn get_objective_verification_tx(
    tx: &rusqlite::Transaction<'_>,
    verification_id: &str,
) -> Result<ObjectiveVerificationRecord> {
    tx.query_row(
        &format!("{OBJECTIVE_VERIFICATION_SELECT} WHERE id = ?"),
        params![verification_id],
        row_to_objective_verification,
    )
    .map_err(Into::into)
}

pub(super) fn list_objective_verifications_tx(
    tx: &rusqlite::Transaction<'_>,
    review_id: &str,
) -> Result<Vec<ObjectiveVerificationRecord>> {
    let mut stmt = tx.prepare(&format!(
        "{OBJECTIVE_VERIFICATION_SELECT} WHERE review_id = ?
         ORDER BY created_at ASC, id ASC"
    ))?;
    let verifications =
        collect_verifications(stmt.query_map(params![review_id], row_to_objective_verification)?)?;
    Ok(verifications)
}

pub(super) fn count_objective_attempts_tx(
    tx: &rusqlite::Transaction<'_>,
    objective_id: &str,
) -> Result<i64> {
    tx.query_row(
        "SELECT COUNT(*) FROM objective_attempt WHERE objective_id = ?",
        params![objective_id],
        |row| row.get(0),
    )
    .map_err(Into::into)
}

pub(super) fn consecutive_blocked_reviews_tx(
    tx: &rusqlite::Transaction<'_>,
    objective_id: &str,
) -> Result<i64> {
    let mut stmt = tx.prepare(
        "SELECT review.disposition
         FROM objective_attempt_review review
         JOIN objective_attempt attempt ON attempt.id = review.attempt_id
         WHERE review.objective_id = ?
         ORDER BY attempt.attempt_number DESC",
    )?;
    let rows = stmt.query_map(params![objective_id], |row| row.get::<_, String>(0))?;
    let mut count = 0;
    for row in rows {
        if row? != "blocked" {
            break;
        }
        count += 1;
    }
    Ok(count)
}

fn collect_objectives(
    rows: rusqlite::MappedRows<
        '_,
        impl FnMut(&rusqlite::Row<'_>) -> rusqlite::Result<ObjectiveRecord>,
    >,
) -> Result<Vec<ObjectiveRecord>> {
    collect_rows(rows)
}

fn collect_attempts(
    rows: rusqlite::MappedRows<
        '_,
        impl FnMut(&rusqlite::Row<'_>) -> rusqlite::Result<ObjectiveAttemptRecord>,
    >,
) -> Result<Vec<ObjectiveAttemptRecord>> {
    collect_rows(rows)
}

fn collect_reviews(
    rows: rusqlite::MappedRows<
        '_,
        impl FnMut(&rusqlite::Row<'_>) -> rusqlite::Result<ObjectiveAttemptReviewRecord>,
    >,
) -> Result<Vec<ObjectiveAttemptReviewRecord>> {
    collect_rows(rows)
}

fn collect_verifications(
    rows: rusqlite::MappedRows<
        '_,
        impl FnMut(&rusqlite::Row<'_>) -> rusqlite::Result<ObjectiveVerificationRecord>,
    >,
) -> Result<Vec<ObjectiveVerificationRecord>> {
    collect_rows(rows)
}

fn collect_rows<T>(rows: impl Iterator<Item = rusqlite::Result<T>>) -> Result<Vec<T>> {
    let mut records = Vec::new();
    for row in rows {
        records.push(row?);
    }
    Ok(records)
}

impl SystemService {
    pub fn get_objective(&self, objective_id: &str) -> Result<Option<ObjectiveRecord>> {
        validate_non_empty(objective_id, "objective_id")?;
        let conn = self.connect()?;
        get_optional_objective_conn(&conn, objective_id)
    }

    pub fn list_objectives(&self, request: &ListObjectives) -> Result<Vec<ObjectiveRecord>> {
        validate_list_objectives(request)?;
        let mut sql = format!("{OBJECTIVE_SELECT} WHERE 1 = 1");
        let mut values: Vec<Box<dyn ToSql>> = Vec::new();
        if let Some(session_id) = &request.session_id {
            sql.push_str(" AND session_id = ?");
            values.push(Box::new(session_id.clone()));
        }
        if let Some(principal_id) = &request.principal_id {
            sql.push_str(" AND principal_id = ?");
            values.push(Box::new(principal_id.clone()));
        }
        if let Some(states) = &request.states {
            sql.push_str(" AND state IN (");
            sql.push_str(&vec!["?"; states.len()].join(","));
            sql.push(')');
            values.extend(
                states
                    .iter()
                    .cloned()
                    .map(|state| Box::new(state) as Box<dyn ToSql>),
            );
        }
        sql.push_str(" ORDER BY updated_at DESC, id ASC LIMIT ?");
        values.push(Box::new(request.limit.unwrap_or(100).clamp(1, 1_000)));
        let conn = self.connect()?;
        let mut stmt = conn.prepare(&sql)?;
        let objectives = collect_objectives(stmt.query_map(
            params_from_iter(values.iter().map(|value| value.as_ref())),
            row_to_objective,
        )?)?;
        Ok(objectives)
    }

    pub fn list_objective_attempts(
        &self,
        request: &ListObjectiveAttempts,
    ) -> Result<Vec<ObjectiveAttemptRecord>> {
        validate_non_empty(&request.objective_id, "objective attempt objective_id")?;
        let conn = self.connect()?;
        let mut stmt = conn.prepare(&format!(
            "{OBJECTIVE_ATTEMPT_SELECT}
             WHERE objective_id = ? ORDER BY attempt_number ASC, id ASC LIMIT ?"
        ))?;
        let attempts = collect_attempts(stmt.query_map(
            params![
                request.objective_id,
                request.limit.unwrap_or(100).clamp(1, 1_000)
            ],
            row_to_objective_attempt,
        )?)?;
        Ok(attempts)
    }

    pub fn list_objective_attempt_reviews(
        &self,
        request: &ListObjectiveAttemptReviews,
    ) -> Result<Vec<ObjectiveAttemptReviewRecord>> {
        validate_non_empty(&request.objective_id, "objective review objective_id")?;
        let mut sql = format!("{OBJECTIVE_REVIEW_SELECT} WHERE objective_id = ?");
        let mut values: Vec<Box<dyn ToSql>> = vec![Box::new(request.objective_id.clone())];
        if let Some(attempt_id) = &request.attempt_id {
            sql.push_str(" AND attempt_id = ?");
            values.push(Box::new(attempt_id.clone()));
        }
        sql.push_str(" ORDER BY created_at ASC, id ASC LIMIT ?");
        values.push(Box::new(request.limit.unwrap_or(100).clamp(1, 1_000)));
        let conn = self.connect()?;
        let mut stmt = conn.prepare(&sql)?;
        let reviews = collect_reviews(stmt.query_map(
            params_from_iter(values.iter().map(|value| value.as_ref())),
            row_to_objective_attempt_review,
        )?)?;
        Ok(reviews)
    }

    pub fn list_objective_verifications(
        &self,
        request: &ListObjectiveVerifications,
    ) -> Result<Vec<ObjectiveVerificationRecord>> {
        validate_non_empty(&request.objective_id, "objective verification objective_id")?;
        if let Some(result) = &request.result {
            validate_verification_result(result)?;
        }
        let mut sql = format!("{OBJECTIVE_VERIFICATION_SELECT} WHERE objective_id = ?");
        let mut values: Vec<Box<dyn ToSql>> = vec![Box::new(request.objective_id.clone())];
        if let Some(attempt_id) = &request.attempt_id {
            sql.push_str(" AND attempt_id = ?");
            values.push(Box::new(attempt_id.clone()));
        }
        if let Some(requirement_id) = &request.requirement_id {
            sql.push_str(" AND requirement_id = ?");
            values.push(Box::new(requirement_id.clone()));
        }
        if let Some(result) = &request.result {
            sql.push_str(" AND result = ?");
            values.push(Box::new(result.clone()));
        }
        sql.push_str(" ORDER BY created_at ASC, id ASC LIMIT ?");
        values.push(Box::new(request.limit.unwrap_or(100).clamp(1, 1_000)));
        let conn = self.connect()?;
        let mut stmt = conn.prepare(&sql)?;
        let verifications = collect_verifications(stmt.query_map(
            params_from_iter(values.iter().map(|value| value.as_ref())),
            row_to_objective_verification,
        )?)?;
        Ok(verifications)
    }
}
