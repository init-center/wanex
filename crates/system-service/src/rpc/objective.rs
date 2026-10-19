use super::wire::project_wire;
use crate::generated::storage_rpc::ObjectiveStorageRpcCommand;
use serde_json::Value;
use wanex_system_service::{
    AdmitObjectiveAttempt, ChangeObjectiveState, CreateObjective, ListObjectiveAttemptReviews,
    ListObjectiveAttempts, ListObjectiveVerifications, ListObjectives,
    ReconcileObjectiveCancellation, RequestObjectiveCancel, ReviewObjectiveAttempt, SystemService,
    SystemServiceError,
};

pub(super) fn handle_objective_request(
    service: &SystemService,
    request: ObjectiveStorageRpcCommand,
) -> Result<Value, SystemServiceError> {
    match request {
        ObjectiveStorageRpcCommand::CreateObjectiveCommand(command) => {
            let request: CreateObjective = project_wire(command.request)?;
            serde_json::to_value(service.create_objective(&request)?).map_err(Into::into)
        }
        ObjectiveStorageRpcCommand::GetObjectiveCommand(command) => {
            serde_json::to_value(service.get_objective(&command.objective_id)?).map_err(Into::into)
        }
        ObjectiveStorageRpcCommand::ListObjectivesCommand(command) => {
            let request: ListObjectives = project_wire(command.request)?;
            serde_json::to_value(service.list_objectives(&request)?).map_err(Into::into)
        }
        ObjectiveStorageRpcCommand::PauseObjectiveCommand(command) => {
            let request: ChangeObjectiveState = project_wire(command.request)?;
            serde_json::to_value(service.pause_objective(&request)?).map_err(Into::into)
        }
        ObjectiveStorageRpcCommand::ResumeObjectiveCommand(command) => {
            let request: ChangeObjectiveState = project_wire(command.request)?;
            serde_json::to_value(service.resume_objective(&request)?).map_err(Into::into)
        }
        ObjectiveStorageRpcCommand::AdmitObjectiveAttemptCommand(command) => {
            let request: AdmitObjectiveAttempt = project_wire(command.request)?;
            serde_json::to_value(service.admit_objective_attempt(&request)?).map_err(Into::into)
        }
        ObjectiveStorageRpcCommand::ReviewObjectiveAttemptCommand(command) => {
            let request: ReviewObjectiveAttempt = project_wire(command.request)?;
            serde_json::to_value(service.review_objective_attempt(&request)?).map_err(Into::into)
        }
        ObjectiveStorageRpcCommand::RequestObjectiveCancelCommand(command) => {
            let request: RequestObjectiveCancel = project_wire(command.request)?;
            serde_json::to_value(service.request_objective_cancel(&request)?).map_err(Into::into)
        }
        ObjectiveStorageRpcCommand::ReconcileObjectiveCancellationCommand(command) => {
            let request: ReconcileObjectiveCancellation = project_wire(command.request)?;
            serde_json::to_value(service.reconcile_objective_cancellation(&request)?)
                .map_err(Into::into)
        }
        ObjectiveStorageRpcCommand::ListObjectiveAttemptsCommand(command) => {
            let request: ListObjectiveAttempts = project_wire(command.request)?;
            serde_json::to_value(service.list_objective_attempts(&request)?).map_err(Into::into)
        }
        ObjectiveStorageRpcCommand::ListObjectiveAttemptReviewsCommand(command) => {
            let request: ListObjectiveAttemptReviews = project_wire(command.request)?;
            serde_json::to_value(service.list_objective_attempt_reviews(&request)?)
                .map_err(Into::into)
        }
        ObjectiveStorageRpcCommand::ListObjectiveVerificationsCommand(command) => {
            let request: ListObjectiveVerifications = project_wire(command.request)?;
            serde_json::to_value(service.list_objective_verifications(&request)?)
                .map_err(Into::into)
        }
    }
}
