use super::wire::{
    encode_response, optional_positive_i64, take_field, take_optional_field, take_request, take_str,
};
use serde::Deserialize;
use serde_json::{Map, Value};
use wanex_system_service::{
    AdmitSessionInput, AppendSessionMessage, ListSessionAttempts, ListSessionTurns, SessionScope,
    SessionTurnPageCursor, SystemService, SystemServiceError,
};

#[derive(Deserialize)]
struct ReadSessionAccountingWire {
    session_id: String,
    version: u64,
    changes: bool,
    after_revision: Option<i64>,
    expected_revision: Option<i64>,
}

#[derive(Deserialize)]
struct CheckpointSessionAccountingWire {
    session_id: String,
    version: u64,
    expected_revision: i64,
    context_revision: i64,
    summary: Value,
    state: Value,
}

#[derive(Deserialize)]
struct ClaimSessionTitleWire {
    session_id: String,
    input_id: String,
    turn_id: String,
    operation_id: String,
    fallback_title: String,
}

#[derive(Deserialize)]
struct FinishSessionTitleWire {
    session_id: String,
    operation_id: String,
    title: Option<String>,
}

pub(super) fn handle_sessions_request(
    service: &SystemService,
    command: &str,
    mut body: Map<String, Value>,
) -> Result<String, SystemServiceError> {
    match command {
        "read-session-accounting" => {
            let request: ReadSessionAccountingWire = take_request(&mut body)?;
            encode_response(service.read_session_accounting(
                &request.session_id,
                request.version as i64,
                request.changes,
                request.after_revision,
                request.expected_revision,
            )?)
        }
        "checkpoint-session-accounting" => {
            let request: CheckpointSessionAccountingWire = take_request(&mut body)?;
            encode_response(service.checkpoint_session_accounting(
                &request.session_id,
                request.version as i64,
                request.expected_revision,
                request.context_revision,
                &request.summary,
                &request.state,
            )?)
        }
        "create-session" => {
            let id: Option<String> = take_optional_field(&mut body, "id")?;
            let title: Option<String> = take_optional_field(&mut body, "title")?;
            let kind: Option<String> = take_optional_field(&mut body, "kind")?;
            let scope: Option<SessionScope> = take_optional_field(&mut body, "scope")?;
            let title_source: Option<String> = take_optional_field(&mut body, "title_source")?;
            encode_response(service.create_session_with_title_source(
                id.as_deref(),
                title.as_deref(),
                kind.as_deref(),
                scope.as_ref(),
                title_source.as_deref(),
            )?)
        }
        "get-session" => encode_response(service.get_session(&take_str(&mut body, "id")?)?),
        "list-sessions" => encode_response(service.list_sessions(&take_request(&mut body)?)?),
        "search-sessions" => encode_response(service.search_sessions(&take_request(&mut body)?)?),
        "read-usage-summary" => {
            encode_response(service.read_usage_summary(&take_request(&mut body)?)?)
        }
        "claim-session-title" => {
            let request: ClaimSessionTitleWire = take_request(&mut body)?;
            encode_response(service.claim_session_title(
                &request.session_id,
                &request.input_id,
                &request.turn_id,
                &request.operation_id,
                &request.fallback_title,
            )?)
        }
        "finish-session-title" => {
            let request: FinishSessionTitleWire = take_request(&mut body)?;
            encode_response(service.finish_session_title(
                &request.session_id,
                &request.operation_id,
                request.title.as_deref(),
            )?)
        }
        "rename-session" => encode_response(service.rename_session(&take_request(&mut body)?)?),
        "archive-session" => encode_response(service.archive_session(&take_request(&mut body)?)?),
        "delete-archived-session" => {
            service.delete_archived_session(&take_request(&mut body)?)?;
            Ok("null".to_string())
        }
        "fork-session" => encode_response(service.fork_session(&take_request(&mut body)?)?),
        "restore-session" => encode_response(service.restore_session(&take_request(&mut body)?)?),
        "admit-session-input" => {
            let request = AdmitSessionInput {
                id: take_optional_field(&mut body, "id")?,
                session_id: take_str(&mut body, "session_id")?,
                principal_id: take_str(&mut body, "principal_id")?,
                idempotency_key: take_str(&mut body, "idempotency_key")?,
                input_type: Some(take_str(&mut body, "input_type")?),
                content: take_field(&mut body, "content")?,
                origin: take_optional_field(&mut body, "origin")?,
                intent: take_optional_field(&mut body, "intent")?,
            };
            encode_response(service.admit_session_input(&request)?)
        }
        "read-session-history" => {
            encode_response(service.read_session_history(&take_str(&mut body, "session_id")?)?)
        }
        "submit-session-turn" => {
            encode_response(service.submit_session_turn(&take_request(&mut body)?)?)
        }
        "start-session-turn-attempt" => {
            encode_response(service.start_session_turn_attempt(&take_request(&mut body)?)?)
        }
        "settle-session-turn" => {
            encode_response(service.settle_session_turn(&take_request(&mut body)?)?)
        }
        "begin-provider-invocation" => {
            encode_response(service.begin_provider_invocation(&take_request(&mut body)?)?)
        }
        "checkpoint-provider-invocation" => {
            encode_response(service.checkpoint_provider_invocation(&take_request(&mut body)?)?)
        }
        "mark-provider-invocation-output" => {
            encode_response(service.mark_provider_invocation_output(&take_request(&mut body)?)?)
        }
        "finish-provider-invocation" => {
            encode_response(service.finish_provider_invocation(&take_request(&mut body)?)?)
        }
        "list-provider-invocations" => {
            encode_response(service.list_provider_invocations(&take_request(&mut body)?)?)
        }
        "request-session-turn-cancel" => {
            encode_response(service.request_session_turn_cancel(&take_request(&mut body)?)?)
        }
        "interrupt-session-turn" => {
            encode_response(service.interrupt_session_turn(&take_request(&mut body)?)?)
        }
        "steer-session-turn" => {
            encode_response(service.steer_session_turn(&take_request(&mut body)?)?)
        }
        "read-session-turn-queue" => {
            encode_response(service.read_session_turn_queue(&take_request(&mut body)?)?)
        }
        "mutate-session-turn-queue" => {
            encode_response(service.mutate_session_turn_queue(&take_request(&mut body)?)?)
        }
        "list-session-turn-controls" => {
            encode_response(service.list_session_turn_controls(&take_request(&mut body)?)?)
        }
        "apply-session-turn-control" => {
            encode_response(service.apply_session_turn_control(&take_request(&mut body)?)?)
        }
        "list-session-inputs" => {
            let session_id = take_str(&mut body, "session_id")?;
            let status: Option<String> = take_optional_field(&mut body, "status")?;
            let limit: Option<u64> = take_optional_field(&mut body, "limit")?;
            let transcript_inputs_only =
                take_optional_field::<bool>(&mut body, "transcript_inputs_only")?.unwrap_or(false);
            let limit = optional_positive_i64(limit, "session input limit")?;
            encode_response(service.list_session_input_window(
                &session_id,
                status.as_deref(),
                limit,
                transcript_inputs_only,
            )?)
        }
        "list-session-messages" => {
            let session_id = take_str(&mut body, "session_id")?;
            let turn_ids: Option<Vec<String>> = take_optional_field(&mut body, "turn_ids")?;
            let before_sequence: Option<u64> = take_optional_field(&mut body, "before_sequence")?;
            let limit: Option<u64> = take_optional_field(&mut body, "limit")?;
            let include_superseded =
                take_optional_field::<bool>(&mut body, "include_superseded")?.unwrap_or(false);
            if turn_ids.is_some() && before_sequence.is_some() {
                return Err(SystemServiceError::InvalidInput(
                    "session message turn_ids and before_sequence are mutually exclusive"
                        .to_string(),
                ));
            }
            if let Some(turn_ids) = turn_ids {
                let limit = optional_positive_i64(limit, "session message limit")?;
                return encode_response(service.list_session_messages_by_turn_ids_window(
                    &session_id,
                    &turn_ids,
                    limit,
                )?);
            }
            let before_sequence =
                optional_positive_i64(before_sequence, "session message before_sequence")?;
            let limit = optional_positive_i64(limit, "session message limit")?;
            encode_response(service.list_session_message_history_window(
                &session_id,
                before_sequence,
                limit,
                include_superseded,
            )?)
        }
        "list-session-turns" => {
            let session_id = take_str(&mut body, "session_id")?;
            let state: Option<String> = take_optional_field(&mut body, "state")?;
            let before: Option<SessionTurnPageCursor> = take_optional_field(&mut body, "before")?;
            let limit: Option<u64> = take_optional_field(&mut body, "limit")?;
            let turn_ids: Option<Vec<String>> = take_optional_field(&mut body, "turn_ids")?;
            if turn_ids.is_some() && (state.is_some() || before.is_some() || limit.is_some()) {
                return Err(SystemServiceError::InvalidInput(
                    "session turn turn_ids and history filters are mutually exclusive".to_string(),
                ));
            }
            match turn_ids {
                Some(turn_ids) => {
                    encode_response(service.list_session_turns_by_ids(&session_id, &turn_ids)?)
                }
                None => {
                    let limit = limit.map(i64::try_from).transpose().map_err(|_| {
                        SystemServiceError::InvalidInput(
                            "session turn limit exceeds signed integer range".to_string(),
                        )
                    })?;
                    let request = ListSessionTurns {
                        session_id,
                        state,
                        before,
                        limit,
                    };
                    encode_response(service.list_session_turns(&request)?)
                }
            }
        }
        "get-session-turn" => {
            encode_response(service.get_session_turn(&take_str(&mut body, "turn_id")?)?)
        }
        "list-session-attempts" => {
            let request = ListSessionAttempts {
                turn_id: take_str(&mut body, "turn_id")?,
            };
            encode_response(service.list_session_attempts(&request)?)
        }
        "append-session-message" => {
            let request = AppendSessionMessage {
                session_id: take_str(&mut body, "session_id")?,
                turn_id: take_str(&mut body, "turn_id")?,
                attempt_id: take_str(&mut body, "attempt_id")?,
                input_id: take_str(&mut body, "input_id")?,
                job_id: take_str(&mut body, "job_id")?,
                worker_id: take_str(&mut body, "worker_id")?,
                lease_token: take_str(&mut body, "lease_token")?,
                idempotency_key: take_str(&mut body, "idempotency_key")?,
                role: take_str(&mut body, "role")?,
                content: take_field(&mut body, "content")?,
                provider_state: take_optional_field(&mut body, "provider_state")?,
            };
            encode_response(service.append_session_message(&request)?)
        }
        other => Err(SystemServiceError::Invariant(format!(
            "unhandled sessions RPC command: {other}"
        ))),
    }
}
