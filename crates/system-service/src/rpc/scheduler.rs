use super::wire::{encode_response, project_wire};
use crate::generated::storage_rpc::SchedulerStorageRpcCommand;
use wanex_system_service::{
    CancelJob, ClaimJob, CommitBudget, CompleteJob, EnqueueJob, FailJob, GetJob, HeartbeatJob,
    ListJobs, RecordBudgetUsage, ReserveBudget, SystemService, SystemServiceError,
};

pub(super) fn handle_scheduler_request(
    service: &SystemService,
    request: SchedulerStorageRpcCommand,
) -> Result<String, SystemServiceError> {
    match request {
        SchedulerStorageRpcCommand::ReserveBudgetCommand(command) => {
            let request: ReserveBudget = project_wire(command.request)?;
            encode_response(service.reserve_budget(&request)?)
        }
        SchedulerStorageRpcCommand::CommitBudgetCommand(command) => {
            let request: CommitBudget = project_wire(command.request)?;
            encode_response(service.commit_budget(&request)?)
        }
        SchedulerStorageRpcCommand::RecordBudgetUsageCommand(command) => {
            let request: RecordBudgetUsage = project_wire(command.request)?;
            encode_response(service.record_budget_usage(&request)?)
        }
        SchedulerStorageRpcCommand::ReleaseBudgetCommand(command) => {
            encode_response(service.release_budget(&command.grant_id)?)
        }
        SchedulerStorageRpcCommand::GetBudgetScopeCommand(command) => {
            encode_response(service.get_budget_scope(&command.scope_id)?)
        }
        SchedulerStorageRpcCommand::ListBudgetGrantsCommand(command) => {
            encode_response(service.list_budget_grants(&command.scope_id)?)
        }
        SchedulerStorageRpcCommand::EnqueueJobCommand(command) => {
            let request: EnqueueJob = project_wire(command.request)?;
            encode_response(service.enqueue_job(&request)?)
        }
        SchedulerStorageRpcCommand::ClaimJobCommand(command) => {
            let request: ClaimJob = project_wire(command.request)?;
            encode_response(service.claim_job(&request)?)
        }
        SchedulerStorageRpcCommand::HeartbeatJobCommand(command) => {
            let request: HeartbeatJob = project_wire(command.request)?;
            encode_response(service.heartbeat_job(&request)?)
        }
        SchedulerStorageRpcCommand::CompleteJobCommand(command) => {
            let request: CompleteJob = project_wire(command.request)?;
            encode_response(service.complete_job(&request)?)
        }
        SchedulerStorageRpcCommand::FailJobCommand(command) => {
            let request: FailJob = project_wire(command.request)?;
            encode_response(service.fail_job(&request)?)
        }
        SchedulerStorageRpcCommand::CancelJobCommand(command) => {
            let request: CancelJob = project_wire(command.request)?;
            encode_response(service.cancel_job(&request)?)
        }
        SchedulerStorageRpcCommand::GetJobCommand(command) => {
            let request: GetJob = project_wire(command.request)?;
            encode_response(service.get_job(&request)?)
        }
        SchedulerStorageRpcCommand::ListJobsCommand(command) => {
            let request: ListJobs = project_wire(command.request)?;
            encode_response(service.list_jobs(&request)?)
        }
    }
}
