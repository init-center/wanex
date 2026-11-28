use super::wire::{encode_response, project_wire};
use crate::generated::storage_rpc::PlanStorageRpcCommand;
use wanex_system_service::{
    CreatePlanProposal, ExecuteApprovedPlan, ListPlanProposalOperations, ListPlanProposals,
    RecordPlanProposalOperation, SystemService, SystemServiceError,
};

pub(super) fn handle_plan_request(
    service: &SystemService,
    request: PlanStorageRpcCommand,
) -> Result<String, SystemServiceError> {
    match request {
        PlanStorageRpcCommand::CreatePlanProposalCommand(command) => {
            let request: CreatePlanProposal = project_wire(command.request)?;
            encode_response(service.create_plan_proposal(&request)?)
        }
        PlanStorageRpcCommand::GetPlanProposalCommand(command) => {
            encode_response(service.get_plan_proposal(&command.proposal_id)?)
        }
        PlanStorageRpcCommand::ListPlanProposalsCommand(command) => {
            let request: ListPlanProposals = project_wire(command.request)?;
            encode_response(service.list_plan_proposals(&request)?)
        }
        PlanStorageRpcCommand::RecordPlanProposalOperationCommand(command) => {
            let request: RecordPlanProposalOperation = project_wire(command.request)?;
            encode_response(service.record_plan_proposal_operation(&request)?)
        }
        PlanStorageRpcCommand::ExecuteApprovedPlanCommand(command) => {
            let request: ExecuteApprovedPlan = project_wire(command.request)?;
            encode_response(service.execute_approved_plan(&request)?)
        }
        PlanStorageRpcCommand::ListPlanProposalOperationsCommand(command) => {
            let request: ListPlanProposalOperations = project_wire(command.request)?;
            encode_response(service.list_plan_proposal_operations(&request)?)
        }
    }
}
