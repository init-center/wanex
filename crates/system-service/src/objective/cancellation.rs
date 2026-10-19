use super::{
    repository::{
        append_objective_state_event_tx, find_state_command_tx, get_objective_attempt_tx,
        get_objective_tx, record_state_command_tx, update_objective_tx,
    },
    validation::{
        digest_request, is_terminal_objective_state, require_objective_revision,
        require_terminal_attempt_turn_tx, validate_reconcile_objective_cancellation,
        validate_request_objective_cancel, validate_state_command,
    },
};
use crate::{
    turns::request_session_turn_cancel_tx, ObjectiveRecord, ReconcileObjectiveCancellation,
    RequestObjectiveCancel, RequestObjectiveCancelReceipt, RequestSessionTurnCancel, Result,
    SystemService, SystemServiceError,
};

impl SystemService {
    pub fn request_objective_cancel(
        &self,
        request: &RequestObjectiveCancel,
    ) -> Result<RequestObjectiveCancelReceipt> {
        validate_request_objective_cancel(request)?;
        let request_digest = digest_request(request)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        if let Some(existing) = find_state_command_tx(&tx, &request.idempotency_key)? {
            validate_state_command(&existing, &request.objective_id, "cancel", &request_digest)?;
            let objective = get_objective_tx(&tx, &request.objective_id)?;
            tx.commit()?;
            return Ok(RequestObjectiveCancelReceipt {
                objective,
                turn_cancellation: None,
            });
        }
        let objective = get_objective_tx(&tx, &request.objective_id)?;
        require_objective_revision(&objective, request.expected_revision)?;
        if is_terminal_objective_state(&objective.state) {
            return Err(SystemServiceError::Conflict(format!(
                "objective is already terminal: {}",
                objective.state
            )));
        }
        if objective.state == "cancel_requested" {
            return Err(SystemServiceError::Conflict(
                "objective cancellation is already requested".to_string(),
            ));
        }
        let (to_state, active_attempt_id, close, turn_cancellation) =
            match objective.active_attempt_id.as_deref() {
                None => ("cancelled", None, true, None),
                Some(attempt_id) => {
                    let attempt = get_objective_attempt_tx(&tx, attempt_id)?;
                    let receipt = request_session_turn_cancel_tx(
                        &tx,
                        &RequestSessionTurnCancel {
                            session_id: objective.session_id.clone(),
                            turn_id: attempt.turn_id.clone(),
                            input_id: attempt.input_id.clone(),
                            job_id: attempt.job_id.clone(),
                            reason: request.reason.clone(),
                        },
                        now,
                    )?;
                    if matches!(receipt.status.as_str(), "cancelled" | "already_terminal") {
                        ("cancelled", None, true, Some(receipt))
                    } else if receipt.status == "cancel_requested" {
                        ("cancel_requested", Some(attempt_id), false, Some(receipt))
                    } else {
                        return Err(SystemServiceError::Invariant(
                            "objective active attempt cancellation target is missing".to_string(),
                        ));
                    }
                }
            };
        let updated = update_objective_tx(
            &tx,
            &objective,
            to_state,
            if to_state == "cancelled" {
                "cancelled"
            } else {
                "cancel_requested"
            },
            Some(&request.reason),
            active_attempt_id,
            close,
            now,
        )?;
        record_state_command_tx(
            &tx,
            &request.idempotency_key,
            &objective,
            &updated,
            "cancel",
            &request_digest,
            now,
        )?;
        append_objective_state_event_tx(&tx, &objective, &updated, "cancel", now)?;
        tx.commit()?;
        Ok(RequestObjectiveCancelReceipt {
            objective: updated,
            turn_cancellation,
        })
    }

    pub fn reconcile_objective_cancellation(
        &self,
        request: &ReconcileObjectiveCancellation,
    ) -> Result<ObjectiveRecord> {
        validate_reconcile_objective_cancellation(request)?;
        let request_digest = digest_request(request)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        if let Some(existing) = find_state_command_tx(&tx, &request.idempotency_key)? {
            validate_state_command(
                &existing,
                &request.objective_id,
                "cancel_reconcile",
                &request_digest,
            )?;
            let objective = get_objective_tx(&tx, &request.objective_id)?;
            tx.commit()?;
            return Ok(objective);
        }
        let objective = get_objective_tx(&tx, &request.objective_id)?;
        require_objective_revision(&objective, request.expected_revision)?;
        if objective.state != "cancel_requested"
            || objective.active_attempt_id.as_deref() != Some(request.attempt_id.as_str())
        {
            return Err(SystemServiceError::Conflict(
                "objective cancellation reconciliation target changed".to_string(),
            ));
        }
        let attempt = get_objective_attempt_tx(&tx, &request.attempt_id)?;
        require_terminal_attempt_turn_tx(&tx, &attempt)?;
        let updated = update_objective_tx(
            &tx,
            &objective,
            "cancelled",
            "cancelled",
            objective.reason.detail.as_deref(),
            None,
            true,
            now,
        )?;
        record_state_command_tx(
            &tx,
            &request.idempotency_key,
            &objective,
            &updated,
            "cancel_reconcile",
            &request_digest,
            now,
        )?;
        append_objective_state_event_tx(&tx, &objective, &updated, "cancel_reconcile", now)?;
        tx.commit()?;
        Ok(updated)
    }
}
