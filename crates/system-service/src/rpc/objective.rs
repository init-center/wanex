use super::wire::{encode_response, project_wire};
use crate::generated::storage_rpc::ObjectiveStorageRpcCommand;
use wanex_system_service::{
    AdmitObjectiveAttempt, ChangeObjectiveState, CreateObjective, ListObjectiveAttemptReviews,
    ListObjectiveAttempts, ListObjectiveVerifications, ListObjectives,
    ReconcileObjectiveCancellation, RequestObjectiveCancel, ReviewObjectiveAttempt, SystemService,
    SystemServiceError,
};

pub(super) fn handle_objective_request(
    service: &SystemService,
    request: ObjectiveStorageRpcCommand,
) -> Result<String, SystemServiceError> {
    match request {
        ObjectiveStorageRpcCommand::CreateObjectiveCommand(command) => {
            let request: CreateObjective = project_wire(command.request)?;
            encode_response(service.create_objective(&request)?)
        }
        ObjectiveStorageRpcCommand::GetObjectiveCommand(command) => {
            encode_response(service.get_objective(&command.objective_id)?)
        }
        ObjectiveStorageRpcCommand::ListObjectivesCommand(command) => {
            let request: ListObjectives = project_wire(command.request)?;
            encode_response(service.list_objectives(&request)?)
        }
        ObjectiveStorageRpcCommand::PauseObjectiveCommand(command) => {
            let request: ChangeObjectiveState = project_wire(command.request)?;
            encode_response(service.pause_objective(&request)?)
        }
        ObjectiveStorageRpcCommand::ResumeObjectiveCommand(command) => {
            let request: ChangeObjectiveState = project_wire(command.request)?;
            encode_response(service.resume_objective(&request)?)
        }
        ObjectiveStorageRpcCommand::AdmitObjectiveAttemptCommand(command) => {
            let request: AdmitObjectiveAttempt = project_wire(command.request)?;
            encode_response(service.admit_objective_attempt(&request)?)
        }
        ObjectiveStorageRpcCommand::ReviewObjectiveAttemptCommand(command) => {
            let request: ReviewObjectiveAttempt = project_wire(command.request)?;
            encode_response(service.review_objective_attempt(&request)?)
        }
        ObjectiveStorageRpcCommand::RequestObjectiveCancelCommand(command) => {
            let request: RequestObjectiveCancel = project_wire(command.request)?;
            encode_response(service.request_objective_cancel(&request)?)
        }
        ObjectiveStorageRpcCommand::ReconcileObjectiveCancellationCommand(command) => {
            let request: ReconcileObjectiveCancellation = project_wire(command.request)?;
            encode_response(service.reconcile_objective_cancellation(&request)?)
        }
        ObjectiveStorageRpcCommand::ListObjectiveAttemptsCommand(command) => {
            let request: ListObjectiveAttempts = project_wire(command.request)?;
            encode_response(service.list_objective_attempts(&request)?)
        }
        ObjectiveStorageRpcCommand::ListObjectiveAttemptReviewsCommand(command) => {
            let request: ListObjectiveAttemptReviews = project_wire(command.request)?;
            encode_response(service.list_objective_attempt_reviews(&request)?)
        }
        ObjectiveStorageRpcCommand::ListObjectiveVerificationsCommand(command) => {
            let request: ListObjectiveVerifications = project_wire(command.request)?;
            encode_response(service.list_objective_verifications(&request)?)
        }
    }
}
