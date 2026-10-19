use super::support::sha256_hex;
use serde_json::json;
use wanex_system_service::{
    PutWorkspaceChangeProposal, PutWorkspaceChangeSet, RecordWorkspaceChangeProposalOperation,
    SystemService, WorkspaceChangeTransactionFilePlan,
};

pub(super) fn put_transaction_changeset(
    service: &SystemService,
    changeset_id: &str,
    workspace_id: &str,
) {
    service
        .put_workspace_changeset(&PutWorkspaceChangeSet {
            workspace_id: workspace_id.to_string(),
            principal_id: "agent_workspace_transaction".to_string(),
            changeset: json!({
                "id": changeset_id,
                "changes": [{
                    "path": "placeholder.txt",
                    "kind": "update",
                    "baseText": "before",
                    "targetText": "after"
                }]
            }),
        })
        .unwrap();
}

pub(super) fn transaction_file_plan(
    ordinal: i64,
    path: &str,
    before: Option<&str>,
    after: Option<&str>,
) -> WorkspaceChangeTransactionFilePlan {
    WorkspaceChangeTransactionFilePlan {
        ordinal,
        path: path.to_string(),
        before_text: before.map(str::to_string),
        before_sha256: before.map(|text| sha256_hex(text.as_bytes())),
        after_text: after.map(str::to_string),
        after_sha256: after.map(|text| sha256_hex(text.as_bytes())),
    }
}

pub(super) fn put_apply_requested_proposal(
    service: &SystemService,
    proposal_id: &str,
    changeset_id: &str,
) {
    service
        .put_workspace_changeset(&PutWorkspaceChangeSet {
            workspace_id: "workspace_claim".to_string(),
            principal_id: "agent_claim".to_string(),
            changeset: json!({
                "id": changeset_id,
                "changes": [{ "path": "claim.txt", "kind": "create", "targetText": "ok\n" }]
            }),
        })
        .unwrap();
    service
        .put_workspace_change_proposal(&PutWorkspaceChangeProposal {
            id: Some(proposal_id.to_string()),
            workspace_id: "workspace_claim".to_string(),
            changeset_id: changeset_id.to_string(),
            principal_id: "agent_claim".to_string(),
            title: None,
            summary: None,
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    for operation in ["approve", "request_apply"] {
        service
            .record_workspace_change_proposal_operation(&RecordWorkspaceChangeProposalOperation {
                id: None,
                proposal_id: proposal_id.to_string(),
                operation: operation.to_string(),
                actor_id: "reviewer_claim".to_string(),
                reason: None,
                metadata: None,
            })
            .unwrap();
    }
}
