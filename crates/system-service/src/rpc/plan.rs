use super::wire::project_wire;
use crate::generated::storage_rpc::PlanStorageRpcCommand;
use serde_json::Value;
use wanex_system_service::{
    CreatePlanProposal, ExecuteApprovedPlan, ListPlanProposalOperations, ListPlanProposals,
    RecordPlanProposalOperation, SystemService, SystemServiceError,
};

pub(super) fn handle_plan_request(
    service: &SystemService,
    request: PlanStorageRpcCommand,
) -> Result<Value, SystemServiceError> {
    match request {
        PlanStorageRpcCommand::CreatePlanProposalCommand(command) => {
            let request: CreatePlanProposal = project_wire(command.request)?;
            serde_json::to_value(service.create_plan_proposal(&request)?).map_err(Into::into)
        }
        PlanStorageRpcCommand::GetPlanProposalCommand(command) => {
            serde_json::to_value(service.get_plan_proposal(&command.proposal_id)?)
                .map_err(Into::into)
        }
        PlanStorageRpcCommand::ListPlanProposalsCommand(command) => {
            let request: ListPlanProposals = project_wire(command.request)?;
            serde_json::to_value(service.list_plan_proposals(&request)?).map_err(Into::into)
        }
        PlanStorageRpcCommand::RecordPlanProposalOperationCommand(command) => {
            let request: RecordPlanProposalOperation = project_wire(command.request)?;
            serde_json::to_value(service.record_plan_proposal_operation(&request)?)
                .map_err(Into::into)
        }
        PlanStorageRpcCommand::ExecuteApprovedPlanCommand(command) => {
            let request: ExecuteApprovedPlan = project_wire(command.request)?;
            serde_json::to_value(service.execute_approved_plan(&request)?).map_err(Into::into)
        }
        PlanStorageRpcCommand::ListPlanProposalOperationsCommand(command) => {
            let request: ListPlanProposalOperations = project_wire(command.request)?;
            serde_json::to_value(service.list_plan_proposal_operations(&request)?)
                .map_err(Into::into)
        }
    }
}
