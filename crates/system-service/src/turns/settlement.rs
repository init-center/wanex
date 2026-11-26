use super::{
    cancellation::cancel_pending_turn_controls_tx,
    repository::get_attempt_tx,
    validation::{
        ensure_exact_turn_identity, is_terminal_turn_state, validate_settlement_request,
        validate_turn_attempt_lease_tx,
    },
    TurnAttemptLeaseIdentity,
};
use crate::{
    event_store::append_event_tx,
    messages::{find_message_by_idempotency_tx, insert_session_message_tx, NewSessionMessage},
    sessions::get_turn_tx,
    EventScope, Result, SettleSessionTurn, SettleSessionTurnReceipt, SystemService,
    SystemServiceError,
};
use rusqlite::params;
use uuid::Uuid;

fn settle_session_turn_tx(
    tx: &rusqlite::Transaction<'_>,
    request: &SettleSessionTurn,
    now: i64,
) -> Result<SettleSessionTurnReceipt> {
    validate_settlement_request(request)?;
    let turn = get_turn_tx(tx, &request.turn_id)?;
    ensure_exact_turn_identity(
        &turn,
        &request.session_id,
        &request.input_id,
        &request.job_id,
    )?;

    if is_terminal_turn_state(&turn.state) {
        if turn.state != request.outcome {
            return Err(SystemServiceError::Invariant(
                "conflicting repeated session turn settlement".to_string(),
            ));
        }
        let attempt = get_attempt_tx(tx, &request.attempt_id)?;
        let job = crate::scheduler::get_job_tx(tx, &request.job_id)?;
        let assistant_message =
            get_terminal_assistant_message_tx(tx, &request.session_id, &request.turn_id)?;
        if request.outcome == "succeeded" {
            let invocation_id = request.provider_invocation_id.as_deref().ok_or_else(|| {
                SystemServiceError::InvalidInput(
                    "repeated success requires provider invocation".to_string(),
                )
            })?;
            let invocation =
                crate::provider_invocations::get_provider_invocation_tx(tx, invocation_id)?;
            if invocation.turn_id != turn.id
                || invocation.session_id != turn.session_id
                || invocation.assistant_message_id.as_deref()
                    != assistant_message
                        .as_ref()
                        .map(|message| message.id.as_str())
                || assistant_message.as_ref().is_none_or(|message| {
                    Some(&message.content) != request.assistant_message.as_ref()
                        || message.provider_state.as_ref() != request.provider_state.as_ref()
                })
            {
                return Err(SystemServiceError::Invariant(
                    "conflicting repeated provider publication".to_string(),
                ));
            }
        }
        return Ok(SettleSessionTurnReceipt {
            turn,
            attempt,
            job,
            assistant_message,
        });
    }

    if request.outcome == "succeeded" {
        if turn.state != "running" {
            return Err(SystemServiceError::Invariant(
                "successful turn settlement cannot override a pending cancellation".to_string(),
            ));
        }
        let pending_control: bool = tx.query_row(
            "SELECT EXISTS(
               SELECT 1 FROM session_turn_control
               WHERE turn_id = ? AND attempt_id = ? AND status = 'pending'
             )",
            params![request.turn_id, request.attempt_id],
            |row| row.get(0),
        )?;
        if pending_control {
            return Err(SystemServiceError::Invariant(
                "successful turn settlement cannot skip a pending turn control".to_string(),
            ));
        }
    }

    let binding_digest = validate_turn_attempt_lease_tx(
        tx,
        &TurnAttemptLeaseIdentity {
            session_id: &request.session_id,
            turn_id: &request.turn_id,
            attempt_id: &request.attempt_id,
            input_id: &request.input_id,
            job_id: &request.job_id,
            worker_id: &request.worker_id,
            lease_token: &request.lease_token,
        },
        now,
    )?
    .ok_or_else(|| {
        SystemServiceError::Invariant(
            "session turn settlement does not own the active scheduler lease".to_string(),
        )
    })?;

    let error = settlement_error(request);
    if request.outcome != "succeeded" {
        let error = error.as_ref().ok_or_else(|| {
            SystemServiceError::Invariant(
                "non-successful settlement has no error evidence".to_string(),
            )
        })?;
        crate::provider_invocations::prepare_non_successful_turn_settlement_tx(
            tx, request, error, now,
        )?;
    }

    let assistant_message = request
        .assistant_message
        .as_ref()
        .map(|content| {
            if request.outcome != "succeeded" {
                crate::provider_invocations::reject_uncheckpointed_images_tx(tx, content)?;
            }
            insert_session_message_tx(
                tx,
                NewSessionMessage {
                    output_phase: Some(
                        if request.outcome == "succeeded"
                            && request
                                .result
                                .as_ref()
                                .and_then(|result| result.get("finishReason"))
                                .and_then(serde_json::Value::as_str)
                                == Some("stop")
                        {
                            "final_answer"
                        } else {
                            "partial_answer"
                        },
                    ),
                    session_id: &request.session_id,
                    turn_id: &request.turn_id,
                    attempt_id: Some(&request.attempt_id),
                    input_id: Some(&request.input_id),
                    role: "assistant",
                    status: if request.outcome == "succeeded" {
                        "completed"
                    } else {
                        "partial"
                    },
                    content,
                    provider_state: request.provider_state.as_ref(),
                    execution_binding_digest: &binding_digest,
                    idempotency_key: Some(&terminal_message_key(&request.turn_id)),
                },
                now,
            )
        })
        .transpose()?;

    if request.outcome == "succeeded" {
        let assistant_message_id = assistant_message
            .as_ref()
            .map(|message| message.id.as_str())
            .ok_or_else(|| {
                SystemServiceError::InvalidInput(
                    "successful turn settlement requires assistant_message".to_string(),
                )
            })?;
        crate::provider_invocations::finish_final_provider_invocation_tx(
            tx,
            request,
            assistant_message_id,
            &binding_digest,
            now,
        )?;
    } else if request.provider_invocation_id.is_some() {
        return Err(SystemServiceError::InvalidInput(
            "non-successful turn settlement cannot finish a provider invocation".to_string(),
        ));
    }

    let updated_attempt = tx.execute(
        "UPDATE session_attempt
         SET state = ?, error_json = ?, updated_at = ?, finished_at = ?
         WHERE id = ? AND session_id = ? AND turn_id = ? AND input_id = ?
           AND job_id = ? AND worker_id = ? AND lease_token = ? AND state = 'running'",
        params![
            request.outcome,
            error.as_ref().map(serde_json::to_string).transpose()?,
            now,
            now,
            request.attempt_id,
            request.session_id,
            request.turn_id,
            request.input_id,
            request.job_id,
            request.worker_id,
            request.lease_token
        ],
    )?;
    let updated_turn = tx.execute(
        "UPDATE session_turn
         SET state = ?, result_json = ?, error_json = ?, updated_at = ?, finished_at = ?
         WHERE id = ? AND state IN ('running', 'cancel_requested')",
        params![
            request.outcome,
            request
                .result
                .as_ref()
                .map(serde_json::to_string)
                .transpose()?,
            error.as_ref().map(serde_json::to_string).transpose()?,
            now,
            now,
            request.turn_id
        ],
    )?;
    if updated_attempt != 1 || updated_turn != 1 {
        return Err(SystemServiceError::Invariant(
            "session turn terminal state update lost its active attempt".to_string(),
        ));
    }
    tx.execute(
        "UPDATE session_input SET status = ?, updated_at = ? WHERE id = ?",
        params![
            input_state_for_outcome(&request.outcome),
            now,
            request.input_id
        ],
    )?;
    cancel_pending_turn_controls_tx(
        tx,
        &request.turn_id,
        Some(&request.attempt_id),
        input_state_for_outcome(&request.outcome),
        now,
    )?;
    tx.execute(
        "UPDATE session SET updated_at = ? WHERE id = ?",
        params![now, request.session_id],
    )?;

    let scheduler_state = match request.outcome.as_str() {
        "succeeded" => "succeeded",
        "cancelled" | "interrupted" => "cancelled",
        _ => "failed",
    };
    let job = crate::scheduler::settle_job_without_retry_tx(
        tx,
        crate::scheduler::SessionTurnJobSettlement {
            job_id: &request.job_id,
            worker_id: &request.worker_id,
            lease_token: &request.lease_token,
            state: scheduler_state,
            result: request.result.as_ref(),
            error: error.as_ref(),
        },
        now,
    )?;
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        &format!("session.turn.{}", request.outcome),
        &EventScope {
            session_id: Some(request.session_id.clone()),
            turn_id: Some(request.turn_id.clone()),
            attempt_id: Some(request.attempt_id.clone()),
            input_id: Some(request.input_id.clone()),
            message_id: assistant_message.as_ref().map(|message| message.id.clone()),
            ..EventScope::default()
        },
        &serde_json::json!({
            "turnId": request.turn_id,
            "attemptId": request.attempt_id,
            "jobId": request.job_id,
            "outcome": request.outcome,
            "reason": request.reason
        }),
        now,
    )?;
    if request.outcome == "recovery_required" {
        let turn = get_turn_tx(tx, &request.turn_id)?;
        super::recovery::settle_interrupted_team_provider_tx(tx, &turn, now)?;
    }
    Ok(SettleSessionTurnReceipt {
        turn: get_turn_tx(tx, &request.turn_id)?,
        attempt: get_attempt_tx(tx, &request.attempt_id)?,
        job,
        assistant_message,
    })
}

fn settlement_error(request: &SettleSessionTurn) -> Option<serde_json::Value> {
    if request.outcome == "succeeded" {
        return None;
    }
    request.error.clone().or_else(|| {
        Some(serde_json::json!({
            "type": request.outcome,
            "reason": request.reason
        }))
    })
}

fn input_state_for_outcome(outcome: &str) -> &'static str {
    match outcome {
        "succeeded" => "completed",
        "cancelled" | "interrupted" => "cancelled",
        _ => "failed",
    }
}

fn terminal_message_key(turn_id: &str) -> String {
    format!("session.turn.terminal:{turn_id}")
}

pub(crate) fn get_terminal_assistant_message_tx(
    tx: &rusqlite::Transaction<'_>,
    session_id: &str,
    turn_id: &str,
) -> Result<Option<crate::SessionMessageRecord>> {
    find_message_by_idempotency_tx(tx, session_id, &terminal_message_key(turn_id))
}

impl SystemService {
    pub fn settle_session_turn(
        &self,
        request: &SettleSessionTurn,
    ) -> Result<SettleSessionTurnReceipt> {
        validate_settlement_request(request)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let receipt = settle_session_turn_tx(&tx, request, now)?;
        tx.commit()?;
        Ok(receipt)
    }
}
