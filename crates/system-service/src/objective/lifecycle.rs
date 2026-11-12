use super::{
    repository::{
        append_objective_state_event_tx, find_objective_by_create_key_tx, find_state_command_tx,
        get_objective_attempt_tx, get_objective_tx, record_state_command_tx, update_objective_tx,
    },
    validation::{
        digest_request, map_live_objective_conflict, parse_json_value, require_matching_digest,
        require_objective_revision, require_terminal_attempt_turn_tx, validate_bounded_text,
        validate_change_objective_state, validate_non_empty, validate_optional_non_empty,
        validate_state_command, validate_string_list, validate_verifier_kind, MAX_BLOCKED_ATTEMPTS,
        MAX_OBJECTIVE_ATTEMPTS, MAX_OBJECTIVE_ITEMS, MAX_OBJECTIVE_TEXT_BYTES, MAX_REASON_BYTES,
    },
};
use crate::{
    event_store::append_event_tx, ChangeObjectiveState, CreateObjective, EventScope,
    ObjectiveRecord, ObjectiveStopPolicy, ObjectiveSuccessCriterion, ObjectiveVerificationPolicy,
    Result, SystemService, SystemServiceError,
};
use rusqlite::{params, OptionalExtension};
use std::collections::HashSet;
use uuid::Uuid;

#[derive(Debug)]
struct ParsedCreateObjective {
    boundaries: Vec<String>,
    constraints: Vec<String>,
    success_criteria: Vec<ObjectiveSuccessCriterion>,
    verification_policy: ObjectiveVerificationPolicy,
    stop_policy: ObjectiveStopPolicy,
}

fn validate_create_objective(request: &CreateObjective, now: i64) -> Result<ParsedCreateObjective> {
    validate_optional_non_empty(request.id.as_deref(), "objective id")?;
    validate_non_empty(&request.session_id, "objective session_id")?;
    validate_non_empty(&request.principal_id, "objective principal_id")?;
    validate_bounded_text(
        &request.objective,
        "objective text",
        MAX_OBJECTIVE_TEXT_BYTES,
    )?;
    validate_non_empty(&request.idempotency_key, "objective idempotency_key")?;
    let boundaries: Vec<String> = parse_json_value(&request.boundaries, "objective boundaries")?;
    let constraints: Vec<String> = parse_json_value(&request.constraints, "objective constraints")?;
    let success_criteria: Vec<ObjectiveSuccessCriterion> =
        parse_json_value(&request.success_criteria, "objective success_criteria")?;
    let verification_policy: ObjectiveVerificationPolicy = parse_json_value(
        &request.verification_policy,
        "objective verification_policy",
    )?;
    let stop_policy: ObjectiveStopPolicy =
        parse_json_value(&request.stop_policy, "objective stop_policy")?;
    validate_string_list(&boundaries, "objective boundaries")?;
    validate_string_list(&constraints, "objective constraints")?;
    validate_objective_success_contract(&success_criteria, &verification_policy)?;
    validate_objective_stop_policy(&stop_policy, now)?;
    Ok(ParsedCreateObjective {
        boundaries,
        constraints,
        success_criteria,
        verification_policy,
        stop_policy,
    })
}

fn validate_objective_success_contract(
    criteria: &[ObjectiveSuccessCriterion],
    policy: &ObjectiveVerificationPolicy,
) -> Result<()> {
    if criteria.is_empty() || criteria.len() > MAX_OBJECTIVE_ITEMS {
        return Err(SystemServiceError::Invariant(
            "objective must have a bounded non-empty success criteria list".to_string(),
        ));
    }
    if policy.requirements.is_empty() || policy.requirements.len() > MAX_OBJECTIVE_ITEMS {
        return Err(SystemServiceError::Invariant(
            "objective must have a bounded non-empty verification policy".to_string(),
        ));
    }
    let mut criterion_ids = HashSet::new();
    for criterion in criteria {
        validate_non_empty(&criterion.id, "objective criterion id")?;
        validate_bounded_text(
            &criterion.description,
            "objective criterion description",
            MAX_REASON_BYTES,
        )?;
        if !criterion_ids.insert(criterion.id.as_str()) {
            return Err(SystemServiceError::Invariant(
                "objective success criterion ids must be unique".to_string(),
            ));
        }
    }
    let mut requirement_ids = HashSet::new();
    let mut covered = HashSet::new();
    for requirement in &policy.requirements {
        validate_non_empty(&requirement.id, "objective verification requirement id")?;
        validate_non_empty(&requirement.verifier_ref, "objective verifier_ref")?;
        validate_verifier_kind(&requirement.verifier_kind)?;
        if !requirement_ids.insert(requirement.id.as_str()) {
            return Err(SystemServiceError::Invariant(
                "objective verification requirement ids must be unique".to_string(),
            ));
        }
        if requirement.criterion_ids.is_empty() {
            return Err(SystemServiceError::Invariant(
                "objective verification requirement must cover a criterion".to_string(),
            ));
        }
        let mut local = HashSet::new();
        for criterion_id in &requirement.criterion_ids {
            if !criterion_ids.contains(criterion_id.as_str()) {
                return Err(SystemServiceError::Invariant(format!(
                    "objective verification references unknown criterion: {criterion_id}"
                )));
            }
            if !local.insert(criterion_id.as_str()) {
                return Err(SystemServiceError::Invariant(
                    "objective verification criterion ids must be unique".to_string(),
                ));
            }
            covered.insert(criterion_id.as_str());
        }
    }
    if covered.len() != criterion_ids.len() {
        return Err(SystemServiceError::Invariant(
            "every objective success criterion must be verified".to_string(),
        ));
    }
    Ok(())
}

fn validate_objective_stop_policy(policy: &ObjectiveStopPolicy, now: i64) -> Result<()> {
    if !(1..=MAX_OBJECTIVE_ATTEMPTS).contains(&policy.max_attempts) {
        return Err(SystemServiceError::Invariant(format!(
            "objective max_attempts must be between 1 and {MAX_OBJECTIVE_ATTEMPTS}"
        )));
    }
    if !(1..=MAX_BLOCKED_ATTEMPTS).contains(&policy.max_consecutive_blocked_attempts) {
        return Err(SystemServiceError::Invariant(format!(
            "objective max_consecutive_blocked_attempts must be between 1 and {MAX_BLOCKED_ATTEMPTS}"
        )));
    }
    if policy.deadline_at.is_some_and(|deadline| deadline <= now) {
        return Err(SystemServiceError::Invariant(
            "objective deadline_at must be in the future".to_string(),
        ));
    }
    if let Some(budget) = &policy.budget {
        let values = [
            budget.tokens,
            budget.cost_micros,
            budget.wall_time_ms,
            budget.tool_calls,
        ];
        if values.iter().flatten().any(|value| *value < 0)
            || !values.iter().flatten().any(|value| *value > 0)
        {
            return Err(SystemServiceError::Invariant(
                "objective budget must contain at least one positive dimension".to_string(),
            ));
        }
    }
    Ok(())
}

impl SystemService {
    pub fn create_objective(&self, request: &CreateObjective) -> Result<ObjectiveRecord> {
        let now = crate::util::now_ms();
        let parsed = validate_create_objective(request, now)?;
        let request_digest = digest_request(request)?;
        let id = request
            .id
            .clone()
            .unwrap_or_else(|| format!("objective_{}", Uuid::now_v7()));
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;

        if let Some(existing) = find_objective_by_create_key_tx(&tx, &request.idempotency_key)? {
            let stored_digest: String = tx.query_row(
                "SELECT create_request_digest FROM objective WHERE id = ?",
                params![existing.id],
                |row| row.get(0),
            )?;
            require_matching_digest(&stored_digest, &request_digest, "objective create")?;
            tx.commit()?;
            return Ok(existing);
        }

        let session_status: Option<String> = tx
            .query_row(
                "SELECT status FROM session WHERE id = ?",
                params![request.session_id],
                |row| row.get(0),
            )
            .optional()?;
        match session_status.as_deref() {
            Some("active") => {}
            Some(_) => {
                return Err(SystemServiceError::Conflict(format!(
                    "objective session is archived: {}",
                    request.session_id
                )))
            }
            None => {
                return Err(SystemServiceError::Invariant(format!(
                    "objective session does not exist: {}",
                    request.session_id
                )))
            }
        }

        tx.execute(
            "INSERT INTO objective (
                id, session_id, principal_id, objective, boundaries_json,
                constraints_json, success_criteria_json, verification_policy_json,
                stop_policy_json, revision, state, reason_code, reason_detail,
                active_attempt_id, create_request_digest, create_idempotency_key,
                created_at, updated_at, closed_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'active', 'created', NULL,
                       NULL, ?, ?, ?, ?, NULL)",
            params![
                id,
                request.session_id,
                request.principal_id,
                request.objective,
                serde_json::to_string(&parsed.boundaries)?,
                serde_json::to_string(&parsed.constraints)?,
                serde_json::to_string(&parsed.success_criteria)?,
                serde_json::to_string(&parsed.verification_policy)?,
                serde_json::to_string(&parsed.stop_policy)?,
                request_digest,
                request.idempotency_key,
                now,
                now,
            ],
        )
        .map_err(map_live_objective_conflict)?;
        append_event_tx(
            &tx,
            &format!("evt_{}", Uuid::now_v7()),
            "objective.created",
            &EventScope {
                session_id: Some(request.session_id.clone()),
                objective_id: Some(id.clone()),
                ..EventScope::default()
            },
            &serde_json::json!({
                "objectiveId": id,
                "sessionId": request.session_id,
                "revision": 1,
                "state": "active",
                "createdAt": now
            }),
            now,
        )?;
        let record = get_objective_tx(&tx, &id)?;
        tx.commit()?;
        Ok(record)
    }

    pub fn pause_objective(&self, request: &ChangeObjectiveState) -> Result<ObjectiveRecord> {
        self.change_objective_state(request, "pause")
    }

    pub fn resume_objective(&self, request: &ChangeObjectiveState) -> Result<ObjectiveRecord> {
        self.change_objective_state(request, "resume")
    }

    fn change_objective_state(
        &self,
        request: &ChangeObjectiveState,
        command: &str,
    ) -> Result<ObjectiveRecord> {
        validate_change_objective_state(request)?;
        let request_digest = digest_request(request)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        if let Some(existing) = find_state_command_tx(&tx, &request.idempotency_key)? {
            validate_state_command(&existing, &request.objective_id, command, &request_digest)?;
            let objective = get_objective_tx(&tx, &request.objective_id)?;
            tx.commit()?;
            return Ok(objective);
        }
        let objective = get_objective_tx(&tx, &request.objective_id)?;
        require_objective_revision(&objective, request.expected_revision)?;
        if request.reason_code.as_deref().is_some_and(|code| {
            code != "user_paused"
                && code != "verification_inconclusive"
                && code != "execution_recovery_required"
        }) || (command != "pause" && request.reason_code.is_some())
        {
            return Err(SystemServiceError::Invariant(
                "invalid objective pause reason".into(),
            ));
        }
        if request.reason_code.as_deref() == Some("verification_inconclusive") {
            let attempt_id = objective.active_attempt_id.as_deref().ok_or_else(|| {
                SystemServiceError::Conflict("verification pause requires an active attempt".into())
            })?;
            let attempt = get_objective_attempt_tx(&tx, attempt_id)?;
            require_terminal_attempt_turn_tx(&tx, &attempt)?;
        }
        if request.reason_code.as_deref() == Some("execution_recovery_required") {
            let attempt = get_objective_attempt_tx(
                &tx,
                objective.active_attempt_id.as_deref().ok_or_else(|| {
                    SystemServiceError::Conflict("recovery pause requires an active attempt".into())
                })?,
            )?;
            let turn = crate::sessions::get_turn_tx(&tx, &attempt.turn_id)?;
            if turn.state != "recovery_required" {
                return Err(SystemServiceError::Conflict(
                    "recovery pause requires a recovery-required turn".into(),
                ));
            }
        }
        if command == "resume" && matches!(objective.state.as_str(), "paused" | "blocked") {
            if let Some(attempt_id) = &objective.active_attempt_id {
                let attempt = get_objective_attempt_tx(&tx, attempt_id)?;
                let turn = crate::sessions::get_turn_tx(&tx, &attempt.turn_id)?;
                if turn.state == "recovery_required" {
                    crate::turns::abandon_provider_response_tx(
                        &tx,
                        &turn,
                        "user continued goal after incomplete Provider response",
                        now,
                    )?;
                }
            }
        }
        let (to_state, reason_code) = match (command, objective.state.as_str()) {
            ("pause", "active" | "blocked") => (
                "paused",
                request.reason_code.as_deref().unwrap_or("user_paused"),
            ),
            ("pause", "paused")
                if request.reason_code.as_deref() == Some("verification_inconclusive") =>
            {
                ("paused", "verification_inconclusive")
            }
            ("resume", "paused" | "blocked") => ("active", "user_resumed"),
            _ => {
                return Err(SystemServiceError::Conflict(format!(
                    "objective cannot {command} from state {}",
                    objective.state
                )))
            }
        };
        let updated = update_objective_tx(
            &tx,
            &objective,
            to_state,
            reason_code,
            request.reason.as_deref(),
            objective.active_attempt_id.as_deref(),
            false,
            now,
        )?;
        record_state_command_tx(
            &tx,
            &request.idempotency_key,
            &objective,
            &updated,
            command,
            &request_digest,
            now,
        )?;
        append_objective_state_event_tx(&tx, &objective, &updated, command, now)?;
        tx.commit()?;
        Ok(updated)
    }
}
