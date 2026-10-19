use super::{
    support::sha256_hex,
    workspace_support::{
        put_apply_requested_proposal, put_transaction_changeset, transaction_file_plan,
    },
};
use serde_json::json;
use std::sync::{Arc, Barrier};
use tempfile::tempdir;
use wanex_system_service::{
    BeginWorkspaceChangeTransaction, BeginWorkspaceChangeTransactionCommit,
    ClaimWorkspaceChangeProposalApply, ClaimWorkspaceChangeTransactionRecovery,
    FinalizeWorkspaceChangeTransaction, ListWorkspaceChangeOperations,
    ListWorkspaceChangeProposalOperations, ListWorkspaceChangeProposals, ListWorkspaceChangeSets,
    MarkWorkspaceChangeProposalRecoveryRequired, MarkWorkspaceChangeTransactionPrepared,
    PutWorkspaceChangeProposal, PutWorkspaceChangeSet, ReconcileWorkspaceChangeTransactionFiles,
    RecordWorkspaceChangeOperation, RecordWorkspaceChangeProposalOperation,
    RecordWorkspaceChangeTransactionFileCommitted, RecordWorkspaceChangeTransactionPlan,
    RenewWorkspaceChangeProposalApply, RenewWorkspaceChangeTransaction,
    SettleWorkspaceChangeProposalApply, SystemService, SystemServiceError,
    WorkspaceChangeTransactionFileObservation, WorkspaceChangeTransactionProposalBinding,
};

#[test]
fn records_workspace_changesets_and_operation_history() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let changeset = json!({
        "id": "cs_system_workspace",
        "title": "System workspace test",
        "baseRevision": "rev_a",
        "changes": [
            {
                "path": "src/app.ts",
                "kind": "update",
                "baseText": "one\n",
                "targetText": "two\n"
            }
        ]
    });

    let first = service
        .put_workspace_changeset(&PutWorkspaceChangeSet {
            workspace_id: "workspace_a".to_string(),
            principal_id: "agent_a".to_string(),
            changeset: changeset.clone(),
        })
        .unwrap();
    let duplicate = service
        .put_workspace_changeset(&PutWorkspaceChangeSet {
            workspace_id: "workspace_a".to_string(),
            principal_id: "agent_a".to_string(),
            changeset: changeset.clone(),
        })
        .unwrap();
    assert_eq!(first.id, "cs_system_workspace");
    assert_eq!(duplicate.id, first.id);
    assert_eq!(first.current_state, "submitted");

    let operation = service
        .record_workspace_change_operation(&RecordWorkspaceChangeOperation {
            id: Some("wop_system_apply".to_string()),
            changeset_id: "cs_system_workspace".to_string(),
            operation: "apply".to_string(),
            receipt: json!({
                "changeSetId": "cs_system_workspace",
                "status": "applied",
                "files": [
                    {
                        "path": "src/app.ts",
                        "kind": "update",
                        "beforeText": "one\n",
                        "afterText": "two\n",
                        "beforeSha256": sha256_hex(b"one\n"),
                        "afterSha256": sha256_hex(b"two\n")
                    }
                ],
                "conflicts": []
            }),
        })
        .unwrap();
    assert_eq!(operation.status, "applied");

    let listed = service
        .list_workspace_changesets(&ListWorkspaceChangeSets {
            workspace_id: Some("workspace_a".to_string()),
            state: Some("applied".to_string()),
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].current_state, "applied");

    let operations = service
        .list_workspace_change_operations(&ListWorkspaceChangeOperations {
            changeset_id: "cs_system_workspace".to_string(),
        })
        .unwrap();
    assert_eq!(operations.len(), 1);
    assert_eq!(operations[0].id, "wop_system_apply");
}

#[test]
fn rejects_workspace_operation_receipt_mismatch() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .put_workspace_changeset(&PutWorkspaceChangeSet {
            workspace_id: "workspace_mismatch".to_string(),
            principal_id: "agent_mismatch".to_string(),
            changeset: json!({
                "id": "cs_workspace_mismatch",
                "changes": [
                    {
                        "path": "file.txt",
                        "kind": "create",
                        "targetText": "hello\n"
                    }
                ]
            }),
        })
        .unwrap();

    let error = service
        .record_workspace_change_operation(&RecordWorkspaceChangeOperation {
            id: None,
            changeset_id: "cs_workspace_mismatch".to_string(),
            operation: "apply".to_string(),
            receipt: json!({
                "changeSetId": "cs_other",
                "status": "applied",
                "files": [],
                "conflicts": []
            }),
        })
        .unwrap_err();

    assert!(matches!(error, SystemServiceError::Invariant(_)));
}

#[test]
fn records_workspace_change_proposal_review_history() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .put_workspace_changeset(&PutWorkspaceChangeSet {
            workspace_id: "workspace_review".to_string(),
            principal_id: "agent_review".to_string(),
            changeset: json!({
                "id": "cs_review",
                "title": "Review me",
                "changes": [
                    {
                        "path": "src/review.ts",
                        "kind": "create",
                        "targetText": "review\n"
                    }
                ]
            }),
        })
        .unwrap();

    let proposal = service
        .put_workspace_change_proposal(&PutWorkspaceChangeProposal {
            id: Some("wcp_review".to_string()),
            workspace_id: "workspace_review".to_string(),
            changeset_id: "cs_review".to_string(),
            principal_id: "agent_review".to_string(),
            title: Some("Review proposal".to_string()),
            summary: Some("A proposed change".to_string()),
            metadata: Some(json!({ "source": "test" })),
            idempotency_key: Some("review-key".to_string()),
        })
        .unwrap();
    let duplicate = service
        .put_workspace_change_proposal(&PutWorkspaceChangeProposal {
            id: None,
            workspace_id: "workspace_review".to_string(),
            changeset_id: "cs_review".to_string(),
            principal_id: "agent_review".to_string(),
            title: Some("Review proposal".to_string()),
            summary: Some("A proposed change".to_string()),
            metadata: Some(json!({ "source": "test" })),
            idempotency_key: Some("review-key".to_string()),
        })
        .unwrap();
    assert_eq!(proposal.id, "wcp_review");
    assert_eq!(duplicate.id, proposal.id);
    assert_eq!(proposal.state, "open");

    let approved = service
        .record_workspace_change_proposal_operation(&RecordWorkspaceChangeProposalOperation {
            id: Some("wcpo_approve".to_string()),
            proposal_id: "wcp_review".to_string(),
            operation: "approve".to_string(),
            actor_id: "user_review".to_string(),
            reason: Some("looks good".to_string()),
            metadata: None,
        })
        .unwrap();
    assert_eq!(approved.from_state, "open");
    assert_eq!(approved.to_state, "approved");

    let apply_requested = service
        .record_workspace_change_proposal_operation(&RecordWorkspaceChangeProposalOperation {
            id: Some("wcpo_apply".to_string()),
            proposal_id: "wcp_review".to_string(),
            operation: "request_apply".to_string(),
            actor_id: "user_review".to_string(),
            reason: None,
            metadata: Some(json!({ "target": "workspace" })),
        })
        .unwrap();
    assert_eq!(apply_requested.from_state, "approved");
    assert_eq!(apply_requested.to_state, "apply_requested");

    let fetched = service
        .get_workspace_change_proposal("wcp_review")
        .unwrap()
        .unwrap();
    assert_eq!(fetched.state, "apply_requested");
    assert_eq!(fetched.closed_at, None);

    let listed = service
        .list_workspace_change_proposals(&ListWorkspaceChangeProposals {
            workspace_id: Some("workspace_review".to_string()),
            state: Some("apply_requested".to_string()),
            changeset_id: Some("cs_review".to_string()),
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].id, "wcp_review");

    let operations = service
        .list_workspace_change_proposal_operations(&ListWorkspaceChangeProposalOperations {
            proposal_id: "wcp_review".to_string(),
        })
        .unwrap();
    assert_eq!(
        operations
            .iter()
            .map(|operation| operation.operation.as_str())
            .collect::<Vec<_>>(),
        vec!["approve", "request_apply"]
    );

    let retired_terminal_operation = service
        .record_workspace_change_proposal_operation(&RecordWorkspaceChangeProposalOperation {
            id: None,
            proposal_id: "wcp_review".to_string(),
            operation: "mark_applied".to_string(),
            actor_id: "proposal_apply_runtime".to_string(),
            reason: None,
            metadata: None,
        })
        .unwrap_err();
    assert!(matches!(
        retired_terminal_operation,
        SystemServiceError::Invariant(_)
    ));
}

#[test]
fn claims_renews_and_fences_workspace_proposal_apply() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    put_apply_requested_proposal(&service, "wcp_claim", "cs_claim");
    let token = "a".repeat(43);

    let claimed = service
        .claim_workspace_change_proposal_apply(&ClaimWorkspaceChangeProposalApply {
            proposal_id: "wcp_claim".to_string(),
            attempt_id: "wcpa_claim".to_string(),
            owner_id: "host_claim".to_string(),
            claim_token: token.clone(),
            lease_ms: 60_000,
            metadata: Some(json!({ "source": "test" })),
        })
        .unwrap();
    assert_eq!(claimed.status, "claimed");
    assert_eq!(claimed.proposal.state, "applying");
    assert_eq!(claimed.attempt.as_ref().unwrap().state, "active");
    let persisted_token_hash: String = rusqlite::Connection::open(service.db_path())
        .unwrap()
        .query_row(
            "SELECT claim_token_sha256 FROM workspace_change_proposal_apply_attempt WHERE id = ?",
            ["wcpa_claim"],
            |row| row.get(0),
        )
        .unwrap();
    assert_ne!(persisted_token_hash, token);
    assert_eq!(persisted_token_hash.len(), 64);
    let serialized_attempt = serde_json::to_value(claimed.attempt.as_ref().unwrap()).unwrap();
    assert!(serialized_attempt.get("claim_token_sha256").is_none());
    assert!(serialized_attempt.get("claimTokenSha256").is_none());

    let busy = service
        .claim_workspace_change_proposal_apply(&ClaimWorkspaceChangeProposalApply {
            proposal_id: "wcp_claim".to_string(),
            attempt_id: "wcpa_loser".to_string(),
            owner_id: "host_loser".to_string(),
            claim_token: "b".repeat(43),
            lease_ms: 60_000,
            metadata: None,
        })
        .unwrap();
    assert_eq!(busy.status, "busy");

    let stale = service
        .renew_workspace_change_proposal_apply(&RenewWorkspaceChangeProposalApply {
            proposal_id: "wcp_claim".to_string(),
            attempt_id: "wcpa_claim".to_string(),
            claim_token: "wrong-token-that-is-at-least-32-bytes".to_string(),
            lease_ms: 60_000,
        })
        .unwrap_err();
    assert!(matches!(stale, SystemServiceError::Conflict(_)));

    let renewed = service
        .renew_workspace_change_proposal_apply(&RenewWorkspaceChangeProposalApply {
            proposal_id: "wcp_claim".to_string(),
            attempt_id: "wcpa_claim".to_string(),
            claim_token: token.clone(),
            lease_ms: 60_000,
        })
        .unwrap();
    assert!(renewed.lease_expires_at >= claimed.attempt.unwrap().lease_expires_at);

    let missing_evidence = service
        .settle_workspace_change_proposal_apply(&SettleWorkspaceChangeProposalApply {
            proposal_id: "wcp_claim".to_string(),
            attempt_id: "wcpa_claim".to_string(),
            claim_token: token.clone(),
            outcome: "applied".to_string(),
            workspace_operation_id: None,
            failure: None,
        })
        .unwrap_err();
    assert!(matches!(
        missing_evidence,
        SystemServiceError::InvalidInput(_)
    ));

    service
        .put_workspace_changeset(&PutWorkspaceChangeSet {
            workspace_id: "workspace_claim".to_string(),
            principal_id: "agent_claim".to_string(),
            changeset: json!({
                "id": "cs_foreign_claim",
                "changes": [{ "path": "foreign.txt", "kind": "create", "targetText": "no\n" }]
            }),
        })
        .unwrap();
    let foreign_operation = service
        .record_workspace_change_operation(&RecordWorkspaceChangeOperation {
            id: Some("wop_foreign_claim".to_string()),
            changeset_id: "cs_foreign_claim".to_string(),
            operation: "apply".to_string(),
            receipt: json!({
                "changeSetId": "cs_foreign_claim",
                "status": "applied",
                "files": [],
                "conflicts": []
            }),
        })
        .unwrap();
    let foreign_evidence = service
        .settle_workspace_change_proposal_apply(&SettleWorkspaceChangeProposalApply {
            proposal_id: "wcp_claim".to_string(),
            attempt_id: "wcpa_claim".to_string(),
            claim_token: token.clone(),
            outcome: "applied".to_string(),
            workspace_operation_id: Some(foreign_operation.id),
            failure: None,
        })
        .unwrap_err();
    assert!(matches!(foreign_evidence, SystemServiceError::Conflict(_)));

    let workspace_operation = service
        .record_workspace_change_operation(&RecordWorkspaceChangeOperation {
            id: Some("wop_claim".to_string()),
            changeset_id: "cs_claim".to_string(),
            operation: "apply".to_string(),
            receipt: json!({
                "changeSetId": "cs_claim",
                "status": "applied",
                "files": [],
                "conflicts": []
            }),
        })
        .unwrap();
    let wrong_settlement_token = service
        .settle_workspace_change_proposal_apply(&SettleWorkspaceChangeProposalApply {
            proposal_id: "wcp_claim".to_string(),
            attempt_id: "wcpa_claim".to_string(),
            claim_token: "wrong-token-that-is-at-least-32-bytes".to_string(),
            outcome: "applied".to_string(),
            workspace_operation_id: Some(workspace_operation.id.clone()),
            failure: None,
        })
        .unwrap_err();
    assert!(matches!(
        wrong_settlement_token,
        SystemServiceError::Conflict(_)
    ));

    let settled = service
        .settle_workspace_change_proposal_apply(&SettleWorkspaceChangeProposalApply {
            proposal_id: "wcp_claim".to_string(),
            attempt_id: "wcpa_claim".to_string(),
            claim_token: token.clone(),
            outcome: "applied".to_string(),
            workspace_operation_id: Some(workspace_operation.id),
            failure: None,
        })
        .unwrap();
    assert_eq!(settled.proposal.state, "applied");
    assert_eq!(settled.attempt.state, "applied");
    assert!(settled.attempt.finished_at.is_some());

    let old_owner = service
        .settle_workspace_change_proposal_apply(&SettleWorkspaceChangeProposalApply {
            proposal_id: "wcp_claim".to_string(),
            attempt_id: "wcpa_claim".to_string(),
            claim_token: token,
            outcome: "apply_failed".to_string(),
            workspace_operation_id: None,
            failure: Some(json!({ "message": "late" })),
        })
        .unwrap_err();
    assert!(matches!(old_owner, SystemServiceError::Conflict(_)));
}

#[test]
fn expired_workspace_proposal_apply_requires_recovery_and_survives_restart() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    put_apply_requested_proposal(&service, "wcp_expire", "cs_expire");
    service
        .claim_workspace_change_proposal_apply(&ClaimWorkspaceChangeProposalApply {
            proposal_id: "wcp_expire".to_string(),
            attempt_id: "wcpa_expire".to_string(),
            owner_id: "host_expire".to_string(),
            claim_token: "c".repeat(43),
            lease_ms: 10,
            metadata: None,
        })
        .unwrap();
    drop(service);
    std::thread::sleep(std::time::Duration::from_millis(20));

    let restarted = SystemService::open(dir.path()).unwrap();
    let recovery = restarted
        .mark_workspace_change_proposal_recovery_required(
            &MarkWorkspaceChangeProposalRecoveryRequired {
                proposal_id: "wcp_expire".to_string(),
            },
        )
        .unwrap();
    assert_eq!(recovery.status, "marked");
    assert_eq!(recovery.proposal.state, "recovery_required");
    assert_eq!(recovery.attempt.unwrap().state, "recovery_required");

    let retry = restarted
        .claim_workspace_change_proposal_apply(&ClaimWorkspaceChangeProposalApply {
            proposal_id: "wcp_expire".to_string(),
            attempt_id: "wcpa_retry".to_string(),
            owner_id: "host_retry".to_string(),
            claim_token: "d".repeat(43),
            lease_ms: 60_000,
            metadata: None,
        })
        .unwrap();
    assert_eq!(retry.status, "recovery_required");
}

#[test]
fn active_workspace_proposal_apply_reports_ambiguous_mutation_for_recovery() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    put_apply_requested_proposal(&service, "wcp_ambiguous", "cs_ambiguous");
    let token = "ambiguous-token-that-is-at-least-32-bytes".to_string();
    service
        .claim_workspace_change_proposal_apply(&ClaimWorkspaceChangeProposalApply {
            proposal_id: "wcp_ambiguous".to_string(),
            attempt_id: "wcpa_ambiguous".to_string(),
            owner_id: "host_ambiguous".to_string(),
            claim_token: token.clone(),
            lease_ms: 60_000,
            metadata: None,
        })
        .unwrap();

    let settled = service
        .settle_workspace_change_proposal_apply(&SettleWorkspaceChangeProposalApply {
            proposal_id: "wcp_ambiguous".to_string(),
            attempt_id: "wcpa_ambiguous".to_string(),
            claim_token: token,
            outcome: "recovery_required".to_string(),
            workspace_operation_id: None,
            failure: Some(json!({ "type": "workspace.apply_error" })),
        })
        .unwrap();
    assert_eq!(settled.proposal.state, "recovery_required");
    assert_eq!(settled.proposal.closed_at, None);
    assert_eq!(settled.attempt.state, "recovery_required");
    assert_eq!(
        settled.attempt.failure,
        Some(json!({ "type": "workspace.apply_error" }))
    );
    assert!(settled.attempt.finished_at.is_some());

    let retry = service
        .claim_workspace_change_proposal_apply(&ClaimWorkspaceChangeProposalApply {
            proposal_id: "wcp_ambiguous".to_string(),
            attempt_id: "wcpa_ambiguous_retry".to_string(),
            owner_id: "host_ambiguous_retry".to_string(),
            claim_token: "ambiguous-retry-token-that-is-at-least-32-bytes".to_string(),
            lease_ms: 60_000,
            metadata: None,
        })
        .unwrap();
    assert_eq!(retry.status, "recovery_required");
}

#[test]
fn concurrent_workspace_proposal_apply_has_one_claim_winner() {
    let dir = tempdir().unwrap();
    let service = Arc::new(SystemService::open(dir.path()).unwrap());
    put_apply_requested_proposal(&service, "wcp_concurrent_claim", "cs_concurrent_claim");
    let barrier = Arc::new(Barrier::new(100));
    let mut workers = Vec::new();
    for index in 0..100 {
        let service = Arc::clone(&service);
        let barrier = Arc::clone(&barrier);
        workers.push(std::thread::spawn(move || {
            barrier.wait();
            service
                .claim_workspace_change_proposal_apply(&ClaimWorkspaceChangeProposalApply {
                    proposal_id: "wcp_concurrent_claim".to_string(),
                    attempt_id: format!("wcpa_concurrent_{index}"),
                    owner_id: format!("host_concurrent_{index}"),
                    claim_token: format!("token-concurrent-{index:03}-{}", "x".repeat(32)),
                    lease_ms: 60_000,
                    metadata: None,
                })
                .unwrap()
                .status
        }));
    }
    let statuses = workers
        .into_iter()
        .map(|worker| worker.join().unwrap())
        .collect::<Vec<_>>();
    assert_eq!(
        statuses
            .iter()
            .filter(|status| *status == "claimed")
            .count(),
        1
    );
    assert_eq!(
        statuses.iter().filter(|status| *status == "busy").count(),
        99
    );
}

#[test]
fn independent_services_fence_concurrent_workspace_proposal_apply() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    put_apply_requested_proposal(
        &service,
        "wcp_cross_service_claim",
        "cs_cross_service_claim",
    );
    let root = dir.path().to_path_buf();
    let barrier = Arc::new(Barrier::new(32));
    let workers = (0..32)
        .map(|index| {
            let root = root.clone();
            let barrier = Arc::clone(&barrier);
            std::thread::spawn(move || {
                let service = SystemService::open(root).unwrap();
                barrier.wait();
                service
                    .claim_workspace_change_proposal_apply(&ClaimWorkspaceChangeProposalApply {
                        proposal_id: "wcp_cross_service_claim".to_string(),
                        attempt_id: format!("wcpa_cross_service_{index}"),
                        owner_id: format!("host_cross_service_{index}"),
                        claim_token: format!("token-cross-service-{index:03}-{}", "x".repeat(32)),
                        lease_ms: 60_000,
                        metadata: None,
                    })
                    .unwrap()
                    .status
            })
        })
        .collect::<Vec<_>>();
    let statuses = workers
        .into_iter()
        .map(|worker| worker.join().unwrap())
        .collect::<Vec<_>>();
    assert_eq!(
        statuses
            .iter()
            .filter(|status| *status == "claimed")
            .count(),
        1
    );
    assert_eq!(
        statuses.iter().filter(|status| *status == "busy").count(),
        31
    );
}

#[test]
fn workspace_change_transaction_finalizes_operation_from_durable_file_evidence() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    put_transaction_changeset(&service, "cs_tx_apply", "workspace_tx_apply");
    let claim_token = format!("transaction-token-{}", "x".repeat(32));
    let claim = service
        .begin_workspace_change_transaction(&BeginWorkspaceChangeTransaction {
            id: "wtx_apply".to_string(),
            workspace_id: "workspace_tx_apply".to_string(),
            changeset_id: "cs_tx_apply".to_string(),
            operation: "apply".to_string(),
            undo_source_operation_id: None,
            source_kind: "host".to_string(),
            source_id: "host-request-apply".to_string(),
            idempotency_key: "workspace-tx:apply".to_string(),
            root_identity_sha256: "a".repeat(64),
            proposal: None,
            attempt_id: "wtxa_apply".to_string(),
            owner_id: "host_apply".to_string(),
            claim_token: claim_token.clone(),
            lease_ms: 60_000,
        })
        .unwrap();
    assert_eq!(claim.status, "claimed");
    let serialized = serde_json::to_string(&claim).unwrap();
    assert!(!serialized.contains(&claim_token));
    assert!(!serialized.contains("claim_token_sha256"));

    let plan = transaction_file_plan(0, "src/main.ts", Some("before"), Some("after"));
    let snapshot = service
        .record_workspace_change_transaction_plan(&RecordWorkspaceChangeTransactionPlan {
            transaction_id: "wtx_apply".to_string(),
            attempt_id: "wtxa_apply".to_string(),
            claim_token: claim_token.clone(),
            files: vec![plan.clone()],
        })
        .unwrap();
    assert_eq!(snapshot.transaction.state, "planning");
    assert!(snapshot.transaction.plan_digest.is_some());
    assert_eq!(snapshot.files[0].state, "pending");

    let replay = service
        .record_workspace_change_transaction_plan(&RecordWorkspaceChangeTransactionPlan {
            transaction_id: "wtx_apply".to_string(),
            attempt_id: "wtxa_apply".to_string(),
            claim_token: claim_token.clone(),
            files: vec![plan],
        })
        .unwrap();
    assert_eq!(
        replay.transaction.plan_digest,
        snapshot.transaction.plan_digest
    );

    service
        .mark_workspace_change_transaction_prepared(&MarkWorkspaceChangeTransactionPrepared {
            transaction_id: "wtx_apply".to_string(),
            attempt_id: "wtxa_apply".to_string(),
            claim_token: claim_token.clone(),
        })
        .unwrap();
    service
        .begin_workspace_change_transaction_commit(&BeginWorkspaceChangeTransactionCommit {
            transaction_id: "wtx_apply".to_string(),
            attempt_id: "wtxa_apply".to_string(),
            claim_token: claim_token.clone(),
        })
        .unwrap();
    service
        .record_workspace_change_transaction_file_committed(
            &RecordWorkspaceChangeTransactionFileCommitted {
                transaction_id: "wtx_apply".to_string(),
                attempt_id: "wtxa_apply".to_string(),
                claim_token: claim_token.clone(),
                ordinal: 0,
            },
        )
        .unwrap();

    let finalize = FinalizeWorkspaceChangeTransaction {
        transaction_id: "wtx_apply".to_string(),
        attempt_id: "wtxa_apply".to_string(),
        claim_token: claim_token.clone(),
        outcome: "applied".to_string(),
        operation_id: Some("wop_tx_apply".to_string()),
        receipt: Some(json!({
            "changeSetId": "cs_tx_apply",
            "status": "applied",
            "files": [],
            "conflicts": []
        })),
        failure: None,
    };
    let finalization = service
        .finalize_workspace_change_transaction(&finalize)
        .unwrap();
    assert_eq!(finalization.snapshot.transaction.state, "applied");
    assert_eq!(finalization.operation.unwrap().id, "wop_tx_apply");
    assert!(finalization.snapshot.active_attempt.is_none());

    let replay = service
        .finalize_workspace_change_transaction(&finalize)
        .unwrap();
    assert_eq!(replay.snapshot.transaction.state, "applied");
    assert_eq!(
        service
            .list_workspace_change_operations(&ListWorkspaceChangeOperations {
                changeset_id: "cs_tx_apply".to_string(),
            })
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn workspace_change_transaction_atomically_settles_bound_proposal() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    put_apply_requested_proposal(&service, "wcp_tx_apply", "cs_tx_proposal");
    let proposal_token = format!("proposal-token-{}", "p".repeat(32));
    service
        .claim_workspace_change_proposal_apply(&ClaimWorkspaceChangeProposalApply {
            proposal_id: "wcp_tx_apply".to_string(),
            attempt_id: "wcpa_tx_apply".to_string(),
            owner_id: "proposal_host".to_string(),
            claim_token: proposal_token.clone(),
            lease_ms: 60_000,
            metadata: None,
        })
        .unwrap();
    let transaction_token = format!("transaction-token-{}", "t".repeat(32));
    service
        .begin_workspace_change_transaction(&BeginWorkspaceChangeTransaction {
            id: "wtx_proposal".to_string(),
            workspace_id: "workspace_claim".to_string(),
            changeset_id: "cs_tx_proposal".to_string(),
            operation: "apply".to_string(),
            undo_source_operation_id: None,
            source_kind: "proposal".to_string(),
            source_id: "wcp_tx_apply".to_string(),
            idempotency_key: "workspace-tx:proposal".to_string(),
            root_identity_sha256: "b".repeat(64),
            proposal: Some(WorkspaceChangeTransactionProposalBinding {
                proposal_id: "wcp_tx_apply".to_string(),
                proposal_attempt_id: "wcpa_tx_apply".to_string(),
                proposal_claim_token: proposal_token,
            }),
            attempt_id: "wtxa_proposal".to_string(),
            owner_id: "proposal_host".to_string(),
            claim_token: transaction_token.clone(),
            lease_ms: 60_000,
        })
        .unwrap();
    service
        .record_workspace_change_transaction_plan(&RecordWorkspaceChangeTransactionPlan {
            transaction_id: "wtx_proposal".to_string(),
            attempt_id: "wtxa_proposal".to_string(),
            claim_token: transaction_token.clone(),
            files: vec![transaction_file_plan(
                0,
                "proposal.txt",
                Some("before"),
                Some("after"),
            )],
        })
        .unwrap();
    service
        .mark_workspace_change_transaction_prepared(&MarkWorkspaceChangeTransactionPrepared {
            transaction_id: "wtx_proposal".to_string(),
            attempt_id: "wtxa_proposal".to_string(),
            claim_token: transaction_token.clone(),
        })
        .unwrap();
    service
        .begin_workspace_change_transaction_commit(&BeginWorkspaceChangeTransactionCommit {
            transaction_id: "wtx_proposal".to_string(),
            attempt_id: "wtxa_proposal".to_string(),
            claim_token: transaction_token.clone(),
        })
        .unwrap();
    service
        .record_workspace_change_transaction_file_committed(
            &RecordWorkspaceChangeTransactionFileCommitted {
                transaction_id: "wtx_proposal".to_string(),
                attempt_id: "wtxa_proposal".to_string(),
                claim_token: transaction_token.clone(),
                ordinal: 0,
            },
        )
        .unwrap();
    let result = service
        .finalize_workspace_change_transaction(&FinalizeWorkspaceChangeTransaction {
            transaction_id: "wtx_proposal".to_string(),
            attempt_id: "wtxa_proposal".to_string(),
            claim_token: transaction_token,
            outcome: "applied".to_string(),
            operation_id: Some("wop_tx_proposal".to_string()),
            receipt: Some(json!({
                "changeSetId": "cs_tx_proposal",
                "status": "applied",
                "files": [],
                "conflicts": []
            })),
            failure: None,
        })
        .unwrap();
    assert_eq!(result.proposal.unwrap().state, "applied");
    let proposal_attempt = result.proposal_attempt.unwrap();
    assert_eq!(proposal_attempt.state, "applied");
    assert_eq!(
        proposal_attempt.workspace_operation_id.as_deref(),
        Some("wop_tx_proposal")
    );
}

#[test]
fn workspace_change_transaction_recovery_fences_old_owner_and_persists_decision() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    put_transaction_changeset(&service, "cs_tx_recovery", "workspace_tx_recovery");
    let old_token = format!("old-transaction-token-{}", "o".repeat(32));
    service
        .begin_workspace_change_transaction(&BeginWorkspaceChangeTransaction {
            id: "wtx_recovery".to_string(),
            workspace_id: "workspace_tx_recovery".to_string(),
            changeset_id: "cs_tx_recovery".to_string(),
            operation: "apply".to_string(),
            undo_source_operation_id: None,
            source_kind: "tool".to_string(),
            source_id: "tool-call-recovery".to_string(),
            idempotency_key: "workspace-tx:recovery".to_string(),
            root_identity_sha256: "c".repeat(64),
            proposal: None,
            attempt_id: "wtxa_old".to_string(),
            owner_id: "old_host".to_string(),
            claim_token: old_token.clone(),
            lease_ms: 60_000,
        })
        .unwrap();
    service
        .record_workspace_change_transaction_plan(&RecordWorkspaceChangeTransactionPlan {
            transaction_id: "wtx_recovery".to_string(),
            attempt_id: "wtxa_old".to_string(),
            claim_token: old_token.clone(),
            files: vec![
                transaction_file_plan(0, "first.txt", Some("one"), Some("ONE")),
                transaction_file_plan(1, "second.txt", Some("two"), Some("TWO")),
            ],
        })
        .unwrap();
    service
        .mark_workspace_change_transaction_prepared(&MarkWorkspaceChangeTransactionPrepared {
            transaction_id: "wtx_recovery".to_string(),
            attempt_id: "wtxa_old".to_string(),
            claim_token: old_token.clone(),
        })
        .unwrap();
    service
        .begin_workspace_change_transaction_commit(&BeginWorkspaceChangeTransactionCommit {
            transaction_id: "wtx_recovery".to_string(),
            attempt_id: "wtxa_old".to_string(),
            claim_token: old_token.clone(),
        })
        .unwrap();
    service
        .record_workspace_change_transaction_file_committed(
            &RecordWorkspaceChangeTransactionFileCommitted {
                transaction_id: "wtx_recovery".to_string(),
                attempt_id: "wtxa_old".to_string(),
                claim_token: old_token.clone(),
                ordinal: 0,
            },
        )
        .unwrap();
    rusqlite::Connection::open(service.db_path())
        .unwrap()
        .execute(
            "UPDATE workspace_change_transaction_attempt SET lease_expires_at = 0 WHERE id = ?",
            ["wtxa_old"],
        )
        .unwrap();

    let recovery_token = format!("recovery-token-{}", "r".repeat(32));
    let recovery = service
        .claim_workspace_change_transaction_recovery(&ClaimWorkspaceChangeTransactionRecovery {
            transaction_id: "wtx_recovery".to_string(),
            attempt_id: "wtxa_recovery".to_string(),
            owner_id: "recovery_host".to_string(),
            claim_token: recovery_token.clone(),
            lease_ms: 60_000,
        })
        .unwrap();
    assert_eq!(recovery.status, "claimed");
    assert!(matches!(
        service.renew_workspace_change_transaction(&RenewWorkspaceChangeTransaction {
            transaction_id: "wtx_recovery".to_string(),
            attempt_id: "wtxa_old".to_string(),
            claim_token: old_token,
            lease_ms: 60_000,
        }),
        Err(SystemServiceError::Conflict(_))
    ));
    let reconciliation = service
        .reconcile_workspace_change_transaction_files(&ReconcileWorkspaceChangeTransactionFiles {
            transaction_id: "wtx_recovery".to_string(),
            attempt_id: "wtxa_recovery".to_string(),
            claim_token: recovery_token.clone(),
            observations: vec![
                WorkspaceChangeTransactionFileObservation {
                    ordinal: 0,
                    current: "after".to_string(),
                },
                WorkspaceChangeTransactionFileObservation {
                    ordinal: 1,
                    current: "before".to_string(),
                },
            ],
        })
        .unwrap();
    assert_eq!(reconciliation.decision, "finish_forward");
    assert_eq!(
        reconciliation
            .snapshot
            .transaction
            .recovery_decision
            .as_deref(),
        Some("finish_forward")
    );
    service
        .record_workspace_change_transaction_file_committed(
            &RecordWorkspaceChangeTransactionFileCommitted {
                transaction_id: "wtx_recovery".to_string(),
                attempt_id: "wtxa_recovery".to_string(),
                claim_token: recovery_token.clone(),
                ordinal: 1,
            },
        )
        .unwrap();
    let finalized = service
        .finalize_workspace_change_transaction(&FinalizeWorkspaceChangeTransaction {
            transaction_id: "wtx_recovery".to_string(),
            attempt_id: "wtxa_recovery".to_string(),
            claim_token: recovery_token,
            outcome: "applied".to_string(),
            operation_id: Some("wop_tx_recovery".to_string()),
            receipt: Some(json!({
                "changeSetId": "cs_tx_recovery",
                "status": "applied",
                "files": [],
                "conflicts": []
            })),
            failure: None,
        })
        .unwrap();
    assert_eq!(finalized.snapshot.transaction.state, "applied");
}

#[test]
fn rejects_invalid_workspace_change_proposal_transitions() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .put_workspace_changeset(&PutWorkspaceChangeSet {
            workspace_id: "workspace_reject".to_string(),
            principal_id: "agent_reject".to_string(),
            changeset: json!({
                "id": "cs_reject",
                "changes": [
                    {
                        "path": "reject.txt",
                        "kind": "create",
                        "targetText": "reject\n"
                    }
                ]
            }),
        })
        .unwrap();
    service
        .put_workspace_change_proposal(&PutWorkspaceChangeProposal {
            id: Some("wcp_reject".to_string()),
            workspace_id: "workspace_reject".to_string(),
            changeset_id: "cs_reject".to_string(),
            principal_id: "agent_reject".to_string(),
            title: None,
            summary: None,
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();

    let error = service
        .record_workspace_change_proposal_operation(&RecordWorkspaceChangeProposalOperation {
            id: None,
            proposal_id: "wcp_reject".to_string(),
            operation: "request_apply".to_string(),
            actor_id: "user_reject".to_string(),
            reason: None,
            metadata: None,
        })
        .unwrap_err();

    assert!(matches!(error, SystemServiceError::Invariant(_)));
}
