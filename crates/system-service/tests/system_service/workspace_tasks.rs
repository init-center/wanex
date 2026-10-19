use super::support::{register_test_connector, test_execution_environment_binding, test_now_ms};
use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::{
    BeginWorkspaceTaskCollection, BeginWorkspaceTaskRun, ClaimWorkspaceTaskContinuation,
    ClaimWorkspaceTaskRecovery, FinalizeWorkspaceTaskCollection, IngestChannelInboundEvent,
    ListWorkspaceTaskAttempts, ListWorkspaceTaskRuns, MarkWorkspaceTaskActive,
    MarkWorkspaceTaskAttention, ProjectChannelInboundEvent, PutWorkspaceChangeProposal,
    PutWorkspaceChangeSet, QueryEvents, SystemService, SystemServiceError,
    WorkspaceTaskRunIdentity,
};

#[test]
fn workspace_task_strategy_and_root_identity_are_immutable() {
    use wanex_system_service::{
        WorkspaceTaskIsolationIdentity, WorkspaceTaskPreparedIsolationIdentity,
        WorkspaceTaskRootIdentity,
    };
    let root = tempdir().unwrap();
    let service = SystemService::open(root.path()).unwrap();
    let request = BeginWorkspaceTaskRun {
        id: "task_identity_contract".into(),
        workspace_id: "workspace_identity".into(),
        principal_id: "principal_identity".into(),
        access: "read_only".into(),
        strategy: "direct".into(),
        root_identity: WorkspaceTaskRootIdentity {
            host_id: "host_identity".into(),
            generation_key: "generation_identity".into(),
            root_id: "root_identity".into(),
            device: "1".into(),
            inode: "2".into(),
        },
        isolation_identity: WorkspaceTaskIsolationIdentity {
            id: "isolation_identity".into(),
            kind: "fixed".into(),
            repository_id: None,
            base_revision: None,
            runtime_ref: None,
        },
        execution_environment: test_execution_environment_binding("identity_contract"),
        job_id: None,
        agent_id: None,
        attempt_id: "attempt_identity".into(),
        owner_id: "owner_identity".into(),
        claim_token: "identity-contract-claim-token-0000000000000000".into(),
        lease_ms: 60_000,
    };
    for change in 0..7 {
        let mut invalid = request.clone();
        match change {
            0 => invalid.access = "writable".into(),
            1 => invalid.strategy = "git_worktree".into(),
            2 => invalid.isolation_identity.repository_id = Some("repo".into()),
            3 => invalid.isolation_identity.base_revision = Some("a".repeat(40)),
            4 => invalid.root_identity.device = "../device".into(),
            5 => invalid.root_identity.host_id = "/host/path".into(),
            _ => invalid.isolation_identity.kind = "git_worktree".into(),
        }
        assert!(matches!(
            service.begin_workspace_task_run(&invalid),
            Err(SystemServiceError::InvalidInput(_))
        ));
        assert!(service
            .get_workspace_task_run(&request.id)
            .unwrap()
            .is_none());
    }
    service.begin_workspace_task_run(&request).unwrap();
    for change in 0..7 {
        let mut changed = request.clone();
        match change {
            0 => changed.root_identity.host_id = "another_host".into(),
            1 => changed.root_identity.generation_key = "another_generation".into(),
            2 => changed.root_identity.root_id = "another_root".into(),
            3 => changed.root_identity.device = "3".into(),
            4 => changed.root_identity.inode = "4".into(),
            5 => changed.isolation_identity.id = "another_isolation".into(),
            _ => {
                changed.strategy = "git_worktree".into();
                changed.access = "writable".into();
                changed.isolation_identity.kind = "git_worktree".into();
                changed.isolation_identity.repository_id = Some("repo".into());
            }
        }
        assert!(matches!(
            service.begin_workspace_task_run(&changed),
            Err(SystemServiceError::Conflict(_))
        ));
    }
    let mut active = MarkWorkspaceTaskActive {
        run_id: request.id.clone(),
        attempt_id: request.attempt_id.clone(),
        claim_token: request.claim_token.clone(),
        prepared_isolation: Some(WorkspaceTaskPreparedIsolationIdentity {
            base_revision: "a".repeat(40),
            runtime_ref: "wanex/runtime/test".into(),
        }),
    };
    assert!(matches!(
        service.mark_workspace_task_active(&active),
        Err(SystemServiceError::InvalidInput(_))
    ));
    active.prepared_isolation = None;
    service.mark_workspace_task_active(&active).unwrap();
    let reopened = SystemService::open(root.path()).unwrap();
    let run = reopened
        .get_workspace_task_run(&request.id)
        .unwrap()
        .unwrap()
        .run;
    assert_eq!(run.root_identity, request.root_identity);
    assert_eq!(run.isolation_identity, request.isolation_identity);
    let json = serde_json::to_value(&run).unwrap();
    for removed in [
        "repository_id",
        "isolation_id",
        "base_revision",
        "runtime_ref",
    ] {
        assert!(json.get(removed).is_none());
    }
}

#[test]
fn workspace_task_run_atomically_projects_and_survives_reopen() {
    let root = tempdir().unwrap();
    let service = SystemService::open(root.path()).unwrap();
    let token = "task-execution-token-00000000000000000000000000000000".to_string();
    let identity = WorkspaceTaskRunIdentity {
        run_id: "wtsk_atomic".to_string(),
        attempt_id: "wtat_atomic".to_string(),
        claim_token: token.clone(),
    };
    let execution_environment = test_execution_environment_binding("task_atomic");
    let claim = service
        .begin_workspace_task_run(&BeginWorkspaceTaskRun {
            id: identity.run_id.clone(),
            workspace_id: "workspace_task_atomic".to_string(),
            principal_id: "agent_task_atomic".to_string(),
            access: "writable".to_string(),
            strategy: "git_worktree".to_string(),
            root_identity: wanex_system_service::WorkspaceTaskRootIdentity {
                host_id: "host_task_test".into(),
                generation_key: "generation_task_test".into(),
                root_id: "root_task_test".into(),
                device: "1".into(),
                inode: "2".into(),
            },
            isolation_identity: wanex_system_service::WorkspaceTaskIsolationIdentity {
                id: "wiso_task_atomic".to_string(),
                kind: "git_worktree".into(),
                repository_id: Some("repo_task_atomic".to_string()),
                base_revision: None,
                runtime_ref: None,
            },
            execution_environment: execution_environment.clone(),
            job_id: Some("job_task_atomic".to_string()),
            agent_id: Some("agent_task_atomic_worker".to_string()),
            attempt_id: identity.attempt_id.clone(),
            owner_id: "host_task_atomic".to_string(),
            claim_token: token,
            lease_ms: 60_000,
        })
        .unwrap();
    assert_eq!(claim.status, "claimed");
    assert_eq!(claim.snapshot.run.state, "preparing");
    assert!(!serde_json::to_string(&claim).unwrap().contains("token"));

    let exact_replay = service
        .begin_workspace_task_run(&BeginWorkspaceTaskRun {
            id: identity.run_id.clone(),
            workspace_id: "workspace_task_atomic".to_string(),
            principal_id: "agent_task_atomic".to_string(),
            access: "writable".to_string(),
            strategy: "git_worktree".to_string(),
            root_identity: wanex_system_service::WorkspaceTaskRootIdentity {
                host_id: "host_task_test".into(),
                generation_key: "generation_task_test".into(),
                root_id: "root_task_test".into(),
                device: "1".into(),
                inode: "2".into(),
            },
            isolation_identity: wanex_system_service::WorkspaceTaskIsolationIdentity {
                id: "wiso_task_atomic".to_string(),
                kind: "git_worktree".into(),
                repository_id: Some("repo_task_atomic".to_string()),
                base_revision: None,
                runtime_ref: None,
            },
            execution_environment: execution_environment.clone(),
            job_id: Some("job_task_atomic".to_string()),
            agent_id: Some("agent_task_atomic_worker".to_string()),
            attempt_id: identity.attempt_id.clone(),
            owner_id: "host_task_atomic".to_string(),
            claim_token: identity.claim_token.clone(),
            lease_ms: 60_000,
        })
        .unwrap();
    assert_eq!(exact_replay.status, "claimed");
    let mut changed_environment = execution_environment.clone();
    changed_environment["providerRevision"] = json!("2");
    assert!(matches!(
        service.begin_workspace_task_run(&BeginWorkspaceTaskRun {
            id: identity.run_id.clone(),
            workspace_id: "workspace_task_atomic".to_string(),
            principal_id: "agent_task_atomic".to_string(),
            access: "writable".to_string(),
            strategy: "git_worktree".to_string(),
            root_identity: wanex_system_service::WorkspaceTaskRootIdentity {
                host_id: "host_task_test".into(),
                generation_key: "generation_task_test".into(),
                root_id: "root_task_test".into(),
                device: "1".into(),
                inode: "2".into()
            },
            isolation_identity: wanex_system_service::WorkspaceTaskIsolationIdentity {
                id: "wiso_task_atomic".to_string(),
                kind: "git_worktree".into(),
                repository_id: Some("repo_task_atomic".to_string()),
                base_revision: None,
                runtime_ref: None
            },
            execution_environment: changed_environment,
            job_id: Some("job_task_atomic".to_string()),
            agent_id: Some("agent_task_atomic_worker".to_string()),
            attempt_id: identity.attempt_id.clone(),
            owner_id: "host_task_atomic".to_string(),
            claim_token: identity.claim_token.clone(),
            lease_ms: 60_000,
        }),
        Err(SystemServiceError::Conflict(_))
    ));
    assert!(matches!(
        service.begin_workspace_task_run(&BeginWorkspaceTaskRun {
            id: identity.run_id.clone(),
            workspace_id: "workspace_task_changed".to_string(),
            principal_id: "agent_task_atomic".to_string(),
            access: "writable".to_string(),
            strategy: "git_worktree".to_string(),
            root_identity: wanex_system_service::WorkspaceTaskRootIdentity {
                host_id: "host_task_test".into(),
                generation_key: "generation_task_test".into(),
                root_id: "root_task_test".into(),
                device: "1".into(),
                inode: "2".into()
            },
            isolation_identity: wanex_system_service::WorkspaceTaskIsolationIdentity {
                id: "wiso_task_atomic".to_string(),
                kind: "git_worktree".into(),
                repository_id: Some("repo_task_atomic".to_string()),
                base_revision: None,
                runtime_ref: None
            },
            execution_environment: execution_environment.clone(),
            job_id: Some("job_task_changed".to_string()),
            agent_id: Some("agent_task_atomic_worker".to_string()),
            attempt_id: identity.attempt_id.clone(),
            owner_id: "host_task_atomic".to_string(),
            claim_token: identity.claim_token.clone(),
            lease_ms: 60_000,
        }),
        Err(SystemServiceError::Conflict(_))
    ));
    assert!(matches!(
        service.begin_workspace_task_run(&BeginWorkspaceTaskRun {
            id: identity.run_id.clone(),
            workspace_id: "workspace_task_atomic".to_string(),
            principal_id: "agent_task_atomic".to_string(),
            access: "writable".to_string(),
            strategy: "git_worktree".to_string(),
            root_identity: wanex_system_service::WorkspaceTaskRootIdentity {
                host_id: "host_task_test".into(),
                generation_key: "generation_task_test".into(),
                root_id: "root_task_test".into(),
                device: "1".into(),
                inode: "2".into()
            },
            isolation_identity: wanex_system_service::WorkspaceTaskIsolationIdentity {
                id: "wiso_task_atomic".to_string(),
                kind: "git_worktree".into(),
                repository_id: Some("repo_task_atomic".to_string()),
                base_revision: None,
                runtime_ref: None
            },
            execution_environment,
            job_id: Some("job_task_atomic".to_string()),
            agent_id: Some("agent_task_atomic_worker".to_string()),
            attempt_id: identity.attempt_id.clone(),
            owner_id: "host_task_changed".to_string(),
            claim_token: "task-changed-token-000000000000000000000000000000000".to_string(),
            lease_ms: 60_000,
        }),
        Err(SystemServiceError::Conflict(_))
    ));

    let base_revision = "a".repeat(40);
    service
        .mark_workspace_task_active(&MarkWorkspaceTaskActive {
            run_id: identity.run_id.clone(),
            attempt_id: identity.attempt_id.clone(),
            claim_token: identity.claim_token.clone(),
            prepared_isolation: Some(
                wanex_system_service::WorkspaceTaskPreparedIsolationIdentity {
                    base_revision: base_revision.clone(),
                    runtime_ref: "refs/heads/wanex/task-atomic".to_string(),
                },
            ),
        })
        .unwrap();
    let collection = BeginWorkspaceTaskCollection {
        run_id: identity.run_id.clone(),
        attempt_id: identity.attempt_id.clone(),
        claim_token: identity.claim_token.clone(),
        execution_outcome: "completed".to_string(),
        summary: Some("created task output".to_string()),
        resource_ids: vec!["res_task_log".to_string()],
        failure: None,
    };
    service
        .begin_workspace_task_collection(&collection)
        .unwrap();
    assert_eq!(
        service
            .begin_workspace_task_collection(&collection)
            .unwrap()
            .run
            .state,
        "collecting"
    );
    let mut changed_collection = collection.clone();
    changed_collection.summary = Some("changed evidence".to_string());
    assert!(matches!(
        service.begin_workspace_task_collection(&changed_collection),
        Err(SystemServiceError::Conflict(_))
    ));
    let finalization = FinalizeWorkspaceTaskCollection {
        run_id: identity.run_id.clone(),
        attempt_id: identity.attempt_id.clone(),
        claim_token: identity.claim_token.clone(),
        outcome: "proposed".to_string(),
        changeset: Some(json!({
            "id": "wcs_task_atomic",
            "baseRevision": base_revision,
            "changes": [{
                "path": "src/task.ts",
                "kind": "create",
                "targetText": "export const task = true\n"
            }]
        })),
        proposal_id: Some("wcp_task_atomic".to_string()),
        title: Some("Task output".to_string()),
        proposal_metadata: Some(json!({ "incomplete": false })),
    };
    let proposed = service
        .finalize_workspace_task_collection(&finalization)
        .unwrap();
    assert_eq!(proposed.run.state, "proposed");
    assert_eq!(
        proposed.run.changeset_id.as_deref(),
        Some("wcs_task_atomic")
    );
    assert_eq!(proposed.run.proposal_id.as_deref(), Some("wcp_task_atomic"));
    assert!(service
        .get_workspace_changeset("wcs_task_atomic")
        .unwrap()
        .is_some());
    assert!(service
        .get_workspace_change_proposal("wcp_task_atomic")
        .unwrap()
        .is_some());
    assert_eq!(
        service
            .finalize_workspace_task_collection(&finalization)
            .unwrap()
            .run
            .proposal_id
            .as_deref(),
        Some("wcp_task_atomic")
    );
    let mut changed_finalization = finalization.clone();
    changed_finalization.proposal_metadata = Some(json!({ "incomplete": true }));
    assert!(matches!(
        service.finalize_workspace_task_collection(&changed_finalization),
        Err(SystemServiceError::Conflict(_))
    ));

    service.begin_workspace_task_release(&identity).unwrap();
    service.finalize_workspace_task_release(&identity).unwrap();
    assert_eq!(
        service
            .finalize_workspace_task_release(&identity)
            .unwrap()
            .run
            .state,
        "released"
    );
    drop(service);

    let reopened = SystemService::open(root.path()).unwrap();
    let restored = reopened
        .get_workspace_task_run("wtsk_atomic")
        .unwrap()
        .unwrap();
    assert_eq!(restored.run.state, "released");
    assert_eq!(restored.run.outcome.as_deref(), Some("proposed"));
    assert_eq!(restored.run.job_id.as_deref(), Some("job_task_atomic"));
    assert_eq!(
        restored.run.agent_id.as_deref(),
        Some("agent_task_atomic_worker")
    );
    assert!(restored.active_attempt.is_none());
    let attempts = reopened
        .list_workspace_task_attempts(&ListWorkspaceTaskAttempts {
            run_id: "wtsk_atomic".to_string(),
            limit: None,
        })
        .unwrap();
    assert_eq!(attempts.len(), 1);
    assert_eq!(attempts[0].state, "completed");
    let serialized = serde_json::to_string(&restored).unwrap();
    assert!(!serialized.contains(root.path().to_string_lossy().as_ref()));
    assert!(!serialized.contains("task-execution-token"));
    let events = reopened
        .query_events(QueryEvents {
            source_message_ids: None,
            event_type: None,
            session_id: None,
            plan_proposal_id: None,
            objective_id: None,
            after_occurred_at: None,
            after_event_id: None,
            limit: Some(100),
        })
        .unwrap();
    let serialized_events = serde_json::to_string(&events).unwrap();
    assert!(!serialized_events.contains(root.path().to_string_lossy().as_ref()));
    assert!(!serialized_events.contains(&identity.claim_token));
    assert!(!serialized_events.contains("src/task.ts"));
}

#[test]
fn workspace_task_recovery_fences_expired_owner_and_lists_due_run() {
    let root = tempdir().unwrap();
    let service = SystemService::open(root.path()).unwrap();
    let old_token = "task-old-owner-token-0000000000000000000000000000000".to_string();
    service
        .begin_workspace_task_run(&BeginWorkspaceTaskRun {
            id: "wtsk_recovery".to_string(),
            workspace_id: "workspace_task_recovery".to_string(),
            principal_id: "agent_task_recovery".to_string(),
            access: "writable".to_string(),
            strategy: "git_worktree".to_string(),
            root_identity: wanex_system_service::WorkspaceTaskRootIdentity {
                host_id: "host_task_test".into(),
                generation_key: "generation_task_test".into(),
                root_id: "root_task_test".into(),
                device: "1".into(),
                inode: "2".into(),
            },
            isolation_identity: wanex_system_service::WorkspaceTaskIsolationIdentity {
                id: "wiso_task_recovery".to_string(),
                kind: "git_worktree".into(),
                repository_id: Some("repo_task_recovery".to_string()),
                base_revision: None,
                runtime_ref: None,
            },
            execution_environment: test_execution_environment_binding("task_recovery"),
            job_id: None,
            agent_id: None,
            attempt_id: "wtat_old".to_string(),
            owner_id: "host_old".to_string(),
            claim_token: old_token.clone(),
            lease_ms: 60_000,
        })
        .unwrap();
    let conn = rusqlite::Connection::open(service.db_path()).unwrap();
    conn.execute(
        "UPDATE workspace_task_attempt SET lease_expires_at = 0 WHERE id = ?",
        ["wtat_old"],
    )
    .unwrap();
    let due = service
        .list_workspace_task_runs(&ListWorkspaceTaskRuns {
            root_identity: None,
            run_ids: None,
            workspace_id: Some("workspace_task_recovery".to_string()),
            root_id: Some("root_task_test".into()),
            strategy: None,
            state: Some("preparing".to_string()),
            lease_expires_before: Some(test_now_ms()),
            limit: None,
        })
        .unwrap();
    assert_eq!(due.len(), 1);
    let exact = service
        .list_workspace_task_runs(&ListWorkspaceTaskRuns {
            root_identity: None,
            run_ids: Some(vec![
                "wtsk_recovery".to_string(),
                "wtsk_recovery_missing".to_string(),
            ]),
            workspace_id: Some("workspace_task_recovery".to_string()),
            root_id: Some("root_task_test".into()),
            strategy: None,
            state: None,
            lease_expires_before: None,
            limit: None,
        })
        .unwrap();
    assert_eq!(
        exact
            .iter()
            .map(|snapshot| snapshot.run.id.as_str())
            .collect::<Vec<_>>(),
        vec!["wtsk_recovery"]
    );
    assert!(matches!(
        service.list_workspace_task_runs(&ListWorkspaceTaskRuns {
            root_identity: None,
            run_ids: Some(vec!["wtsk_recovery".to_string()]),
            workspace_id: None,
            root_id: Some("root_task_test".into()),
            strategy: None,
            state: None,
            lease_expires_before: Some(test_now_ms()),
            limit: None,
        }),
        Err(SystemServiceError::InvalidInput(_))
    ));
    let other_root = service
        .list_workspace_task_runs(&ListWorkspaceTaskRuns {
            root_identity: None,
            run_ids: None,
            workspace_id: Some("workspace_task_recovery".to_string()),
            root_id: Some("different_root".into()),
            strategy: None,
            state: Some("preparing".to_string()),
            lease_expires_before: Some(test_now_ms()),
            limit: None,
        })
        .unwrap();
    assert!(other_root.is_empty());

    let recovery_token = "task-recovery-token-00000000000000000000000000000000".to_string();
    let claimed = service
        .claim_workspace_task_recovery(&ClaimWorkspaceTaskRecovery {
            run_id: "wtsk_recovery".to_string(),
            attempt_id: "wtat_recovery".to_string(),
            owner_id: "host_recovery".to_string(),
            claim_token: recovery_token.clone(),
            lease_ms: 60_000,
        })
        .unwrap();
    assert_eq!(claimed.status, "claimed");
    assert_eq!(claimed.snapshot.active_attempt.unwrap().kind, "recovery");
    assert!(matches!(
        service.mark_workspace_task_active(&MarkWorkspaceTaskActive {
            run_id: "wtsk_recovery".to_string(),
            attempt_id: "wtat_old".to_string(),
            claim_token: old_token,
            prepared_isolation: Some(
                wanex_system_service::WorkspaceTaskPreparedIsolationIdentity {
                    base_revision: "b".repeat(40),
                    runtime_ref: "refs/heads/wanex/stale".to_string()
                }
            ),
        }),
        Err(SystemServiceError::Conflict(_))
    ));
    let active = service
        .mark_workspace_task_active(&MarkWorkspaceTaskActive {
            run_id: "wtsk_recovery".to_string(),
            attempt_id: "wtat_recovery".to_string(),
            claim_token: recovery_token,
            prepared_isolation: Some(
                wanex_system_service::WorkspaceTaskPreparedIsolationIdentity {
                    base_revision: "b".repeat(40),
                    runtime_ref: "refs/heads/wanex/recovered".to_string(),
                },
            ),
        })
        .unwrap();
    assert_eq!(active.run.state, "active");
    let attempts = service
        .list_workspace_task_attempts(&ListWorkspaceTaskAttempts {
            run_id: "wtsk_recovery".to_string(),
            limit: None,
        })
        .unwrap();
    assert_eq!(attempts.len(), 2);
    assert_eq!(attempts[0].state, "expired");
    assert_eq!(attempts[1].state, "active");
}

#[test]
fn workspace_task_continuation_reactivates_attention_without_changing_isolation() {
    let root = tempdir().unwrap();
    let service = SystemService::open(root.path()).unwrap();
    let execution_environment = test_execution_environment_binding("task_continuation");
    let original_token = "task-continuation-original-token-000000000000000000000".to_string();
    let original = WorkspaceTaskRunIdentity {
        run_id: "wtsk_continuation".to_string(),
        attempt_id: "wtat_continuation_original".to_string(),
        claim_token: original_token.clone(),
    };
    service
        .begin_workspace_task_run(&BeginWorkspaceTaskRun {
            id: original.run_id.clone(),
            workspace_id: "workspace_task_continuation".to_string(),
            principal_id: "agent_task_continuation".to_string(),
            access: "writable".to_string(),
            strategy: "git_worktree".to_string(),
            root_identity: wanex_system_service::WorkspaceTaskRootIdentity {
                host_id: "host_task_test".into(),
                generation_key: "generation_task_test".into(),
                root_id: "root_task_test".into(),
                device: "1".into(),
                inode: "2".into(),
            },
            isolation_identity: wanex_system_service::WorkspaceTaskIsolationIdentity {
                id: "wiso_task_continuation".to_string(),
                kind: "git_worktree".into(),
                repository_id: Some("repo_task_continuation".to_string()),
                base_revision: None,
                runtime_ref: None,
            },
            execution_environment: execution_environment.clone(),
            job_id: Some("job_task_continuation".to_string()),
            agent_id: Some("agent_task_continuation_worker".to_string()),
            attempt_id: original.attempt_id.clone(),
            owner_id: "host_task_continuation_original".to_string(),
            claim_token: original.claim_token.clone(),
            lease_ms: 60_000,
        })
        .unwrap();
    let base_revision = "d".repeat(40);
    service
        .mark_workspace_task_active(&MarkWorkspaceTaskActive {
            run_id: original.run_id.clone(),
            attempt_id: original.attempt_id.clone(),
            claim_token: original.claim_token.clone(),
            prepared_isolation: Some(
                wanex_system_service::WorkspaceTaskPreparedIsolationIdentity {
                    base_revision: base_revision.clone(),
                    runtime_ref: "refs/heads/wanex/task-continuation".to_string(),
                },
            ),
        })
        .unwrap();
    service
        .mark_workspace_task_attention(&MarkWorkspaceTaskAttention {
            run_id: original.run_id.clone(),
            attempt_id: original.attempt_id.clone(),
            claim_token: original.claim_token.clone(),
            failure: json!({
                "type": "workspace_task.recovery_required",
                "message": "tool result was not observed"
            }),
        })
        .unwrap();

    let ordinary_begin = service
        .begin_workspace_task_run(&BeginWorkspaceTaskRun {
            id: original.run_id.clone(),
            workspace_id: "workspace_task_continuation".to_string(),
            principal_id: "agent_task_continuation".to_string(),
            access: "writable".to_string(),
            strategy: "git_worktree".to_string(),
            root_identity: wanex_system_service::WorkspaceTaskRootIdentity {
                host_id: "host_task_test".into(),
                generation_key: "generation_task_test".into(),
                root_id: "root_task_test".into(),
                device: "1".into(),
                inode: "2".into(),
            },
            isolation_identity: wanex_system_service::WorkspaceTaskIsolationIdentity {
                id: "wiso_task_continuation".to_string(),
                kind: "git_worktree".into(),
                repository_id: Some("repo_task_continuation".to_string()),
                base_revision: None,
                runtime_ref: None,
            },
            execution_environment: execution_environment.clone(),
            job_id: Some("job_task_continuation".to_string()),
            agent_id: Some("agent_task_continuation_worker".to_string()),
            attempt_id: original.attempt_id.clone(),
            owner_id: "host_task_continuation_original".to_string(),
            claim_token: original.claim_token.clone(),
            lease_ms: 60_000,
        })
        .unwrap();
    assert_eq!(ordinary_begin.status, "busy");
    assert_eq!(ordinary_begin.snapshot.run.state, "attention");

    let mut changed_environment = execution_environment.clone();
    changed_environment["providerRevision"] = json!("changed");
    assert!(matches!(
        service.claim_workspace_task_continuation(&ClaimWorkspaceTaskContinuation {
            run_id: original.run_id.clone(),
            attempt_id: "wtat_continuation_changed".to_string(),
            owner_id: "host_task_continuation".to_string(),
            claim_token: "task-continuation-changed-token-000000000000000000000".to_string(),
            lease_ms: 60_000,
            execution_environment: changed_environment,
        }),
        Err(SystemServiceError::Conflict(_))
    ));

    let continuation_token =
        "task-continuation-new-token-000000000000000000000000000000".to_string();
    let continuation = ClaimWorkspaceTaskContinuation {
        run_id: original.run_id.clone(),
        attempt_id: "wtat_continuation_new".to_string(),
        owner_id: "host_task_continuation".to_string(),
        claim_token: continuation_token.clone(),
        lease_ms: 60_000,
        execution_environment: execution_environment.clone(),
    };
    let claimed = service
        .claim_workspace_task_continuation(&continuation)
        .unwrap();
    assert_eq!(claimed.status, "claimed");
    assert_eq!(claimed.snapshot.run.state, "active");
    assert_eq!(
        claimed.snapshot.run.isolation_identity.id,
        "wiso_task_continuation"
    );
    assert_eq!(
        claimed
            .snapshot
            .run
            .isolation_identity
            .base_revision
            .as_deref(),
        Some(base_revision.as_str())
    );
    assert_eq!(
        claimed
            .snapshot
            .run
            .isolation_identity
            .runtime_ref
            .as_deref(),
        Some("refs/heads/wanex/task-continuation")
    );
    assert!(claimed.snapshot.run.failure.is_none());
    assert!(claimed.snapshot.run.finished_at.is_none());
    assert_eq!(
        claimed.snapshot.active_attempt.as_ref().unwrap().kind,
        "continuation"
    );

    let replay = service
        .claim_workspace_task_continuation(&continuation)
        .unwrap();
    assert_eq!(replay.status, "claimed");
    assert_eq!(
        replay.snapshot.active_attempt.unwrap().id,
        "wtat_continuation_new"
    );
    let attempts = service
        .list_workspace_task_attempts(&ListWorkspaceTaskAttempts {
            run_id: original.run_id,
            limit: None,
        })
        .unwrap();
    assert_eq!(attempts.len(), 2);
    assert_eq!(attempts[0].state, "failed");
    assert_eq!(attempts[0].kind, "execution");
    assert_eq!(attempts[1].state, "active");
    assert_eq!(attempts[1].kind, "continuation");
    assert!(serde_json::to_string(&claimed)
        .unwrap()
        .contains("wiso_task_continuation"));
    assert!(!serde_json::to_string(&claimed)
        .unwrap()
        .contains(&continuation_token));
}

#[test]
fn workspace_task_continuation_requires_preparation_before_activation() {
    let root = tempdir().unwrap();
    let service = SystemService::open(root.path()).unwrap();
    let execution_environment = test_execution_environment_binding("task_identity_recovery");
    let original_token = "task-identity-original-token-000000000000000000000000".to_string();
    let original = WorkspaceTaskRunIdentity {
        run_id: "wtsk_identity_recovery".to_string(),
        attempt_id: "wtat_identity_recovery_original".to_string(),
        claim_token: original_token.clone(),
    };
    service
        .begin_workspace_task_run(&BeginWorkspaceTaskRun {
            id: original.run_id.clone(),
            workspace_id: "workspace_task_identity_recovery".to_string(),
            principal_id: "agent_task_identity_recovery".to_string(),
            access: "writable".to_string(),
            strategy: "git_worktree".to_string(),
            root_identity: wanex_system_service::WorkspaceTaskRootIdentity {
                host_id: "host_task_test".into(),
                generation_key: "generation_task_test".into(),
                root_id: "root_task_test".into(),
                device: "1".into(),
                inode: "2".into(),
            },
            isolation_identity: wanex_system_service::WorkspaceTaskIsolationIdentity {
                id: "wiso_task_identity_recovery".to_string(),
                kind: "git_worktree".into(),
                repository_id: Some("repo_task_identity_recovery".to_string()),
                base_revision: None,
                runtime_ref: None,
            },
            execution_environment: execution_environment.clone(),
            job_id: None,
            agent_id: None,
            attempt_id: original.attempt_id.clone(),
            owner_id: "host_task_identity_original".to_string(),
            claim_token: original.claim_token.clone(),
            lease_ms: 60_000,
        })
        .unwrap();
    service
        .mark_workspace_task_attention(&MarkWorkspaceTaskAttention {
            run_id: original.run_id.clone(),
            attempt_id: original.attempt_id,
            claim_token: original.claim_token,
            failure: json!({
                "type": "workspace_task.recovery_required",
                "message": "owner lost before worktree identity was recorded"
            }),
        })
        .unwrap();

    let continuation_token =
        "task-identity-continuation-token-000000000000000000000000000".to_string();
    let continuation = ClaimWorkspaceTaskContinuation {
        run_id: original.run_id.clone(),
        attempt_id: "wtat_identity_recovery_continuation".to_string(),
        owner_id: "host_task_identity_continuation".to_string(),
        claim_token: continuation_token,
        lease_ms: 60_000,
        execution_environment,
    };
    let claimed = service
        .claim_workspace_task_continuation(&continuation)
        .unwrap();
    assert_eq!(claimed.snapshot.run.state, "preparing");
    assert!(claimed
        .snapshot
        .run
        .isolation_identity
        .base_revision
        .is_none());
    assert!(claimed
        .snapshot
        .run
        .isolation_identity
        .runtime_ref
        .is_none());

    let base_revision = "e".repeat(40);
    let runtime_ref = "refs/heads/wanex/task-identity-recovery".to_string();
    let active = MarkWorkspaceTaskActive {
        run_id: continuation.run_id.clone(),
        attempt_id: continuation.attempt_id.clone(),
        claim_token: continuation.claim_token.clone(),
        prepared_isolation: Some(
            wanex_system_service::WorkspaceTaskPreparedIsolationIdentity {
                base_revision: base_revision.clone(),
                runtime_ref: runtime_ref.clone(),
            },
        ),
    };
    let recorded = service.mark_workspace_task_active(&active).unwrap();
    assert_eq!(recorded.run.state, "active");
    assert_eq!(
        recorded.run.isolation_identity.base_revision.as_deref(),
        Some(base_revision.as_str())
    );
    assert_eq!(
        recorded.run.isolation_identity.runtime_ref.as_deref(),
        Some(runtime_ref.as_str())
    );

    let replay = service.mark_workspace_task_active(&active).unwrap();
    assert_eq!(
        replay.run.isolation_identity.base_revision.as_deref(),
        Some(base_revision.as_str())
    );
    assert_eq!(
        replay.run.isolation_identity.runtime_ref.as_deref(),
        Some(runtime_ref.as_str())
    );

    let mut changed = active.clone();
    changed.prepared_isolation.as_mut().unwrap().runtime_ref =
        "refs/heads/wanex/forged-identity".to_string();
    assert!(matches!(
        service.mark_workspace_task_active(&changed),
        Err(SystemServiceError::Conflict(_))
    ));
}

#[test]
fn workspace_task_proposal_conflict_rolls_back_changeset_and_run_linkage() {
    let root = tempdir().unwrap();
    let service = SystemService::open(root.path()).unwrap();
    service
        .put_workspace_changeset(&PutWorkspaceChangeSet {
            workspace_id: "workspace_existing".to_string(),
            principal_id: "agent_existing".to_string(),
            changeset: json!({
                "id": "wcs_existing",
                "changes": [{
                    "path": "existing.txt",
                    "kind": "create",
                    "targetText": "existing\n"
                }]
            }),
        })
        .unwrap();
    service
        .put_workspace_change_proposal(&PutWorkspaceChangeProposal {
            id: Some("wcp_conflict".to_string()),
            workspace_id: "workspace_existing".to_string(),
            changeset_id: "wcs_existing".to_string(),
            principal_id: "agent_existing".to_string(),
            title: None,
            summary: None,
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();

    let token = "task-conflict-token-00000000000000000000000000000000".to_string();
    let identity = WorkspaceTaskRunIdentity {
        run_id: "wtsk_atomic_conflict".to_string(),
        attempt_id: "wtat_atomic_conflict".to_string(),
        claim_token: token.clone(),
    };
    service
        .begin_workspace_task_run(&BeginWorkspaceTaskRun {
            id: identity.run_id.clone(),
            workspace_id: "workspace_task_conflict".to_string(),
            principal_id: "agent_task_conflict".to_string(),
            access: "writable".to_string(),
            strategy: "git_worktree".to_string(),
            root_identity: wanex_system_service::WorkspaceTaskRootIdentity {
                host_id: "host_task_test".into(),
                generation_key: "generation_task_test".into(),
                root_id: "root_task_test".into(),
                device: "1".into(),
                inode: "2".into(),
            },
            isolation_identity: wanex_system_service::WorkspaceTaskIsolationIdentity {
                id: "wiso_task_conflict".to_string(),
                kind: "git_worktree".into(),
                repository_id: Some("repo_task_conflict".to_string()),
                base_revision: None,
                runtime_ref: None,
            },
            execution_environment: test_execution_environment_binding("task_conflict"),
            job_id: None,
            agent_id: None,
            attempt_id: identity.attempt_id.clone(),
            owner_id: "host_task_conflict".to_string(),
            claim_token: token,
            lease_ms: 60_000,
        })
        .unwrap();
    let base_revision = "d".repeat(40);
    service
        .mark_workspace_task_active(&MarkWorkspaceTaskActive {
            run_id: identity.run_id.clone(),
            attempt_id: identity.attempt_id.clone(),
            claim_token: identity.claim_token.clone(),
            prepared_isolation: Some(
                wanex_system_service::WorkspaceTaskPreparedIsolationIdentity {
                    base_revision: base_revision.clone(),
                    runtime_ref: "refs/heads/wanex/task-conflict".to_string(),
                },
            ),
        })
        .unwrap();
    service
        .begin_workspace_task_collection(&BeginWorkspaceTaskCollection {
            run_id: identity.run_id.clone(),
            attempt_id: identity.attempt_id.clone(),
            claim_token: identity.claim_token.clone(),
            execution_outcome: "completed".to_string(),
            summary: None,
            resource_ids: vec![],
            failure: None,
        })
        .unwrap();
    assert!(service
        .finalize_workspace_task_collection(&FinalizeWorkspaceTaskCollection {
            run_id: identity.run_id.clone(),
            attempt_id: identity.attempt_id,
            claim_token: identity.claim_token,
            outcome: "proposed".to_string(),
            changeset: Some(json!({
                "id": "wcs_should_rollback",
                "baseRevision": base_revision,
                "changes": [{
                    "path": "task.txt",
                    "kind": "create",
                    "targetText": "task\n"
                }]
            })),
            proposal_id: Some("wcp_conflict".to_string()),
            title: None,
            proposal_metadata: None,
        })
        .is_err());
    assert!(service
        .get_workspace_changeset("wcs_should_rollback")
        .unwrap()
        .is_none());
    let run = service
        .get_workspace_task_run("wtsk_atomic_conflict")
        .unwrap()
        .unwrap();
    assert_eq!(run.run.state, "collecting");
    assert!(run.run.changeset_id.is_none());
    assert!(run.run.proposal_id.is_none());
}

#[test]
fn workspace_task_projection_rejects_incomplete_and_removed_policy_fields() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    register_test_connector(
        &service,
        "connector.workspace-policy",
        &["channel.connect", "channel.receive", "channel.deliver"],
    );
    let cases = [
        (
            "missing-access",
            json!({
                "kind": "workspace.task",
                "handlerId": "coding.default",
                "principalId": "principal_projection",
                "input": null
            }),
            "access",
        ),
        (
            "missing-input",
            json!({
                "kind": "workspace.task",
                "handlerId": "coding.default",
                "principalId": "principal_projection",
                "access": "read_only",
                "strategy": "direct"
            }),
            "input",
        ),
        (
            "invalid-access",
            json!({
                "kind": "workspace.task",
                "handlerId": "coding.default",
                "principalId": "principal_projection",
                "access": "fixed",
                "input": null
            }),
            "access must be read_only or writable",
        ),
        (
            "keep-lease",
            json!({
                "kind": "workspace.task",
                "handlerId": "coding.default",
                "principalId": "principal_projection",
                "access": "writable",
                "strategy": "git_worktree",
                "input": null,
                "keepLease": true
            }),
            "unsupported field: keepLease",
        ),
        (
            "isolation",
            json!({
                "kind": "workspace.task",
                "handlerId": "coding.default",
                "principalId": "principal_projection",
                "access": "writable",
                "strategy": "git_worktree",
                "input": null,
                "isolation": { "rootDir": "/tmp/untrusted" }
            }),
            "unsupported field: isolation",
        ),
        (
            "metadata",
            json!({
                "kind": "workspace.task",
                "handlerId": "coding.default",
                "principalId": "principal_projection",
                "access": "writable",
                "strategy": "git_worktree",
                "input": null,
                "metadata": { "rootDir": "/tmp/untrusted" }
            }),
            "unsupported field: metadata",
        ),
    ];

    for (label, target, expected) in cases {
        let inbound = service
            .ingest_channel_inbound_event(&IngestChannelInboundEvent {
                id: Some(format!("chin_workspace_policy_{label}")),
                connector_id: "connector.workspace-policy".to_string(),
                channel_kind: "test".to_string(),
                channel_id: "workspace-policy".to_string(),
                external_event_id: format!("workspace-policy-{label}"),
                external_thread_id: None,
                sender_external_identity_id: "workspace_policy_user".to_string(),
                principal_id: Some("principal_projection".to_string()),
                payload: json!({ "label": label }),
                metadata: None,
                received_at: None,
                idempotency_key: Some(format!("workspace-policy-{label}")),
            })
            .unwrap();
        let error = service
            .project_channel_inbound_event(&ProjectChannelInboundEvent {
                id: Some(format!("chproj_workspace_policy_{label}")),
                inbound_event_id: inbound.id,
                target,
                metadata: None,
                idempotency_key: Some(format!("workspace-policy-projection-{label}")),
            })
            .unwrap_err();
        assert!(
            error.to_string().contains(expected),
            "{label} error did not contain {expected}: {error}"
        );
    }

    assert!(service
        .list_jobs(&wanex_system_service::ListJobs {
            state: None,
            kind: Some("workspace.task".to_string()),
            limit: Some(20),
        })
        .unwrap()
        .is_empty());
}
