use super::wire::{encode_response, take_request, take_str};
use serde_json::{Map, Value};
use wanex_system_service::{SystemService, SystemServiceError};

pub(super) fn handle_workspace_request(
    service: &SystemService,
    command: &str,
    mut body: Map<String, Value>,
) -> Result<String, SystemServiceError> {
    match command {
        "put-workspace-change-set" => {
            encode_response(service.put_workspace_changeset(&take_request(&mut body)?)?)
        }
        "get-workspace-change-set" => encode_response(
            service.get_workspace_changeset(&take_str(&mut body, "change_set_id")?)?,
        ),
        "list-workspace-change-sets" => {
            encode_response(service.list_workspace_changesets(&take_request(&mut body)?)?)
        }
        "record-workspace-change-operation" => {
            encode_response(service.record_workspace_change_operation(&take_request(&mut body)?)?)
        }
        "list-workspace-change-operations" => {
            encode_response(service.list_workspace_change_operations(&take_request(&mut body)?)?)
        }
        "put-workspace-change-proposal" => {
            encode_response(service.put_workspace_change_proposal(&take_request(&mut body)?)?)
        }
        "get-workspace-change-proposal" => encode_response(
            service.get_workspace_change_proposal(&take_str(&mut body, "proposal_id")?)?,
        ),
        "list-workspace-change-proposals" => {
            encode_response(service.list_workspace_change_proposals(&take_request(&mut body)?)?)
        }
        "record-workspace-change-proposal-operation" => encode_response(
            service.record_workspace_change_proposal_operation(&take_request(&mut body)?)?,
        ),
        "list-workspace-change-proposal-operations" => encode_response(
            service.list_workspace_change_proposal_operations(&take_request(&mut body)?)?,
        ),
        "claim-workspace-change-proposal-apply" => encode_response(
            service.claim_workspace_change_proposal_apply(&take_request(&mut body)?)?,
        ),
        "renew-workspace-change-proposal-apply" => encode_response(
            service.renew_workspace_change_proposal_apply(&take_request(&mut body)?)?,
        ),
        "settle-workspace-change-proposal-apply" => encode_response(
            service.settle_workspace_change_proposal_apply(&take_request(&mut body)?)?,
        ),
        "mark-workspace-change-proposal-recovery-required" => encode_response(
            service.mark_workspace_change_proposal_recovery_required(&take_request(&mut body)?)?,
        ),
        "list-workspace-change-proposal-apply-attempts" => encode_response(
            service.list_workspace_change_proposal_apply_attempts(&take_request(&mut body)?)?,
        ),
        "begin-workspace-change-transaction" => {
            encode_response(service.begin_workspace_change_transaction(&take_request(&mut body)?)?)
        }
        "claim-workspace-change-transaction-recovery" => encode_response(
            service.claim_workspace_change_transaction_recovery(&take_request(&mut body)?)?,
        ),
        "renew-workspace-change-transaction" => {
            encode_response(service.renew_workspace_change_transaction(&take_request(&mut body)?)?)
        }
        "record-workspace-change-transaction-plan" => encode_response(
            service.record_workspace_change_transaction_plan(&take_request(&mut body)?)?,
        ),
        "mark-workspace-change-transaction-prepared" => encode_response(
            service.mark_workspace_change_transaction_prepared(&take_request(&mut body)?)?,
        ),
        "begin-workspace-change-transaction-commit" => encode_response(
            service.begin_workspace_change_transaction_commit(&take_request(&mut body)?)?,
        ),
        "record-workspace-change-transaction-file-committed" => encode_response(
            service
                .record_workspace_change_transaction_file_committed(&take_request(&mut body)?)?,
        ),
        "reconcile-workspace-change-transaction-files" => encode_response(
            service.reconcile_workspace_change_transaction_files(&take_request(&mut body)?)?,
        ),
        "finalize-workspace-change-transaction" => encode_response(
            service.finalize_workspace_change_transaction(&take_request(&mut body)?)?,
        ),
        "get-workspace-change-transaction" => encode_response(
            service.get_workspace_change_transaction(&take_str(&mut body, "transaction_id")?)?,
        ),
        "list-workspace-change-transactions" => {
            encode_response(service.list_workspace_change_transactions(&take_request(&mut body)?)?)
        }
        "list-workspace-change-transaction-attempts" => encode_response(
            service.list_workspace_change_transaction_attempts(&take_request(&mut body)?)?,
        ),
        "begin-workspace-task-run" => {
            encode_response(service.begin_workspace_task_run(&take_request(&mut body)?)?)
        }
        "claim-workspace-task-recovery" => {
            encode_response(service.claim_workspace_task_recovery(&take_request(&mut body)?)?)
        }
        "claim-workspace-task-continuation" => {
            encode_response(service.claim_workspace_task_continuation(&take_request(&mut body)?)?)
        }
        "renew-workspace-task-run" => {
            encode_response(service.renew_workspace_task_run(&take_request(&mut body)?)?)
        }
        "mark-workspace-task-active" => {
            encode_response(service.mark_workspace_task_active(&take_request(&mut body)?)?)
        }
        "begin-workspace-task-collection" => {
            encode_response(service.begin_workspace_task_collection(&take_request(&mut body)?)?)
        }
        "finalize-workspace-task-collection" => {
            encode_response(service.finalize_workspace_task_collection(&take_request(&mut body)?)?)
        }
        "begin-workspace-task-release" => {
            encode_response(service.begin_workspace_task_release(&take_request(&mut body)?)?)
        }
        "finalize-workspace-task-release" => {
            encode_response(service.finalize_workspace_task_release(&take_request(&mut body)?)?)
        }
        "mark-workspace-task-attention" => {
            encode_response(service.mark_workspace_task_attention(&take_request(&mut body)?)?)
        }
        "get-workspace-task-run" => {
            encode_response(service.get_workspace_task_run(&take_str(&mut body, "run_id")?)?)
        }
        "list-workspace-task-runs" => {
            encode_response(service.list_workspace_task_runs(&take_request(&mut body)?)?)
        }
        "list-workspace-task-attempts" => {
            encode_response(service.list_workspace_task_attempts(&take_request(&mut body)?)?)
        }
        other => Err(SystemServiceError::Invariant(format!(
            "unhandled workspace RPC command: {other}"
        ))),
    }
}
