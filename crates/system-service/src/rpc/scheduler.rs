use super::wire::project_wire;
use crate::generated::storage_rpc::SchedulerStorageRpcCommand;
use serde_json::Value;
use wanex_system_service::{
    CancelJob, ClaimJob, CommitBudget, CompleteJob, EnqueueJob, FailJob, GetJob, HeartbeatJob,
    ListJobs, RecordBudgetUsage, ReserveBudget, SystemService, SystemServiceError,
};

pub(super) fn handle_scheduler_request(
    service: &SystemService,
    request: SchedulerStorageRpcCommand,
) -> Result<Value, SystemServiceError> {
    match request {
        SchedulerStorageRpcCommand::ReserveBudgetCommand(command) => {
            let request: ReserveBudget = project_wire(command.request)?;
            serde_json::to_value(service.reserve_budget(&request)?).map_err(Into::into)
        }
        SchedulerStorageRpcCommand::CommitBudgetCommand(command) => {
            let request: CommitBudget = project_wire(command.request)?;
            serde_json::to_value(service.commit_budget(&request)?).map_err(Into::into)
        }
        SchedulerStorageRpcCommand::RecordBudgetUsageCommand(command) => {
            let request: RecordBudgetUsage = project_wire(command.request)?;
            serde_json::to_value(service.record_budget_usage(&request)?).map_err(Into::into)
        }
        SchedulerStorageRpcCommand::ReleaseBudgetCommand(command) => {
            serde_json::to_value(service.release_budget(&command.grant_id)?).map_err(Into::into)
        }
        SchedulerStorageRpcCommand::GetBudgetScopeCommand(command) => {
            serde_json::to_value(service.get_budget_scope(&command.scope_id)?).map_err(Into::into)
        }
        SchedulerStorageRpcCommand::ListBudgetGrantsCommand(command) => {
            serde_json::to_value(service.list_budget_grants(&command.scope_id)?).map_err(Into::into)
        }
        SchedulerStorageRpcCommand::EnqueueJobCommand(command) => {
            let request: EnqueueJob = project_wire(command.request)?;
            serde_json::to_value(service.enqueue_job(&request)?).map_err(Into::into)
        }
        SchedulerStorageRpcCommand::ClaimJobCommand(command) => {
            let request: ClaimJob = project_wire(command.request)?;
            serde_json::to_value(service.claim_job(&request)?).map_err(Into::into)
        }
        SchedulerStorageRpcCommand::HeartbeatJobCommand(command) => {
            let request: HeartbeatJob = project_wire(command.request)?;
            serde_json::to_value(service.heartbeat_job(&request)?).map_err(Into::into)
        }
        SchedulerStorageRpcCommand::CompleteJobCommand(command) => {
            let request: CompleteJob = project_wire(command.request)?;
            serde_json::to_value(service.complete_job(&request)?).map_err(Into::into)
        }
        SchedulerStorageRpcCommand::FailJobCommand(command) => {
            let request: FailJob = project_wire(command.request)?;
            serde_json::to_value(service.fail_job(&request)?).map_err(Into::into)
        }
        SchedulerStorageRpcCommand::CancelJobCommand(command) => {
            let request: CancelJob = project_wire(command.request)?;
            serde_json::to_value(service.cancel_job(&request)?).map_err(Into::into)
        }
        SchedulerStorageRpcCommand::GetJobCommand(command) => {
            let request: GetJob = project_wire(command.request)?;
            serde_json::to_value(service.get_job(&request)?).map_err(Into::into)
        }
        SchedulerStorageRpcCommand::ListJobsCommand(command) => {
            let request: ListJobs = project_wire(command.request)?;
            serde_json::to_value(service.list_jobs(&request)?).map_err(Into::into)
        }
    }
}
