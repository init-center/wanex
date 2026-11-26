use super::json::json_from_column;
use crate::{
    SessionAttemptRecord, SessionInputRecord, SessionMessageRecord, SessionRecord, SessionScope,
    SessionTurnControlRecord, SessionTurnRecord,
};

pub(crate) fn row_to_session(row: &rusqlite::Row<'_>) -> rusqlite::Result<SessionRecord> {
    Ok(SessionRecord {
        id: row.get(0)?,
        title: row.get(1)?,
        kind: row.get(2)?,
        scope: match (row.get(3)?, row.get(4)?) {
            (Some(kind), Some(id)) => Some(SessionScope { kind, id }),
            (None, None) => None,
            _ => return Err(rusqlite::Error::InvalidQuery),
        },
        status: row.get(5)?,
        revision: row.get(6)?,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
        archived_at: row.get(9)?,
        forked_from_session_id: row.get(10)?,
    })
}

pub(crate) fn row_to_session_input(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<SessionInputRecord> {
    let content_json: String = row.get(5)?;
    let origin_json: Option<String> = row.get(6)?;
    let content = json_from_column(&content_json, 5)?;
    let origin = origin_json
        .map(|raw| json_from_column(&raw, 6))
        .transpose()?;
    Ok(SessionInputRecord {
        id: row.get(0)?,
        session_id: row.get(1)?,
        principal_id: row.get(2)?,
        idempotency_key: row.get(3)?,
        input_type: row.get(4)?,
        content,
        origin,
        intent: row.get(7)?,
        run_control_policy: row.get(8)?,
        expected_turn_id: row.get(9)?,
        status: row.get(10)?,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
    })
}

pub(crate) fn row_to_session_turn_control(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<SessionTurnControlRecord> {
    let content_json: Option<String> = row.get(9)?;
    let origin_json: Option<String> = row.get(11)?;
    let metadata_json: Option<String> = row.get(12)?;
    let content = content_json
        .map(|raw| json_from_column(&raw, 9))
        .transpose()?;
    let origin = origin_json
        .map(|raw| json_from_column(&raw, 11))
        .transpose()?;
    let metadata = metadata_json
        .map(|raw| json_from_column(&raw, 12))
        .transpose()?;
    Ok(SessionTurnControlRecord {
        id: row.get(0)?,
        session_id: row.get(1)?,
        turn_id: row.get(2)?,
        attempt_id: row.get(3)?,
        input_id: row.get(4)?,
        principal_id: row.get(5)?,
        idempotency_key: row.get(6)?,
        kind: row.get(7)?,
        status: row.get(8)?,
        content,
        reason: row.get(10)?,
        origin,
        metadata,
        created_at: row.get(13)?,
        updated_at: row.get(14)?,
        applied_at: row.get(15)?,
    })
}

pub(crate) fn row_to_session_message(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<SessionMessageRecord> {
    let content_json: String = row.get(8)?;
    let provider_state_json: Option<String> = row.get(9)?;
    let content = serde_json::from_str(&content_json).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(8, rusqlite::types::Type::Text, Box::new(error))
    })?;
    let provider_state = provider_state_json
        .map(|raw| {
            serde_json::from_str(&raw).map_err(|error| {
                rusqlite::Error::FromSqlConversionFailure(
                    9,
                    rusqlite::types::Type::Text,
                    Box::new(error),
                )
            })
        })
        .transpose()?;
    Ok(SessionMessageRecord {
        output_phase: row.get(13)?,
        id: row.get(0)?,
        session_id: row.get(1)?,
        sequence: row.get(2)?,
        turn_id: row.get(3)?,
        attempt_id: row.get(4)?,
        input_id: row.get(5)?,
        role: row.get(6)?,
        status: row.get(7)?,
        content,
        provider_state,
        execution_binding_digest: row.get(10)?,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
    })
}

pub(crate) fn row_to_session_turn(row: &rusqlite::Row<'_>) -> rusqlite::Result<SessionTurnRecord> {
    let execution_binding_json: String = row.get(5)?;
    let result_json: Option<String> = row.get(12)?;
    let error_json: Option<String> = row.get(13)?;
    Ok(SessionTurnRecord {
        id: row.get(0)?,
        session_id: row.get(1)?,
        primary_input_id: row.get(2)?,
        job_id: row.get(3)?,
        state: row.get(4)?,
        execution_binding: json_from_column(&execution_binding_json, 5)?,
        execution_binding_digest: row.get(6)?,
        max_steps: row.get(7)?,
        current_attempt_id: row.get(8)?,
        regenerates_turn_id: row.get(9)?,
        cancel_requested_at: row.get(10)?,
        cancel_reason: row.get(11)?,
        result: result_json
            .map(|raw| json_from_column(&raw, 12))
            .transpose()?,
        error: error_json
            .map(|raw| json_from_column(&raw, 13))
            .transpose()?,
        created_at: row.get(14)?,
        updated_at: row.get(15)?,
        finished_at: row.get(16)?,
    })
}

pub(crate) fn row_to_session_attempt(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<SessionAttemptRecord> {
    let error_json: Option<String> = row.get(9)?;
    Ok(SessionAttemptRecord {
        id: row.get(0)?,
        session_id: row.get(1)?,
        turn_id: row.get(2)?,
        input_id: row.get(3)?,
        job_id: row.get(4)?,
        attempt_number: row.get(5)?,
        worker_id: row.get(6)?,
        lease_token: row.get(7)?,
        state: row.get(8)?,
        error: error_json
            .map(|raw| json_from_column(&raw, 9))
            .transpose()?,
        started_at: row.get(10)?,
        updated_at: row.get(11)?,
        finished_at: row.get(12)?,
    })
}
