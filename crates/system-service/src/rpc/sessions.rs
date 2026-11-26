use super::wire::{optional_positive_i64, project_wire};
use crate::generated::storage_rpc::SessionsStorageRpcCommand;
use serde_json::Value;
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
) -> Result<Value, SystemServiceError> {
    match request {
        SessionsStorageRpcCommand::ReadSessionAccountingCommand(command) => {
            let request = command.request;
            service.read_session_accounting(
                &request.session_id,
                request.version.get() as i64,
                request.changes,
                request.after_revision,
                request.expected_revision,
            )
        }
        SessionsStorageRpcCommand::CheckpointSessionAccountingCommand(command) => {
            let request = command.request;
            let summary: Value = project_wire(request.summary)?;
            let state: Value = project_wire(request.state)?;
            serde_json::to_value(service.checkpoint_session_accounting(
                &request.session_id,
                request.version.get() as i64,
                request.expected_revision,
                request.context_revision,
                &summary,
                &state,
            )?)
            .map_err(Into::into)
        }
        SessionsStorageRpcCommand::CreateSessionCommand(command) => {
            let title_source = command.title_source.map(|value| value.to_string());
            let kind = command.kind.0.map(|value| value.to_string());
            let scope: Option<SessionScope> = project_wire(command.scope)?;
            serde_json::to_value(service.create_session_with_title_source(
                command.id.0.as_deref(),
                command.title.0.as_deref(),
                kind.as_deref(),
                scope.as_ref(),
                title_source.as_deref(),
            )?)
            .map_err(Into::into)
        }
        SessionsStorageRpcCommand::GetSessionCommand(command) => {
            serde_json::to_value(service.get_session(&command.id)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::ListSessionsCommand(command) => {
            let request: ListSessions = project_wire(command.request)?;
            serde_json::to_value(service.list_sessions(&request)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::SearchSessionsCommand(command) => {
            let request: SearchSessions = project_wire(command.request)?;
            serde_json::to_value(service.search_sessions(&request)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::ReadUsageSummaryCommand(command) => {
            let request: ReadUsageSummary = project_wire(command.request)?;
            serde_json::to_value(service.read_usage_summary(&request)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::ClaimSessionTitleCommand(command) => {
            let request = command.request;
            serde_json::to_value(service.claim_session_title(
                &request.session_id,
                &request.input_id,
                &request.turn_id,
                request.operation_id.as_str(),
                request.fallback_title.as_str(),
            )?)
            .map_err(Into::into)
        }
        SessionsStorageRpcCommand::FinishSessionTitleCommand(command) => {
            let request = command.request;
            serde_json::to_value(service.finish_session_title(
                &request.session_id,
                request.operation_id.as_str(),
                request.title.0.as_deref(),
            )?)
            .map_err(Into::into)
        }
        SessionsStorageRpcCommand::RenameSessionCommand(command) => {
            let request: RenameSession = project_wire(command.request)?;
            serde_json::to_value(service.rename_session(&request)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::ArchiveSessionCommand(command) => {
            let request: SessionStateTransition = project_wire(command.request)?;
            serde_json::to_value(service.archive_session(&request)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::DeleteArchivedSessionCommand(command) => {
            let request: SessionStateTransition = project_wire(command.request)?;
            service.delete_archived_session(&request)?;
            Ok(serde_json::Value::Null)
        }
        SessionsStorageRpcCommand::ForkSessionCommand(command) => {
            let request: ForkSession = project_wire(command.request)?;
            serde_json::to_value(service.fork_session(&request)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::RestoreSessionCommand(command) => {
            let request: SessionStateTransition = project_wire(command.request)?;
            serde_json::to_value(service.restore_session(&request)?).map_err(Into::into)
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
            serde_json::to_value(service.admit_session_input(&request)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::ReadSessionHistoryCommand(command) => {
            service.read_session_history(&command.session_id)
        }
        SessionsStorageRpcCommand::SubmitSessionTurnCommand(command) => {
            let request: SubmitSessionTurn = project_wire(command.request)?;
            serde_json::to_value(service.submit_session_turn(&request)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::StartSessionTurnAttemptCommand(command) => {
            let request: StartSessionTurnAttempt = project_wire(command.request)?;
            serde_json::to_value(service.start_session_turn_attempt(&request)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::SettleSessionTurnCommand(command) => {
            let request: SettleSessionTurn = project_wire(command.request)?;
            serde_json::to_value(service.settle_session_turn(&request)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::BeginProviderInvocationCommand(command) => {
            let request: BeginProviderInvocation = project_wire(command.request)?;
            serde_json::to_value(service.begin_provider_invocation(&request)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::CheckpointProviderInvocationCommand(command) => {
            let request: wanex_system_service::CheckpointProviderInvocation =
                project_wire(command.request)?;
            serde_json::to_value(service.checkpoint_provider_invocation(&request)?)
                .map_err(Into::into)
        }
        SessionsStorageRpcCommand::MarkProviderInvocationOutputCommand(command) => {
            let request: MarkProviderInvocationOutput = project_wire(command.request)?;
            serde_json::to_value(service.mark_provider_invocation_output(&request)?)
                .map_err(Into::into)
        }
        SessionsStorageRpcCommand::FinishProviderInvocationCommand(command) => {
            let request: FinishProviderInvocation = project_wire(command.request)?;
            serde_json::to_value(service.finish_provider_invocation(&request)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::ListProviderInvocationsCommand(command) => {
            let request: ListProviderInvocations = project_wire(command.request)?;
            serde_json::to_value(service.list_provider_invocations(&request)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::RequestSessionTurnCancelCommand(command) => {
            let request: RequestSessionTurnCancel = project_wire(command.request)?;
            serde_json::to_value(service.request_session_turn_cancel(&request)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::InterruptSessionTurnCommand(command) => {
            let request: InterruptSessionTurn = project_wire(command.request)?;
            serde_json::to_value(service.interrupt_session_turn(&request)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::SteerSessionTurnCommand(command) => {
            let request: SteerSessionTurn = project_wire(command.request)?;
            serde_json::to_value(service.steer_session_turn(&request)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::ReadSessionTurnQueueCommand(command) => {
            let request: wanex_system_service::ReadSessionTurnQueue =
                project_wire(command.request)?;
            serde_json::to_value(service.read_session_turn_queue(&request)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::MutateSessionTurnQueueCommand(command) => {
            let request: wanex_system_service::MutateSessionTurnQueue =
                project_wire(command.request)?;
            serde_json::to_value(service.mutate_session_turn_queue(&request)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::ListSessionTurnControlsCommand(command) => {
            let request: ListSessionTurnControls = project_wire(command.request)?;
            serde_json::to_value(service.list_session_turn_controls(&request)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::ApplySessionTurnControlCommand(command) => {
            let request: ApplySessionTurnControl = project_wire(command.request)?;
            serde_json::to_value(service.apply_session_turn_control(&request)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::ListSessionInputsCommand(command) => {
            let status = command.status.0.map(|value| value.to_string());
            let limit = optional_positive_i64(command.limit, "session input limit")?;
            serde_json::to_value(service.list_session_input_window(
                &command.session_id,
                status.as_deref(),
                limit,
                command.transcript_inputs_only,
            )?)
            .map_err(Into::into)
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
                return serde_json::to_value(service.list_session_messages_by_turn_ids_window(
                    &command.session_id,
                    &turn_ids,
                    limit,
                )?)
                .map_err(Into::into);
            }
            let before_sequence =
                optional_positive_i64(command.before_sequence, "session message before_sequence")?;
            let limit = optional_positive_i64(command.limit, "session message limit")?;
            serde_json::to_value(service.list_session_message_history_window(
                &command.session_id,
                before_sequence,
                limit,
                command.include_superseded,
            )?)
            .map_err(Into::into)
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
                    serde_json::to_value(
                        service.list_session_turns_by_ids(&command.session_id, &turn_ids)?,
                    )
                    .map_err(Into::into)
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
                    serde_json::to_value(service.list_session_turns(&request)?).map_err(Into::into)
                }
            }
        }
        SessionsStorageRpcCommand::GetSessionTurnCommand(command) => {
            serde_json::to_value(service.get_session_turn(&command.turn_id)?).map_err(Into::into)
        }
        SessionsStorageRpcCommand::ListSessionAttemptsCommand(command) => {
            let request = ListSessionAttempts {
                turn_id: command.turn_id,
            };
            serde_json::to_value(service.list_session_attempts(&request)?).map_err(Into::into)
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
            serde_json::to_value(service.append_session_message(&request)?).map_err(Into::into)
        }
    }
}
