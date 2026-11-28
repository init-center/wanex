use super::wire::{encode_response, optional_positive_i64, project_wire};
use crate::generated::storage_rpc::SessionsStorageRpcCommand;
use wanex_system_service::{
    AdmitSessionInput, AppendSessionMessage, ApplySessionTurnControl, BeginProviderInvocation,
    FinishProviderInvocation, ForkSession, InterruptSessionTurn, ListProviderInvocations,
    ListSessionAttempts, ListSessionTurnControls, ListSessionTurns, ListSessions,
    MarkProviderInvocationOutput, ReadUsageSummary, RenameSession, RequestSessionTurnCancel,
    SearchSessions, SessionScope, SessionStateTransition, SessionTurnPageCursor, SettleSessionTurn,
    StartSessionTurnAttempt, SteerSessionTurn, SubmitSessionTurn, SystemService,
    SystemServiceError,
};

pub(super) fn handle_sessions_request(
    service: &SystemService,
    request: SessionsStorageRpcCommand,
) -> Result<String, SystemServiceError> {
    match request {
        SessionsStorageRpcCommand::ReadSessionAccountingCommand(command) => {
            let request = command.request;
            encode_response(service.read_session_accounting(
                &request.session_id,
                request.version.get() as i64,
                request.changes,
                request.after_revision,
                request.expected_revision,
            )?)
        }
        SessionsStorageRpcCommand::CheckpointSessionAccountingCommand(command) => {
            let request = command.request;
            encode_response(service.checkpoint_session_accounting(
                &request.session_id,
                request.version.get() as i64,
                request.expected_revision,
                request.context_revision,
                &request.summary,
                &request.state,
            )?)
        }
        SessionsStorageRpcCommand::CreateSessionCommand(command) => {
            let title_source = command.title_source.map(|value| value.to_string());
            let kind = command.kind.0.map(|value| value.to_string());
            let scope: Option<SessionScope> = project_wire(command.scope)?;
            encode_response(service.create_session_with_title_source(
                command.id.0.as_deref(),
                command.title.0.as_deref(),
                kind.as_deref(),
                scope.as_ref(),
                title_source.as_deref(),
            )?)
        }
        SessionsStorageRpcCommand::GetSessionCommand(command) => {
            encode_response(service.get_session(&command.id)?)
        }
        SessionsStorageRpcCommand::ListSessionsCommand(command) => {
            let request: ListSessions = project_wire(command.request)?;
            encode_response(service.list_sessions(&request)?)
        }
        SessionsStorageRpcCommand::SearchSessionsCommand(command) => {
            let request: SearchSessions = project_wire(command.request)?;
            encode_response(service.search_sessions(&request)?)
        }
        SessionsStorageRpcCommand::ReadUsageSummaryCommand(command) => {
            let request: ReadUsageSummary = project_wire(command.request)?;
            encode_response(service.read_usage_summary(&request)?)
        }
        SessionsStorageRpcCommand::ClaimSessionTitleCommand(command) => {
            let request = command.request;
            encode_response(service.claim_session_title(
                &request.session_id,
                &request.input_id,
                &request.turn_id,
                request.operation_id.as_str(),
                request.fallback_title.as_str(),
            )?)
        }
        SessionsStorageRpcCommand::FinishSessionTitleCommand(command) => {
            let request = command.request;
            encode_response(service.finish_session_title(
                &request.session_id,
                request.operation_id.as_str(),
                request.title.0.as_deref(),
            )?)
        }
        SessionsStorageRpcCommand::RenameSessionCommand(command) => {
            let request: RenameSession = project_wire(command.request)?;
            encode_response(service.rename_session(&request)?)
        }
        SessionsStorageRpcCommand::ArchiveSessionCommand(command) => {
            let request: SessionStateTransition = project_wire(command.request)?;
            encode_response(service.archive_session(&request)?)
        }
        SessionsStorageRpcCommand::DeleteArchivedSessionCommand(command) => {
            let request: SessionStateTransition = project_wire(command.request)?;
            service.delete_archived_session(&request)?;
            Ok("null".to_string())
        }
        SessionsStorageRpcCommand::ForkSessionCommand(command) => {
            let request: ForkSession = project_wire(command.request)?;
            encode_response(service.fork_session(&request)?)
        }
        SessionsStorageRpcCommand::RestoreSessionCommand(command) => {
            let request: SessionStateTransition = project_wire(command.request)?;
            encode_response(service.restore_session(&request)?)
        }
        SessionsStorageRpcCommand::AdmitSessionInputCommand(command) => {
            let request = AdmitSessionInput {
                id: command.id.0,
                session_id: command.session_id,
                principal_id: command.principal_id,
                idempotency_key: command.idempotency_key,
                input_type: Some(command.input_type.to_string()),
                content: project_wire(command.content)?,
                origin: project_wire(command.origin)?,
                intent: command.intent.0.map(|value| value.to_string()),
            };
            encode_response(service.admit_session_input(&request)?)
        }
        SessionsStorageRpcCommand::ReadSessionHistoryCommand(command) => {
            encode_response(service.read_session_history(&command.session_id)?)
        }
        SessionsStorageRpcCommand::SubmitSessionTurnCommand(command) => {
            let request: SubmitSessionTurn = project_wire(command.request)?;
            encode_response(service.submit_session_turn(&request)?)
        }
        SessionsStorageRpcCommand::StartSessionTurnAttemptCommand(command) => {
            let request: StartSessionTurnAttempt = project_wire(command.request)?;
            encode_response(service.start_session_turn_attempt(&request)?)
        }
        SessionsStorageRpcCommand::SettleSessionTurnCommand(command) => {
            let request: SettleSessionTurn = project_wire(command.request)?;
            encode_response(service.settle_session_turn(&request)?)
        }
        SessionsStorageRpcCommand::BeginProviderInvocationCommand(command) => {
            let request: BeginProviderInvocation = project_wire(command.request)?;
            encode_response(service.begin_provider_invocation(&request)?)
        }
        SessionsStorageRpcCommand::CheckpointProviderInvocationCommand(command) => {
            let request: wanex_system_service::CheckpointProviderInvocation =
                project_wire(command.request)?;
            encode_response(service.checkpoint_provider_invocation(&request)?)
        }
        SessionsStorageRpcCommand::MarkProviderInvocationOutputCommand(command) => {
            let request: MarkProviderInvocationOutput = project_wire(command.request)?;
            encode_response(service.mark_provider_invocation_output(&request)?)
        }
        SessionsStorageRpcCommand::FinishProviderInvocationCommand(command) => {
            let request: FinishProviderInvocation = project_wire(command.request)?;
            encode_response(service.finish_provider_invocation(&request)?)
        }
        SessionsStorageRpcCommand::ListProviderInvocationsCommand(command) => {
            let request: ListProviderInvocations = project_wire(command.request)?;
            encode_response(service.list_provider_invocations(&request)?)
        }
        SessionsStorageRpcCommand::RequestSessionTurnCancelCommand(command) => {
            let request: RequestSessionTurnCancel = project_wire(command.request)?;
            encode_response(service.request_session_turn_cancel(&request)?)
        }
        SessionsStorageRpcCommand::InterruptSessionTurnCommand(command) => {
            let request: InterruptSessionTurn = project_wire(command.request)?;
            encode_response(service.interrupt_session_turn(&request)?)
        }
        SessionsStorageRpcCommand::SteerSessionTurnCommand(command) => {
            let request: SteerSessionTurn = project_wire(command.request)?;
            encode_response(service.steer_session_turn(&request)?)
        }
        SessionsStorageRpcCommand::ReadSessionTurnQueueCommand(command) => {
            let request: wanex_system_service::ReadSessionTurnQueue =
                project_wire(command.request)?;
            encode_response(service.read_session_turn_queue(&request)?)
        }
        SessionsStorageRpcCommand::MutateSessionTurnQueueCommand(command) => {
            let request: wanex_system_service::MutateSessionTurnQueue =
                project_wire(command.request)?;
            encode_response(service.mutate_session_turn_queue(&request)?)
        }
        SessionsStorageRpcCommand::ListSessionTurnControlsCommand(command) => {
            let request: ListSessionTurnControls = project_wire(command.request)?;
            encode_response(service.list_session_turn_controls(&request)?)
        }
        SessionsStorageRpcCommand::ApplySessionTurnControlCommand(command) => {
            let request: ApplySessionTurnControl = project_wire(command.request)?;
            encode_response(service.apply_session_turn_control(&request)?)
        }
        SessionsStorageRpcCommand::ListSessionInputsCommand(command) => {
            let status = command.status.0.map(|value| value.to_string());
            let limit = optional_positive_i64(command.limit, "session input limit")?;
            encode_response(service.list_session_input_window(
                &command.session_id,
                status.as_deref(),
                limit,
                command.transcript_inputs_only,
            )?)
        }
        SessionsStorageRpcCommand::ListSessionMessagesCommand(command) => {
            if command.turn_ids.is_some() && command.before_sequence.is_some() {
                return Err(SystemServiceError::InvalidInput(
                    "session message turn_ids and before_sequence are mutually exclusive"
                        .to_string(),
                ));
            }
            if let Some(turn_ids) = command.turn_ids {
                let turn_ids = turn_ids.into_iter().map(Into::into).collect::<Vec<_>>();
                let limit = optional_positive_i64(command.limit, "session message limit")?;
                return encode_response(service.list_session_messages_by_turn_ids_window(
                    &command.session_id,
                    &turn_ids,
                    limit,
                )?);
            }
            let before_sequence =
                optional_positive_i64(command.before_sequence, "session message before_sequence")?;
            let limit = optional_positive_i64(command.limit, "session message limit")?;
            encode_response(service.list_session_message_history_window(
                &command.session_id,
                before_sequence,
                limit,
                command.include_superseded,
            )?)
        }
        SessionsStorageRpcCommand::ListSessionTurnsCommand(command) => {
            if command.turn_ids.is_some()
                && (command.state.0.is_some()
                    || command.before.0.is_some()
                    || command.limit.is_some())
            {
                return Err(SystemServiceError::InvalidInput(
                    "session turn turn_ids and history filters are mutually exclusive".to_string(),
                ));
            }
            match command.turn_ids {
                Some(turn_ids) => {
                    let turn_ids = turn_ids.into_iter().map(Into::into).collect::<Vec<_>>();
                    encode_response(
                        service.list_session_turns_by_ids(&command.session_id, &turn_ids)?,
                    )
                }
                None => {
                    let before: Option<SessionTurnPageCursor> = project_wire(command.before)?;
                    let limit = command
                        .limit
                        .map(|value| i64::try_from(value.get()))
                        .transpose()
                        .map_err(|_| {
                            SystemServiceError::InvalidInput(
                                "session turn limit exceeds signed integer range".to_string(),
                            )
                        })?;
                    let request = ListSessionTurns {
                        session_id: command.session_id,
                        state: command.state.0.map(|state| state.to_string()),
                        before,
                        limit,
                    };
                    encode_response(service.list_session_turns(&request)?)
                }
            }
        }
        SessionsStorageRpcCommand::GetSessionTurnCommand(command) => {
            encode_response(service.get_session_turn(&command.turn_id)?)
        }
        SessionsStorageRpcCommand::ListSessionAttemptsCommand(command) => {
            let request = ListSessionAttempts {
                turn_id: command.turn_id,
            };
            encode_response(service.list_session_attempts(&request)?)
        }
        SessionsStorageRpcCommand::AppendSessionMessageCommand(command) => {
            let request = AppendSessionMessage {
                session_id: command.session_id,
                turn_id: command.turn_id,
                attempt_id: command.attempt_id,
                input_id: command.input_id,
                job_id: command.job_id,
                worker_id: command.worker_id,
                lease_token: command.lease_token,
                idempotency_key: command.idempotency_key,
                role: command.role.to_string(),
                content: project_wire(command.content)?,
                provider_state: project_wire(command.provider_state)?,
            };
            encode_response(service.append_session_message(&request)?)
        }
    }
}
