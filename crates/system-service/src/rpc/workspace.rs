use super::wire::{encode_response, project_wire};
use crate::generated::storage_rpc::WorkspaceStorageRpcCommand;
use wanex_system_service::{
    BeginWorkspaceChangeTransaction, BeginWorkspaceChangeTransactionCommit,
    BeginWorkspaceTaskCollection, BeginWorkspaceTaskRun, ClaimWorkspaceChangeProposalApply,
    ClaimWorkspaceChangeTransactionRecovery, ClaimWorkspaceTaskContinuation,
    ClaimWorkspaceTaskRecovery, FinalizeWorkspaceChangeTransaction,
    FinalizeWorkspaceTaskCollection, ListWorkspaceChangeOperations,
    ListWorkspaceChangeProposalApplyAttempts, ListWorkspaceChangeProposalOperations,
    ListWorkspaceChangeProposals, ListWorkspaceChangeSets, ListWorkspaceChangeTransactionAttempts,
    ListWorkspaceChangeTransactions, ListWorkspaceTaskAttempts, ListWorkspaceTaskRuns,
    MarkWorkspaceChangeProposalRecoveryRequired, MarkWorkspaceChangeTransactionPrepared,
    MarkWorkspaceTaskActive, MarkWorkspaceTaskAttention, PutWorkspaceChangeProposal,
    PutWorkspaceChangeSet, ReconcileWorkspaceChangeTransactionFiles,
    RecordWorkspaceChangeOperation, RecordWorkspaceChangeProposalOperation,
    RecordWorkspaceChangeTransactionFileCommitted, RecordWorkspaceChangeTransactionPlan,
    RenewWorkspaceChangeProposalApply, RenewWorkspaceChangeTransaction, RenewWorkspaceTaskRun,
    SettleWorkspaceChangeProposalApply, SystemService, SystemServiceError,
    WorkspaceTaskRunIdentity,
};

pub(super) fn handle_workspace_request(
    service: &SystemService,
    request: WorkspaceStorageRpcCommand,
) -> Result<String, SystemServiceError> {
    match request {
        WorkspaceStorageRpcCommand::PutWorkspaceChangeSetCommand(command) => {
            let request: PutWorkspaceChangeSet = project_wire(command.request)?;
            encode_response(service.put_workspace_changeset(&request)?)
        }
        WorkspaceStorageRpcCommand::GetWorkspaceChangeSetCommand(command) => {
            encode_response(service.get_workspace_changeset(&command.change_set_id)?)
        }
        WorkspaceStorageRpcCommand::ListWorkspaceChangeSetsCommand(command) => {
            let request: ListWorkspaceChangeSets = project_wire(command.request)?;
            encode_response(service.list_workspace_changesets(&request)?)
        }
        WorkspaceStorageRpcCommand::RecordWorkspaceChangeOperationCommand(command) => {
            let request: RecordWorkspaceChangeOperation = project_wire(command.request)?;
            encode_response(service.record_workspace_change_operation(&request)?)
        }
        WorkspaceStorageRpcCommand::ListWorkspaceChangeOperationsCommand(command) => {
            let request: ListWorkspaceChangeOperations = project_wire(command.request)?;
            encode_response(service.list_workspace_change_operations(&request)?)
        }
        WorkspaceStorageRpcCommand::PutWorkspaceChangeProposalCommand(command) => {
            let request: PutWorkspaceChangeProposal = project_wire(command.request)?;
            encode_response(service.put_workspace_change_proposal(&request)?)
        }
        WorkspaceStorageRpcCommand::GetWorkspaceChangeProposalCommand(command) => {
            encode_response(service.get_workspace_change_proposal(&command.proposal_id)?)
        }
        WorkspaceStorageRpcCommand::ListWorkspaceChangeProposalsCommand(command) => {
            let request: ListWorkspaceChangeProposals = project_wire(command.request)?;
            encode_response(service.list_workspace_change_proposals(&request)?)
        }
        WorkspaceStorageRpcCommand::RecordWorkspaceChangeProposalOperationCommand(command) => {
            let request: RecordWorkspaceChangeProposalOperation = project_wire(command.request)?;
            encode_response(service.record_workspace_change_proposal_operation(&request)?)
        }
        WorkspaceStorageRpcCommand::ListWorkspaceChangeProposalOperationsCommand(command) => {
            let request: ListWorkspaceChangeProposalOperations = project_wire(command.request)?;
            encode_response(service.list_workspace_change_proposal_operations(&request)?)
        }
        WorkspaceStorageRpcCommand::ClaimWorkspaceChangeProposalApplyCommand(command) => {
            let request: ClaimWorkspaceChangeProposalApply = project_wire(command.request)?;
            encode_response(service.claim_workspace_change_proposal_apply(&request)?)
        }
        WorkspaceStorageRpcCommand::RenewWorkspaceChangeProposalApplyCommand(command) => {
            let request: RenewWorkspaceChangeProposalApply = project_wire(command.request)?;
            encode_response(service.renew_workspace_change_proposal_apply(&request)?)
        }
        WorkspaceStorageRpcCommand::SettleWorkspaceChangeProposalApplyCommand(command) => {
            let request: SettleWorkspaceChangeProposalApply = project_wire(command.request)?;
            encode_response(service.settle_workspace_change_proposal_apply(&request)?)
        }
        WorkspaceStorageRpcCommand::MarkWorkspaceChangeProposalRecoveryRequiredCommand(command) => {
            let request: MarkWorkspaceChangeProposalRecoveryRequired =
                project_wire(command.request)?;
            encode_response(service.mark_workspace_change_proposal_recovery_required(&request)?)
        }
        WorkspaceStorageRpcCommand::ListWorkspaceChangeProposalApplyAttemptsCommand(command) => {
            let request: ListWorkspaceChangeProposalApplyAttempts = project_wire(command.request)?;
            encode_response(service.list_workspace_change_proposal_apply_attempts(&request)?)
        }
        WorkspaceStorageRpcCommand::BeginWorkspaceChangeTransactionCommand(command) => {
            let request: BeginWorkspaceChangeTransaction = project_wire(command.request)?;
            encode_response(service.begin_workspace_change_transaction(&request)?)
        }
        WorkspaceStorageRpcCommand::ClaimWorkspaceChangeTransactionRecoveryCommand(command) => {
            let request: ClaimWorkspaceChangeTransactionRecovery = project_wire(command.request)?;
            encode_response(service.claim_workspace_change_transaction_recovery(&request)?)
        }
        WorkspaceStorageRpcCommand::RenewWorkspaceChangeTransactionCommand(command) => {
            let request: RenewWorkspaceChangeTransaction = project_wire(command.request)?;
            encode_response(service.renew_workspace_change_transaction(&request)?)
        }
        WorkspaceStorageRpcCommand::RecordWorkspaceChangeTransactionPlanCommand(command) => {
            let request: RecordWorkspaceChangeTransactionPlan = project_wire(command.request)?;
            encode_response(service.record_workspace_change_transaction_plan(&request)?)
        }
        WorkspaceStorageRpcCommand::MarkWorkspaceChangeTransactionPreparedCommand(command) => {
            let request: MarkWorkspaceChangeTransactionPrepared = project_wire(command.request)?;
            encode_response(service.mark_workspace_change_transaction_prepared(&request)?)
        }
        WorkspaceStorageRpcCommand::BeginWorkspaceChangeTransactionCommitCommand(command) => {
            let request: BeginWorkspaceChangeTransactionCommit = project_wire(command.request)?;
            encode_response(service.begin_workspace_change_transaction_commit(&request)?)
        }
        WorkspaceStorageRpcCommand::RecordWorkspaceChangeTransactionFileCommittedCommand(
            command,
        ) => {
            let request: RecordWorkspaceChangeTransactionFileCommitted =
                project_wire(command.request)?;
            encode_response(service.record_workspace_change_transaction_file_committed(&request)?)
        }
        WorkspaceStorageRpcCommand::ReconcileWorkspaceChangeTransactionFilesCommand(command) => {
            let request: ReconcileWorkspaceChangeTransactionFiles = project_wire(command.request)?;
            encode_response(service.reconcile_workspace_change_transaction_files(&request)?)
        }
        WorkspaceStorageRpcCommand::FinalizeWorkspaceChangeTransactionCommand(command) => {
            let request: FinalizeWorkspaceChangeTransaction = project_wire(command.request)?;
            encode_response(service.finalize_workspace_change_transaction(&request)?)
        }
        WorkspaceStorageRpcCommand::GetWorkspaceChangeTransactionCommand(command) => {
            encode_response(service.get_workspace_change_transaction(&command.transaction_id)?)
        }
        WorkspaceStorageRpcCommand::ListWorkspaceChangeTransactionsCommand(command) => {
            let request: ListWorkspaceChangeTransactions = project_wire(command.request)?;
            encode_response(service.list_workspace_change_transactions(&request)?)
        }
        WorkspaceStorageRpcCommand::ListWorkspaceChangeTransactionAttemptsCommand(command) => {
            let request: ListWorkspaceChangeTransactionAttempts = project_wire(command.request)?;
            encode_response(service.list_workspace_change_transaction_attempts(&request)?)
        }
        WorkspaceStorageRpcCommand::BeginWorkspaceTaskRunCommand(command) => {
            let request: BeginWorkspaceTaskRun = project_wire(command.request)?;
            encode_response(service.begin_workspace_task_run(&request)?)
        }
        WorkspaceStorageRpcCommand::ClaimWorkspaceTaskRecoveryCommand(command) => {
            let request: ClaimWorkspaceTaskRecovery = project_wire(command.request)?;
            encode_response(service.claim_workspace_task_recovery(&request)?)
        }
        WorkspaceStorageRpcCommand::ClaimWorkspaceTaskContinuationCommand(command) => {
            let request: ClaimWorkspaceTaskContinuation = project_wire(command.request)?;
            encode_response(service.claim_workspace_task_continuation(&request)?)
        }
        WorkspaceStorageRpcCommand::RenewWorkspaceTaskRunCommand(command) => {
            let request: RenewWorkspaceTaskRun = project_wire(command.request)?;
            encode_response(service.renew_workspace_task_run(&request)?)
        }
        WorkspaceStorageRpcCommand::MarkWorkspaceTaskActiveCommand(command) => {
            let request: MarkWorkspaceTaskActive = project_wire(command.request)?;
            encode_response(service.mark_workspace_task_active(&request)?)
        }
        WorkspaceStorageRpcCommand::BeginWorkspaceTaskCollectionCommand(command) => {
            let request: BeginWorkspaceTaskCollection = project_wire(command.request)?;
            encode_response(service.begin_workspace_task_collection(&request)?)
        }
        WorkspaceStorageRpcCommand::FinalizeWorkspaceTaskCollectionCommand(command) => {
            let request: FinalizeWorkspaceTaskCollection = project_wire(command.request)?;
            encode_response(service.finalize_workspace_task_collection(&request)?)
        }
        WorkspaceStorageRpcCommand::BeginWorkspaceTaskReleaseCommand(command) => {
            let request: WorkspaceTaskRunIdentity = project_wire(command.request)?;
            encode_response(service.begin_workspace_task_release(&request)?)
        }
        WorkspaceStorageRpcCommand::FinalizeWorkspaceTaskReleaseCommand(command) => {
            let request: WorkspaceTaskRunIdentity = project_wire(command.request)?;
            encode_response(service.finalize_workspace_task_release(&request)?)
        }
        WorkspaceStorageRpcCommand::MarkWorkspaceTaskAttentionCommand(command) => {
            let request: MarkWorkspaceTaskAttention = project_wire(command.request)?;
            encode_response(service.mark_workspace_task_attention(&request)?)
        }
        WorkspaceStorageRpcCommand::GetWorkspaceTaskRunCommand(command) => {
            encode_response(service.get_workspace_task_run(&command.run_id)?)
        }
        WorkspaceStorageRpcCommand::ListWorkspaceTaskRunsCommand(command) => {
            let request: ListWorkspaceTaskRuns = project_wire(command.request)?;
            encode_response(service.list_workspace_task_runs(&request)?)
        }
        WorkspaceStorageRpcCommand::ListWorkspaceTaskAttemptsCommand(command) => {
            let request: ListWorkspaceTaskAttempts = project_wire(command.request)?;
            encode_response(service.list_workspace_task_attempts(&request)?)
        }
    }
}
