use super::{
    repository::{find_attempt_by_lease_tx, get_attempt_tx},
    validation::{
        ensure_exact_turn_identity, validate_job_payload, validate_session_turn_job_lease,
        validate_start_request,
    },
};
use crate::{
    event_store::append_event_tx,
    messages::{find_message_by_idempotency_tx, insert_session_message_tx, NewSessionMessage},
    sessions::{get_input_tx, get_turn_tx},
    EventScope, Result, StartSessionTurnAttempt, StartSessionTurnAttemptReceipt, SystemService,
    SystemServiceError,
};
use rusqlite::params;
use uuid::Uuid;

fn start_session_turn_attempt_tx(
    tx: &rusqlite::Transaction<'_>,
    request: &StartSessionTurnAttempt,
    now: i64,
) -> Result<StartSessionTurnAttemptReceipt> {
    validate_start_request(request)?;
    let turn = get_turn_tx(tx, &request.turn_id)?;
    ensure_exact_turn_identity(
        &turn,
        &request.session_id,
        &request.input_id,
        &request.job_id,
    )?;

    if let Some(existing) = find_attempt_by_lease_tx(
        tx,
        &request.turn_id,
        &request.job_id,
        &request.worker_id,
        &request.lease_token,
    )? {
        let message = promoted_input_message_tx(tx, &request.session_id, &request.input_id)?;
        return Ok(StartSessionTurnAttemptReceipt {
            turn,
            attempt: existing,
            input_message: message,
        });
    }

    let resuming_cancel = turn.state == "cancel_requested" && turn.current_attempt_id.is_none();
    if turn.state != "queued" && !resuming_cancel {
        return Err(SystemServiceError::Invariant(format!(
            "session turn cannot start a physical attempt: {}",
            turn.state
        )));
    }
    let job = crate::scheduler::get_job_tx(tx, &request.job_id)?;
    validate_session_turn_job_lease(&job, request, now)?;
    validate_job_payload(&job.payload, request)?;

    let input = get_input_tx(tx, &request.input_id)?;
    if input.session_id != request.session_id
        || !matches!(input.status.as_str(), "admitted" | "promoted")
    {
        return Err(SystemServiceError::Invariant(
            "session turn input is not available for attempt start".to_string(),
        ));
    }
    let is_recovery = input.status == "promoted";
    let another_active: bool = tx.query_row(
        "SELECT EXISTS(
           SELECT 1 FROM session_turn
           WHERE session_id = ? AND id != ?
             AND state IN ('running', 'cancel_requested')
         )",
        params![request.session_id, request.turn_id],
        |row| row.get(0),
    )?;
    if another_active {
        return Err(SystemServiceError::Invariant(
            "another turn is active in the session".to_string(),
        ));
    }

    let attempt_number: i64 = tx.query_row(
        "SELECT COALESCE(MAX(attempt_number), 0) + 1
         FROM session_attempt WHERE turn_id = ?",
        params![request.turn_id],
        |row| row.get(0),
    )?;
    let attempt_id = format!("attempt_{}", Uuid::now_v7());
    tx.execute(
        "INSERT INTO session_attempt (
            id, session_id, turn_id, input_id, job_id, attempt_number,
            worker_id, lease_token, state, error_json, started_at, updated_at,
            finished_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'running', NULL, ?, ?, NULL)",
        params![
            attempt_id,
            request.session_id,
            request.turn_id,
            request.input_id,
            request.job_id,
            attempt_number,
            request.worker_id,
            request.lease_token,
            now,
            now
        ],
    )?;
    let updated_turn = if resuming_cancel {
        tx.execute(
            "UPDATE session_turn
             SET current_attempt_id = ?, updated_at = ?
             WHERE id = ? AND state = 'cancel_requested' AND current_attempt_id IS NULL",
            params![attempt_id, now, request.turn_id],
        )?
    } else {
        tx.execute(
            "UPDATE session_turn
             SET state = 'running', current_attempt_id = ?, updated_at = ?
             WHERE id = ? AND state = 'queued' AND current_attempt_id IS NULL",
            params![attempt_id, now, request.turn_id],
        )?
    };
    let updated_input = if is_recovery {
        1
    } else {
        tx.execute(
            "UPDATE session_input SET status = 'promoted', updated_at = ?
             WHERE id = ? AND status = 'admitted'",
            params![now, request.input_id],
        )?
    };
    if updated_turn != 1 || updated_input != 1 {
        return Err(SystemServiceError::Invariant(
            "session turn promotion lost its queued input".to_string(),
        ));
    }
    if is_recovery {
        tx.execute(
            "UPDATE session_turn_control
             SET attempt_id = ?, updated_at = ?
             WHERE turn_id = ? AND kind = 'steer' AND status = 'pending'",
            params![attempt_id, now, request.turn_id],
        )?;
    }
    let input_message = if is_recovery {
        promoted_input_message_tx(tx, &request.session_id, &request.input_id)?
    } else {
        insert_session_message_tx(
            tx,
            NewSessionMessage {
                output_phase: None,
                session_id: &request.session_id,
                turn_id: &request.turn_id,
                attempt_id: Some(&attempt_id),
                input_id: Some(&request.input_id),
                role: &input.input_type,
                status: "completed",
                content: &input.content,
                provider_state: None,
                execution_binding_digest: &turn.execution_binding_digest,
                idempotency_key: Some(&format!("session.input.promoted:{}", request.input_id)),
            },
            now,
        )?
    };
    append_event_tx(
        tx,
        &format!("evt_{}", Uuid::now_v7()),
        "session.turn.attempt_started",
        &EventScope {
            session_id: Some(request.session_id.clone()),
            turn_id: Some(request.turn_id.clone()),
            attempt_id: Some(attempt_id.clone()),
            input_id: Some(request.input_id.clone()),
            message_id: Some(input_message.id.clone()),
            ..EventScope::default()
        },
        &serde_json::json!({
            "turnId": request.turn_id,
            "attemptId": attempt_id,
            "attemptNumber": attempt_number,
            "jobId": request.job_id,
            "workerId": request.worker_id,
            "recovered": is_recovery,
            "state": if resuming_cancel { "cancel_requested" } else { "running" }
        }),
        now,
    )?;
    Ok(StartSessionTurnAttemptReceipt {
        turn: get_turn_tx(tx, &request.turn_id)?,
        attempt: get_attempt_tx(tx, &attempt_id)?,
        input_message,
    })
}

fn promoted_input_message_tx(
    tx: &rusqlite::Transaction<'_>,
    session_id: &str,
    input_id: &str,
) -> Result<crate::SessionMessageRecord> {
    find_message_by_idempotency_tx(
        tx,
        session_id,
        &format!("session.input.promoted:{input_id}"),
    )?
    .ok_or_else(|| {
        SystemServiceError::Invariant(
            "started session attempt is missing its promoted input message".to_string(),
        )
    })
}

impl SystemService {
    pub fn start_session_turn_attempt(
        &self,
        request: &StartSessionTurnAttempt,
    ) -> Result<StartSessionTurnAttemptReceipt> {
        validate_start_request(request)?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let receipt = start_session_turn_attempt_tx(&tx, request, now)?;
        tx.commit()?;
        Ok(receipt)
    }
}
