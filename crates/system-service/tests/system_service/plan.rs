use super::support::{
    claim_session_turn_job, empty_source_plan_request, sha256_json, start_test_turn,
    submit_test_turn, test_turn_request, TestTurn,
};
use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::{
    CreatePlanProposal, ExecuteApprovedPlan, ListPlanProposalOperations, ListPlanProposals,
    ListSessionTurns, PlanProposalContentRecord, PlanProposalGenerationRecord,
    PlanProposalReferenceRecord, PlanProposalSourceRecord, PutWorkspaceChangeProposal,
    PutWorkspaceChangeSet, QueryEvents, RecordPlanProposalOperation, SettleSessionTurn,
    SystemService, SystemServiceError,
};

#[test]
fn records_plan_proposal_lifecycle_references_and_events() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_plan"), Some("Plan source"), Some("agent"), None)
        .unwrap();
    service
        .put_workspace_changeset(&PutWorkspaceChangeSet {
            workspace_id: "workspace_plan".to_string(),
            principal_id: "agent_plan".to_string(),
            changeset: json!({
                "id": "cs_plan",
                "changes": [
                    {
                        "path": "plan.txt",
                        "kind": "create",
                        "targetText": "plan\n"
                    }
                ]
            }),
        })
        .unwrap();
    service
        .put_workspace_change_proposal(&PutWorkspaceChangeProposal {
            id: Some("wcp_plan".to_string()),
            workspace_id: "workspace_plan".to_string(),
            changeset_id: "cs_plan".to_string(),
            principal_id: "agent_plan".to_string(),
            title: Some("Workspace change".to_string()),
            summary: Some("Referenced by plan".to_string()),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();

    let generation_output = json!([{
        "type": "text",
        "id": "part_plan_generation",
        "text": "{\"title\":\"Plan proposal\"}"
    }]);
    let request = CreatePlanProposal {
        id: Some("planp_system".to_string()),
        principal_id: "agent_plan".to_string(),
        source: PlanProposalSourceRecord {
            session_id: "ses_plan".to_string(),
            head_sequence: 0,
            head_message_id: None,
            head_turn_id: None,
            analysis_input_digest: "a".repeat(64),
            planning_request: json!([{
                "type": "text",
                "id": "part_plan_request",
                "text": "Plan this change"
            }]),
        },
        generation: PlanProposalGenerationRecord {
            endpoint_id: "endpoint_plan".to_string(),
            endpoint_digest: "b".repeat(64),
            protocol_id: "fake".to_string(),
            provider_id: "fake".to_string(),
            model_id: "model_plan".to_string(),
            generated_at: 1,
            output_digest: sha256_json(&generation_output),
            output: generation_output,
        },
        content: PlanProposalContentRecord {
            title: "Plan proposal".to_string(),
            summary: "Durable plan proposal".to_string(),
            steps: json!([
                { "id": "step_1", "title": "Inspect" },
                { "id": "step_2", "title": "Implement", "detail": "Use system-service" }
            ]),
            references: vec![PlanProposalReferenceRecord {
                kind: "workspace_change_proposal".to_string(),
                reference_id: "wcp_plan".to_string(),
                role: Some("related".to_string()),
                metadata: None,
            }],
        },
        idempotency_key: "plan-system-key".to_string(),
    };
    let proposal = service.create_plan_proposal(&request).unwrap();
    let duplicate = service.create_plan_proposal(&request).unwrap();

    assert_eq!(proposal.id, "planp_system");
    assert_eq!(duplicate.id, proposal.id);
    assert_eq!(proposal.state, "open");
    assert_eq!(proposal.revision, 1);
    assert_eq!(proposal.source.session_id, "ses_plan");
    assert_eq!(proposal.references.len(), 1);

    let stale_revision = service
        .record_plan_proposal_operation(&RecordPlanProposalOperation {
            id: Some("planop_stale".to_string()),
            proposal_id: proposal.id.clone(),
            operation: "revise".to_string(),
            expected_revision: 99,
            actor_kind: "human".to_string(),
            actor_id: "user_plan".to_string(),
            content: Some(request.content.clone()),
            reason: None,
            idempotency_key: "plan-operation-stale".to_string(),
        })
        .unwrap_err();
    assert!(matches!(stale_revision, SystemServiceError::Conflict(_)));

    let revised_content = PlanProposalContentRecord {
        title: "Revised plan proposal".to_string(),
        summary: "Human-reviewed durable plan proposal".to_string(),
        steps: json!([
            { "id": "step_1", "title": "Inspect exact source" },
            { "id": "step_2", "title": "Implement atomically" }
        ]),
        references: request.content.references.clone(),
    };
    let revised = service
        .record_plan_proposal_operation(&RecordPlanProposalOperation {
            id: Some("planop_revise".to_string()),
            proposal_id: proposal.id.clone(),
            operation: "revise".to_string(),
            expected_revision: 1,
            actor_kind: "human".to_string(),
            actor_id: "user_plan".to_string(),
            content: Some(revised_content),
            reason: Some("tighten the plan".to_string()),
            idempotency_key: "plan-operation-revise".to_string(),
        })
        .unwrap();
    assert_eq!(revised.from_revision, 1);
    assert_eq!(revised.to_revision, 2);
    assert_eq!(revised.from_state, "open");
    assert_eq!(revised.to_state, "open");

    let approved = service
        .record_plan_proposal_operation(&RecordPlanProposalOperation {
            id: Some("planop_approve".to_string()),
            proposal_id: proposal.id.clone(),
            operation: "approve".to_string(),
            expected_revision: 2,
            actor_kind: "human".to_string(),
            actor_id: "user_plan".to_string(),
            content: None,
            reason: Some("looks correct".to_string()),
            idempotency_key: "plan-operation-approve".to_string(),
        })
        .unwrap();
    assert_eq!(approved.from_state, "open");
    assert_eq!(approved.to_state, "approved");
    assert_eq!(approved.from_revision, 2);
    assert_eq!(approved.to_revision, 3);

    let mut turn = test_turn_request(TestTurn {
        session_id: "ses_plan",
        input_id: "inp_plan_execution",
        turn_id: "turn_plan_execution",
        job_id: "job_plan_execution",
        principal_id: "agent_plan",
        idempotency_key: "plan-turn-execution",
        text: "Execute the approved plan",
    });
    let invalid_execution = service
        .execute_approved_plan(&ExecuteApprovedPlan {
            proposal_id: proposal.id.clone(),
            expected_revision: 3,
            idempotency_key: "plan-execution-invalid".to_string(),
            turn: turn.clone(),
        })
        .unwrap_err();
    assert!(matches!(
        invalid_execution,
        SystemServiceError::Invariant(_)
    ));
    assert!(service
        .list_session_turns(&ListSessionTurns {
            session_id: "ses_plan".to_string(),
            state: None,
            before: None,
            limit: None,
        })
        .unwrap()
        .is_empty());

    turn.origin = Some(json!({
        "kind": "plan",
        "sourceRef": proposal.id
    }));
    let mut invalid_binding_turn = turn.clone();
    invalid_binding_turn.execution_binding["provider"]["modelId"] = json!("tampered");
    let invalid_binding = service
        .execute_approved_plan(&ExecuteApprovedPlan {
            proposal_id: proposal.id.clone(),
            expected_revision: 3,
            idempotency_key: "plan-execution-invalid-binding".to_string(),
            turn: invalid_binding_turn,
        })
        .unwrap_err();
    assert!(matches!(
        invalid_binding,
        SystemServiceError::InvalidJobRequest(_)
    ));
    assert!(service.list_session_inputs("ses_plan").unwrap().is_empty());
    assert!(service
        .list_session_turns(&ListSessionTurns {
            session_id: "ses_plan".to_string(),
            state: None,
            before: None,
            limit: None,
        })
        .unwrap()
        .is_empty());
    assert!(service
        .get_plan_proposal(&proposal.id)
        .unwrap()
        .unwrap()
        .execution
        .is_none());

    let execution_request = ExecuteApprovedPlan {
        proposal_id: proposal.id.clone(),
        expected_revision: 3,
        idempotency_key: "plan-execution-system".to_string(),
        turn,
    };
    let executed = service.execute_approved_plan(&execution_request).unwrap();
    let duplicate_execution = service.execute_approved_plan(&execution_request).unwrap();
    assert_eq!(duplicate_execution, executed);
    assert_eq!(executed.proposal.state, "approved");
    assert_eq!(executed.proposal.revision, 3);
    assert_eq!(
        executed.proposal.execution.as_ref().unwrap().turn_id,
        "turn_plan_execution"
    );
    assert_eq!(executed.submission.job.id, "job_plan_execution");

    let conflicting_execution = service
        .execute_approved_plan(&ExecuteApprovedPlan {
            idempotency_key: "different-plan-execution".to_string(),
            ..execution_request.clone()
        })
        .unwrap_err();
    assert!(matches!(
        conflicting_execution,
        SystemServiceError::Conflict(_)
    ));

    let fetched = service.get_plan_proposal(&proposal.id).unwrap().unwrap();
    assert_eq!(fetched.state, "approved");
    assert_eq!(fetched.revision, 3);
    assert!(fetched.decided_at.is_some());
    assert!(fetched.execution.is_some());

    let listed_by_reference = service
        .list_plan_proposals(&ListPlanProposals {
            principal_id: None,
            source_session_id: Some("ses_plan".to_string()),
            state: Some("approved".to_string()),
            reference_kind: Some("workspace_change_proposal".to_string()),
            reference_id: Some("wcp_plan".to_string()),
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(listed_by_reference.len(), 1);
    assert_eq!(listed_by_reference[0].id, proposal.id);

    let listed_by_principal = service
        .list_plan_proposals(&ListPlanProposals {
            principal_id: Some("agent_plan".to_string()),
            source_session_id: None,
            state: None,
            reference_kind: None,
            reference_id: None,
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(listed_by_principal.len(), 1);

    let operations = service
        .list_plan_proposal_operations(&ListPlanProposalOperations {
            proposal_id: proposal.id.clone(),
        })
        .unwrap();
    assert_eq!(
        operations
            .iter()
            .map(|operation| operation.operation.as_str())
            .collect::<Vec<_>>(),
        vec!["revise", "approve"]
    );

    let events = service
        .query_events(QueryEvents {
            source_message_ids: None,
            event_type: None,
            session_id: None,
            plan_proposal_id: Some(proposal.id),
            objective_id: None,
            after_occurred_at: None,
            after_event_id: None,
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(
        events
            .iter()
            .map(|event| event.event_type.as_str())
            .collect::<Vec<_>>(),
        vec![
            "plan.proposal.created",
            "plan.proposal.operation_recorded",
            "plan.proposal.operation_recorded",
            "plan.proposal.execution_bound"
        ]
    );
    assert!(events
        .iter()
        .all(|event| event.scope.plan_proposal_id.as_deref() == Some("planp_system")));
}

#[test]
fn blocks_approved_plan_execution_after_source_head_drift() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(
            Some("ses_plan_stale"),
            Some("Stale Plan source"),
            Some("agent"),
            None,
        )
        .unwrap();
    let proposal = service
        .create_plan_proposal(&empty_source_plan_request("planp_stale", "ses_plan_stale"))
        .unwrap();
    service
        .record_plan_proposal_operation(&RecordPlanProposalOperation {
            id: Some("planop_stale_approve".to_string()),
            proposal_id: proposal.id.clone(),
            operation: "approve".to_string(),
            expected_revision: 1,
            actor_kind: "human".to_string(),
            actor_id: "user_plan".to_string(),
            content: None,
            reason: None,
            idempotency_key: "plan-stale-approve".to_string(),
        })
        .unwrap();

    let drift = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_plan_stale",
            input_id: "inp_plan_drift",
            turn_id: "turn_plan_drift",
            job_id: "job_plan_drift",
            principal_id: "agent_plan_test",
            idempotency_key: "plan-drift-turn",
            text: "Change the canonical head",
        },
    );
    let job = claim_session_turn_job(&service, "worker_plan_drift", 60_000).unwrap();
    let started = start_test_turn(&service, &drift, &job, "worker_plan_drift");
    service
        .settle_session_turn(&SettleSessionTurn {
            session_id: "ses_plan_stale".to_string(),
            turn_id: drift.turn.id.clone(),
            attempt_id: started.attempt.id,
            input_id: drift.admission.input_id,
            job_id: job.id.clone(),
            worker_id: "worker_plan_drift".to_string(),
            lease_token: job.lease_token.clone().unwrap(),
            outcome: "failed".to_string(),
            provider_invocation_id: None,
            assistant_message: None,
            provider_state: None,
            result: None,
            error: Some(json!({ "code": "test_failure" })),
            reason: Some("intentional test failure".to_string()),
        })
        .unwrap();

    let mut turn = test_turn_request(TestTurn {
        session_id: "ses_plan_stale",
        input_id: "inp_plan_stale_execution",
        turn_id: "turn_plan_stale_execution",
        job_id: "job_plan_stale_execution",
        principal_id: "agent_plan_test",
        idempotency_key: "plan-stale-execution-turn",
        text: "Execute stale plan",
    });
    turn.origin = Some(json!({
        "kind": "plan",
        "sourceRef": proposal.id
    }));
    let error = service
        .execute_approved_plan(&ExecuteApprovedPlan {
            proposal_id: proposal.id.clone(),
            expected_revision: 2,
            idempotency_key: "plan-stale-execution".to_string(),
            turn,
        })
        .unwrap_err();
    assert!(matches!(error, SystemServiceError::Conflict(_)));
    assert!(service
        .get_plan_proposal(&proposal.id)
        .unwrap()
        .unwrap()
        .execution
        .is_none());
    assert_eq!(
        service
            .list_session_turns(&ListSessionTurns {
                session_id: "ses_plan_stale".to_string(),
                state: None,
                before: None,
                limit: None,
            })
            .unwrap()
            .len(),
        1
    );
}
