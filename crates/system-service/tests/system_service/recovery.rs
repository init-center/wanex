use super::support::{
    begin_test_provider_invocation, claim_session_turn_job, prepare_ambiguous_tool,
    shorten_test_job_lease, start_test_turn, submit_test_turn, tool_json_content, TestTurn,
};
use serde_json::json;
use std::time::Duration;
use tempfile::tempdir;
use wanex_system_service::{
    BeginProviderInvocation, BeginToolExecution, ListSessionAttempts, ListSessionTurns,
    RequireToolExecutionRecovery, ResolveToolExecutionRecovery, SettleSessionTurn, SystemService,
    SystemServiceError,
};

#[test]
fn rejected_tool_checkpoints_retain_only_independent_scoped_thinking() {
    for kind in [
        "reasoning",
        "thinking",
        "response_id",
        "tool_replay",
        "opaque",
        "orphan",
        "foreign",
    ] {
        let dir = tempdir().unwrap();
        let service = SystemService::open(dir.path()).unwrap();
        service
            .create_session(Some("ses_rejected"), None, Some("agent"), None)
            .unwrap();
        let submitted = submit_test_turn(
            &service,
            TestTurn {
                session_id: "ses_rejected",
                input_id: "inp_rejected",
                turn_id: "turn_rejected",
                job_id: "job_rejected",
                principal_id: "user_rejected",
                idempotency_key: "rejected",
                text: "correct invalid arguments",
            },
        );
        let job = claim_session_turn_job(&service, "worker_rejected", 60_000).unwrap();
        let started = start_test_turn(&service, &submitted, &job, "worker_rejected");
        let invocation =
            begin_test_provider_invocation(&service, &submitted, &started, &job, "worker_rejected");
        let state = json!({
            "providerId": if kind == "foreign" { "other" } else { "fake" }, "modelId": "model_turn_rejected",
            "stateKind": if matches!(kind, "orphan" | "foreign") { "reasoning" } else { kind },
            "replayPolicy": "required", "payload": {"reasoning_content": "preserved thinking"}
        });
        let response = json!({
            "parts": [{"type": "reasoning", "id": "thought", "text": "preserved thinking", "providerState": state}],
            "providerState": if kind == "orphan" {json!([])} else {json!([state])},
            "finish": {"type": "finish", "reason": "tool_calls"},
            "rejectedToolCall": {"index": 0, "code": "invalid_json", "inputBytes": 1, "inputSha256": "a".repeat(64)}
        });
        let request = wanex_system_service::CheckpointProviderInvocation {
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id.clone(),
            attempt_id: started.attempt.id.clone(),
            input_id: submitted.admission.input_id.clone(),
            job_id: job.id.clone(),
            worker_id: "worker_rejected".into(),
            lease_token: job.lease_token.clone().unwrap(),
            invocation_id: invocation.id,
            provider_request_id: None,
            response_digest: super::support::sha256_json(&response),
            response: response.clone(),
        };
        let result = service.checkpoint_provider_invocation(&request);
        if matches!(kind, "reasoning" | "thinking") {
            assert_eq!(result.unwrap().unwrap().response_checkpoint, Some(response));
            let mut changed = request;
            changed.response["parts"][0]["text"] = json!("changed");
            changed.response_digest = super::support::sha256_json(&changed.response);
            assert!(service.checkpoint_provider_invocation(&changed).is_err());
        } else {
            assert!(
                matches!(result, Err(SystemServiceError::Invariant(_))),
                "{kind}"
            );
        }
    }
}

#[test]
fn non_successful_settlement_cannot_hide_an_open_provider_invocation() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_open_provider"), None, Some("agent"), None)
        .unwrap();
    let submitted = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_open_provider",
            input_id: "inp_open_provider",
            turn_id: "turn_open_provider",
            job_id: "job_open_provider",
            principal_id: "user_open_provider",
            idempotency_key: "idem_open_provider",
            text: "open",
        },
    );
    let job = claim_session_turn_job(&service, "worker_open_provider", 60_000).unwrap();
    let started = start_test_turn(&service, &submitted, &job, "worker_open_provider");
    let provider_invocation = begin_test_provider_invocation(
        &service,
        &submitted,
        &started,
        &job,
        "worker_open_provider",
    );
    let query = wanex_system_service::ListProviderInvocations {
        session_id: Some(submitted.turn.session_id.clone()),
        turn_id: None,
    };
    assert_eq!(
        service.list_provider_invocations(&query).unwrap(),
        vec![provider_invocation.clone()]
    );
    assert!(service
        .list_provider_invocations(&wanex_system_service::ListProviderInvocations {
            session_id: Some("foreign_session".into()),
            turn_id: None,
        })
        .unwrap()
        .is_empty());
    for invalid in [
        wanex_system_service::ListProviderInvocations {
            session_id: None,
            turn_id: None,
        },
        wanex_system_service::ListProviderInvocations {
            session_id: Some(submitted.turn.session_id.clone()),
            turn_id: Some(submitted.turn.id.clone()),
        },
        wanex_system_service::ListProviderInvocations {
            session_id: Some(" ".into()),
            turn_id: None,
        },
    ] {
        assert!(service.list_provider_invocations(&invalid).is_err());
    }
    let identity = SettleSessionTurn {
        session_id: submitted.turn.session_id.clone(),
        turn_id: submitted.turn.id.clone(),
        attempt_id: started.attempt.id.clone(),
        input_id: submitted.admission.input_id.clone(),
        job_id: job.id.clone(),
        worker_id: "worker_open_provider".to_string(),
        lease_token: job.lease_token.clone().unwrap(),
        outcome: "failed".to_string(),
        provider_invocation_id: None,
        assistant_message: None,
        provider_state: None,
        result: None,
        error: Some(json!({"message": "unexpected failure"})),
        reason: Some("unexpected failure".to_string()),
    };

    let rejected = service.settle_session_turn(&identity);
    assert!(matches!(rejected, Err(SystemServiceError::Invariant(_))));
    assert_eq!(
        service
            .list_provider_invocations(&wanex_system_service::ListProviderInvocations {
                session_id: None,
                turn_id: Some(submitted.turn.id.clone()),
            })
            .unwrap()[0]
            .state,
        "dispatched"
    );
    assert_eq!(
        service
            .list_session_turns(&ListSessionTurns {
                session_id: submitted.turn.session_id.clone(),
                state: None,
                before: None,
                limit: None,
            })
            .unwrap()[0]
            .state,
        "running"
    );

    let settled = service
        .settle_session_turn(&SettleSessionTurn {
            outcome: "recovery_required".to_string(),
            error: Some(json!({"message": "provider outcome is unknown"})),
            reason: Some("provider outcome is unknown".to_string()),
            ..identity
        })
        .unwrap();
    assert_eq!(settled.turn.state, "recovery_required");
    assert_eq!(settled.attempt.state, "recovery_required");
    assert_eq!(settled.job.state, "failed");
    let stored_invocation = service
        .list_provider_invocations(&wanex_system_service::ListProviderInvocations {
            session_id: None,
            turn_id: Some(submitted.turn.id),
        })
        .unwrap()
        .pop()
        .unwrap();
    assert_eq!(stored_invocation.id, provider_invocation.id);
    assert_eq!(stored_invocation.state, "ambiguous");
}

#[test]
fn scheduler_lease_expiry_reuses_promoted_input_only_at_a_safe_checkpoint() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_expire_before"), None, Some("agent"), None)
        .unwrap();
    let before = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_expire_before",
            input_id: "inp_expire_before",
            turn_id: "turn_expire_before",
            job_id: "job_expire_before",
            principal_id: "user_expire",
            idempotency_key: "idem_expire_before",
            text: "before",
        },
    );
    let old_job = claim_session_turn_job(&service, "worker_expire_old", 10).unwrap();
    std::thread::sleep(Duration::from_millis(20));
    let reclaimed = claim_session_turn_job(&service, "worker_expire_new", 60_000).unwrap();
    assert_eq!(reclaimed.id, old_job.id);
    assert_ne!(reclaimed.lease_token, old_job.lease_token);
    let started = start_test_turn(&service, &before, &reclaimed, "worker_expire_new");
    let invocation = begin_test_provider_invocation(
        &service,
        &before,
        &started,
        &reclaimed,
        "worker_expire_new",
    );
    service
        .settle_session_turn(&SettleSessionTurn {
            session_id: before.turn.session_id,
            turn_id: before.turn.id,
            attempt_id: started.attempt.id,
            input_id: before.admission.input_id,
            job_id: reclaimed.id,
            worker_id: "worker_expire_new".to_string(),
            lease_token: reclaimed.lease_token.unwrap(),
            outcome: "succeeded".to_string(),
            provider_invocation_id: Some(invocation.id),
            assistant_message: Some(json!([{
                "type": "text",
                "id": "assistant_expire_before",
                "text": "done"
            }])),
            provider_state: None,
            result: None,
            error: None,
            reason: None,
        })
        .unwrap();

    service
        .create_session(Some("ses_expire_after"), None, Some("agent"), None)
        .unwrap();
    let after = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_expire_after",
            input_id: "inp_expire_after",
            turn_id: "turn_expire_after",
            job_id: "job_expire_after",
            principal_id: "user_expire",
            idempotency_key: "idem_expire_after",
            text: "after",
        },
    );
    let after_job = claim_session_turn_job(&service, "worker_expire_after", 60_000).unwrap();
    let abandoned = start_test_turn(&service, &after, &after_job, "worker_expire_after");
    shorten_test_job_lease(&service, &after_job, "worker_expire_after");
    std::thread::sleep(Duration::from_millis(20));

    service
        .create_session(Some("ses_expire_trigger"), None, Some("agent"), None)
        .unwrap();
    let trigger = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_expire_trigger",
            input_id: "inp_expire_trigger",
            turn_id: "turn_expire_trigger",
            job_id: "job_expire_trigger",
            principal_id: "user_expire",
            idempotency_key: "idem_expire_trigger",
            text: "trigger",
        },
    );
    let recovered_job =
        claim_session_turn_job(&service, "worker_expire_recovered", 60_000).unwrap();
    assert_eq!(recovered_job.id, after.job.id);
    let recovered_started =
        start_test_turn(&service, &after, &recovered_job, "worker_expire_recovered");

    let recovered = service
        .list_session_turns(&ListSessionTurns {
            session_id: "ses_expire_after".to_string(),
            state: None,
            before: None,
            limit: None,
        })
        .unwrap()
        .pop()
        .unwrap();
    assert_eq!(recovered.state, "running");
    let attempts = service
        .list_session_attempts(&ListSessionAttempts {
            turn_id: after.turn.id.clone(),
        })
        .unwrap();
    assert_eq!(attempts.len(), 2);
    assert_eq!(attempts[0].id, abandoned.attempt.id);
    assert_eq!(attempts[0].state, "interrupted");
    assert_eq!(attempts[1].id, recovered_started.attempt.id);
    assert_eq!(attempts[1].attempt_number, 2);
    assert_eq!(attempts[1].state, "running");
    let messages = service.list_session_messages("ses_expire_after").unwrap();
    assert_eq!(messages.len(), 1);
    assert_eq!(messages[0].role, "user");
    assert_eq!(messages[0].input_id.as_deref(), Some("inp_expire_after"));

    let invocation = begin_test_provider_invocation(
        &service,
        &after,
        &recovered_started,
        &recovered_job,
        "worker_expire_recovered",
    );
    service
        .settle_session_turn(&SettleSessionTurn {
            session_id: after.turn.session_id,
            turn_id: after.turn.id,
            attempt_id: recovered_started.attempt.id.clone(),
            input_id: after.admission.input_id,
            job_id: recovered_job.id,
            worker_id: "worker_expire_recovered".to_string(),
            lease_token: recovered_job.lease_token.unwrap(),
            outcome: "succeeded".to_string(),
            provider_invocation_id: Some(invocation.id),
            assistant_message: Some(json!([{
                "type": "text",
                "id": "assistant_expire_recovered",
                "text": "done"
            }])),
            provider_state: None,
            result: None,
            error: None,
            reason: None,
        })
        .unwrap();

    let trigger_job = claim_session_turn_job(&service, "worker_expire_trigger", 60_000).unwrap();
    assert_eq!(trigger_job.id, trigger.job.id);
}

#[test]
fn restart_requeues_retryable_provider_failure_without_duplicate_input() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_provider_retry"), None, Some("agent"), None)
        .unwrap();
    let submitted = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_provider_retry",
            input_id: "inp_provider_retry",
            turn_id: "turn_provider_retry",
            job_id: "job_provider_retry",
            principal_id: "user_provider_retry",
            idempotency_key: "idem_provider_retry",
            text: "retry",
        },
    );
    let first_job = claim_session_turn_job(&service, "worker_provider_old", 60_000).unwrap();
    let first_started = start_test_turn(&service, &submitted, &first_job, "worker_provider_old");
    let first_invocation = service
        .begin_provider_invocation(&BeginProviderInvocation {
            input_resources: vec![],
            id: None,
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id.clone(),
            attempt_id: first_started.attempt.id.clone(),
            input_id: submitted.admission.input_id.clone(),
            job_id: first_job.id.clone(),
            worker_id: "worker_provider_old".to_string(),
            lease_token: first_job.lease_token.clone().unwrap(),
            step: 1,
            invocation_number: 1,
            request_digest: "provider-retry-request".to_string(),
        })
        .unwrap();
    service
        .finish_provider_invocation(&wanex_system_service::FinishProviderInvocation {
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id.clone(),
            attempt_id: first_started.attempt.id.clone(),
            input_id: submitted.admission.input_id.clone(),
            job_id: first_job.id.clone(),
            worker_id: "worker_provider_old".to_string(),
            lease_token: first_job.lease_token.clone().unwrap(),
            invocation_id: first_invocation.id,
            outcome: "failed_before_output".to_string(),
            assistant_message: None,
            provider_state: None,
            provider_request_id: None,
            error: Some(json!({
                "category": "network",
                "message": "connection reset",
                "retryable": true,
                "outputObserved": false
            })),
        })
        .unwrap()
        .unwrap();
    shorten_test_job_lease(&service, &first_job, "worker_provider_old");
    drop(service);
    std::thread::sleep(Duration::from_millis(20));

    let recovered_service = SystemService::open(dir.path()).unwrap();
    let recovered_job =
        claim_session_turn_job(&recovered_service, "worker_provider_new", 60_000).unwrap();
    assert_eq!(recovered_job.id, submitted.job.id);
    let recovered_started = start_test_turn(
        &recovered_service,
        &submitted,
        &recovered_job,
        "worker_provider_new",
    );
    let second_invocation = recovered_service
        .begin_provider_invocation(&BeginProviderInvocation {
            input_resources: vec![],
            id: None,
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id.clone(),
            attempt_id: recovered_started.attempt.id.clone(),
            input_id: submitted.admission.input_id.clone(),
            job_id: recovered_job.id.clone(),
            worker_id: "worker_provider_new".to_string(),
            lease_token: recovered_job.lease_token.clone().unwrap(),
            step: 1,
            invocation_number: 2,
            request_digest: "provider-retry-request".to_string(),
        })
        .unwrap();
    assert_eq!(second_invocation.invocation_number, 2);
    let messages = recovered_service
        .list_session_messages("ses_provider_retry")
        .unwrap();
    assert_eq!(messages.len(), 1);
    assert_eq!(messages[0].role, "user");
    let attempts = recovered_service
        .list_session_attempts(&ListSessionAttempts {
            turn_id: submitted.turn.id,
        })
        .unwrap();
    assert_eq!(attempts.len(), 2);
    assert_eq!(attempts[0].state, "interrupted");
    assert_eq!(attempts[1].state, "running");
}

#[test]
fn restart_never_replays_a_dispatched_provider_invocation() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_provider_ambiguous"), None, Some("agent"), None)
        .unwrap();
    let submitted = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_provider_ambiguous",
            input_id: "inp_provider_ambiguous",
            turn_id: "turn_provider_ambiguous",
            job_id: "job_provider_ambiguous",
            principal_id: "user_provider_ambiguous",
            idempotency_key: "idem_provider_ambiguous",
            text: "ambiguous",
        },
    );
    let job = claim_session_turn_job(&service, "worker_provider_ambiguous", 60_000).unwrap();
    let started = start_test_turn(&service, &submitted, &job, "worker_provider_ambiguous");
    service
        .begin_provider_invocation(&BeginProviderInvocation {
            input_resources: vec![],
            id: None,
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id.clone(),
            attempt_id: started.attempt.id,
            input_id: submitted.admission.input_id.clone(),
            job_id: job.id.clone(),
            worker_id: "worker_provider_ambiguous".to_string(),
            lease_token: job.lease_token.clone().unwrap(),
            step: 1,
            invocation_number: 1,
            request_digest: "provider-ambiguous-request".to_string(),
        })
        .unwrap();
    shorten_test_job_lease(&service, &job, "worker_provider_ambiguous");
    drop(service);
    std::thread::sleep(Duration::from_millis(20));

    let recovered_service = SystemService::open(dir.path()).unwrap();
    recovered_service
        .create_session(Some("ses_provider_trigger"), None, Some("agent"), None)
        .unwrap();
    let trigger = submit_test_turn(
        &recovered_service,
        TestTurn {
            session_id: "ses_provider_trigger",
            input_id: "inp_provider_trigger",
            turn_id: "turn_provider_trigger",
            job_id: "job_provider_trigger",
            principal_id: "user_provider_trigger",
            idempotency_key: "idem_provider_trigger",
            text: "trigger",
        },
    );
    let claimed =
        claim_session_turn_job(&recovered_service, "worker_provider_trigger", 60_000).unwrap();
    assert_eq!(claimed.id, trigger.job.id);
    let turn = recovered_service
        .list_session_turns(&ListSessionTurns {
            session_id: submitted.turn.session_id.clone(),
            state: None,
            before: None,
            limit: None,
        })
        .unwrap()
        .pop()
        .unwrap();
    assert_eq!(turn.state, "recovery_required");
    let invocations = recovered_service
        .list_provider_invocations(&wanex_system_service::ListProviderInvocations {
            session_id: None,
            turn_id: Some(submitted.turn.id),
        })
        .unwrap();
    assert_eq!(invocations.len(), 1);
    assert_eq!(invocations[0].state, "ambiguous");
}

#[test]
fn restart_retries_only_idempotent_tools_with_a_new_fenced_attempt() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_tool_recovery"), None, Some("agent"), None)
        .unwrap();
    let submitted = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_tool_recovery",
            input_id: "inp_tool_recovery",
            turn_id: "turn_tool_recovery",
            job_id: "job_tool_recovery",
            principal_id: "user_tool_recovery",
            idempotency_key: "idem_tool_recovery",
            text: "tool",
        },
    );
    let first_job = claim_session_turn_job(&service, "worker_tool_old", 60_000).unwrap();
    let first_started = start_test_turn(&service, &submitted, &first_job, "worker_tool_old");
    let invocation = begin_test_provider_invocation(
        &service,
        &submitted,
        &first_started,
        &first_job,
        "worker_tool_old",
    );
    let source = service
        .finish_provider_invocation(&wanex_system_service::FinishProviderInvocation {
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id.clone(),
            attempt_id: first_started.attempt.id.clone(),
            input_id: submitted.admission.input_id.clone(),
            job_id: first_job.id.clone(),
            worker_id: "worker_tool_old".to_string(),
            lease_token: first_job.lease_token.clone().unwrap(),
            invocation_id: invocation.id,
            outcome: "succeeded".to_string(),
            assistant_message: Some(json!([{
                "type": "tool_call",
                "id": "part_tool_recovery",
                "toolCallId": "call_tool_recovery",
                "toolName": "safe_read",
                "input": {"path": "README.md"}
            }])),
            provider_state: None,
            provider_request_id: None,
            error: None,
        })
        .unwrap()
        .unwrap()
        .assistant_message
        .unwrap();
    let first_tool = service
        .begin_tool_execution(&BeginToolExecution {
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id.clone(),
            attempt_id: first_started.attempt.id.clone(),
            input_id: submitted.admission.input_id.clone(),
            source_message_id: source.id.clone(),
            job_id: first_job.id.clone(),
            worker_id: "worker_tool_old".to_string(),
            lease_token: first_job.lease_token.clone().unwrap(),
            principal_id: "user_tool_recovery".to_string(),
            tool_call_id: "call_tool_recovery".to_string(),
            tool_name: "safe_read".to_string(),
            input: json!({"path": "README.md"}),
            descriptor: json!({
                "name": "safe_read",
                "risk": "read_only",
                "idempotent": true
            }),
            permission: json!({"status": "allow", "reason": "test"}),
            call_presentation: Some(wanex_system_service::ToolActivityPresentation {
                summary: "Read project file".to_string(),
                action: Some("read".to_string()),
                targets: Some(vec!["README.md".to_string()]),
                details: Some(vec![wanex_system_service::ToolActivityPresentationDetail {
                    label: "Path".to_string(),
                    value: "README.md".to_string(),
                }]),
            }),
            state: "running".to_string(),
            idempotency_key: "tool:recovery:call".to_string(),
        })
        .unwrap();
    let first_tool_attempt = first_tool.invocation_attempt.unwrap();
    shorten_test_job_lease(&service, &first_job, "worker_tool_old");
    drop(service);
    std::thread::sleep(Duration::from_millis(20));

    let recovered_service = SystemService::open(dir.path()).unwrap();
    let recovered_job =
        claim_session_turn_job(&recovered_service, "worker_tool_new", 60_000).unwrap();
    assert_eq!(recovered_job.id, submitted.job.id);
    let logical = recovered_service
        .get_tool_execution(&first_tool.execution.id)
        .unwrap()
        .unwrap();
    assert_eq!(logical.state, "retry_ready");
    let recovered_started = start_test_turn(
        &recovered_service,
        &submitted,
        &recovered_job,
        "worker_tool_new",
    );
    let recovered_tool = recovered_service
        .begin_tool_execution(&BeginToolExecution {
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id.clone(),
            attempt_id: recovered_started.attempt.id.clone(),
            input_id: submitted.admission.input_id.clone(),
            source_message_id: source.id,
            job_id: recovered_job.id.clone(),
            worker_id: "worker_tool_new".to_string(),
            lease_token: recovered_job.lease_token.clone().unwrap(),
            principal_id: "user_tool_recovery".to_string(),
            tool_call_id: "call_tool_recovery".to_string(),
            tool_name: "safe_read".to_string(),
            input: json!({"path": "README.md"}),
            descriptor: json!({
                "name": "safe_read",
                "risk": "read_only",
                "idempotent": true
            }),
            permission: json!({"status": "allow", "reason": "test"}),
            call_presentation: first_tool
                .execution
                .activity
                .as_ref()
                .map(|activity| activity.call.clone()),
            state: "running".to_string(),
            idempotency_key: "tool:recovery:call".to_string(),
        })
        .unwrap();
    let recovered_tool_attempt = recovered_tool.invocation_attempt.unwrap();
    assert_eq!(recovered_tool.execution.id, first_tool.execution.id);
    assert_eq!(recovered_tool.execution.attempt_count, 2);
    assert_ne!(recovered_tool_attempt.id, first_tool_attempt.id);

    let (late_content, late_content_digest) = tool_json_content(json!({"late": true}));
    let late_old_finish = recovered_service
        .finish_tool_execution(&wanex_system_service::FinishToolExecution {
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id.clone(),
            session_attempt_id: first_started.attempt.id,
            input_id: submitted.admission.input_id.clone(),
            job_id: first_job.id,
            worker_id: "worker_tool_old".to_string(),
            lease_token: first_job.lease_token.unwrap(),
            execution_id: first_tool.execution.id.clone(),
            invocation_attempt_id: first_tool_attempt.id,
            state: "succeeded".to_string(),
            content: Some(late_content),
            content_digest: Some(late_content_digest),
            is_error: Some(false),
            result_presentation: None,
            error: None,
        })
        .unwrap();
    assert!(late_old_finish.is_none());
    let (success_content, success_content_digest) = tool_json_content(json!({"ok": true}));
    recovered_service
        .finish_tool_execution(&wanex_system_service::FinishToolExecution {
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id,
            session_attempt_id: recovered_started.attempt.id,
            input_id: submitted.admission.input_id,
            job_id: recovered_job.id,
            worker_id: "worker_tool_new".to_string(),
            lease_token: recovered_job.lease_token.unwrap(),
            execution_id: first_tool.execution.id.clone(),
            invocation_attempt_id: recovered_tool_attempt.id,
            state: "succeeded".to_string(),
            content: Some(success_content),
            content_digest: Some(success_content_digest),
            is_error: Some(false),
            result_presentation: Some(wanex_system_service::ToolActivityPresentation {
                summary: "Project file read".to_string(),
                action: Some("read".to_string()),
                targets: Some(vec!["README.md".to_string()]),
                details: Some(vec![wanex_system_service::ToolActivityPresentationDetail {
                    label: "Bytes".to_string(),
                    value: "128".to_string(),
                }]),
            }),
            error: None,
        })
        .unwrap()
        .unwrap();
    let attempts = recovered_service
        .list_tool_execution_attempts(&wanex_system_service::ListToolExecutionAttempts {
            execution_id: first_tool.execution.id,
        })
        .unwrap();
    assert_eq!(attempts.len(), 2);
    assert_eq!(attempts[0].state, "interrupted");
    assert_eq!(attempts[1].state, "succeeded");
    let activities = recovered_service
        .list_tool_activities(&wanex_system_service::ListToolActivities {
            session_id: submitted.turn.session_id,
            source_message_ids: vec![first_tool.execution.source_message_id],
        })
        .unwrap();
    assert_eq!(activities.len(), 1);
    assert_eq!(
        activities[0].activity.as_ref().unwrap().call.summary,
        "Read project file"
    );
    assert_eq!(
        activities[0]
            .activity
            .as_ref()
            .unwrap()
            .result
            .as_ref()
            .unwrap()
            .summary,
        "Project file read"
    );
}

#[test]
fn restart_requires_recovery_for_non_idempotent_tool_without_blocking_other_sessions() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_tool_unsafe"), None, Some("agent"), None)
        .unwrap();
    let submitted = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_tool_unsafe",
            input_id: "inp_tool_unsafe",
            turn_id: "turn_tool_unsafe",
            job_id: "job_tool_unsafe",
            principal_id: "user_tool_unsafe",
            idempotency_key: "idem_tool_unsafe",
            text: "mutate",
        },
    );
    let abandoned_job = claim_session_turn_job(&service, "worker_tool_unsafe", 60_000).unwrap();
    let abandoned_attempt =
        start_test_turn(&service, &submitted, &abandoned_job, "worker_tool_unsafe");
    let invocation = begin_test_provider_invocation(
        &service,
        &submitted,
        &abandoned_attempt,
        &abandoned_job,
        "worker_tool_unsafe",
    );
    let source = service
        .finish_provider_invocation(&wanex_system_service::FinishProviderInvocation {
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id.clone(),
            attempt_id: abandoned_attempt.attempt.id.clone(),
            input_id: submitted.admission.input_id.clone(),
            job_id: abandoned_job.id.clone(),
            worker_id: "worker_tool_unsafe".to_string(),
            lease_token: abandoned_job.lease_token.clone().unwrap(),
            invocation_id: invocation.id,
            outcome: "succeeded".to_string(),
            assistant_message: Some(json!([{
                "type": "tool_call",
                "id": "part_tool_unsafe",
                "toolCallId": "call_tool_unsafe",
                "toolName": "workspace_write",
                "input": {"path": "README.md", "content": "changed"}
            }])),
            provider_state: None,
            provider_request_id: None,
            error: None,
        })
        .unwrap()
        .unwrap()
        .assistant_message
        .unwrap();
    let running_tool = service
        .begin_tool_execution(&BeginToolExecution {
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id.clone(),
            attempt_id: abandoned_attempt.attempt.id.clone(),
            input_id: submitted.admission.input_id.clone(),
            source_message_id: source.id,
            job_id: abandoned_job.id.clone(),
            worker_id: "worker_tool_unsafe".to_string(),
            lease_token: abandoned_job.lease_token.clone().unwrap(),
            principal_id: "user_tool_unsafe".to_string(),
            tool_call_id: "call_tool_unsafe".to_string(),
            tool_name: "workspace_write".to_string(),
            input: json!({"path": "README.md", "content": "changed"}),
            descriptor: json!({
                "name": "workspace_write",
                "risk": "write",
                "idempotent": false
            }),
            permission: json!({"status": "allow", "reason": "test"}),
            call_presentation: None,
            state: "running".to_string(),
            idempotency_key: "tool:unsafe:call".to_string(),
        })
        .unwrap();
    let physical_attempt = running_tool.invocation_attempt.unwrap();
    shorten_test_job_lease(&service, &abandoned_job, "worker_tool_unsafe");
    drop(service);
    std::thread::sleep(Duration::from_millis(20));

    let recovered_service = SystemService::open(dir.path()).unwrap();
    recovered_service
        .create_session(Some("ses_tool_independent"), None, Some("agent"), None)
        .unwrap();
    let independent = submit_test_turn(
        &recovered_service,
        TestTurn {
            session_id: "ses_tool_independent",
            input_id: "inp_tool_independent",
            turn_id: "turn_tool_independent",
            job_id: "job_tool_independent",
            principal_id: "user_tool_independent",
            idempotency_key: "idem_tool_independent",
            text: "continue",
        },
    );
    let claimed =
        claim_session_turn_job(&recovered_service, "worker_tool_independent", 60_000).unwrap();
    assert_eq!(claimed.id, independent.job.id);

    let turn = recovered_service
        .list_session_turns(&ListSessionTurns {
            session_id: submitted.turn.session_id.clone(),
            state: None,
            before: None,
            limit: None,
        })
        .unwrap()
        .pop()
        .unwrap();
    assert_eq!(turn.state, "recovery_required");
    let attempts = recovered_service
        .list_session_attempts(&ListSessionAttempts {
            turn_id: submitted.turn.id.clone(),
        })
        .unwrap();
    assert_eq!(attempts.len(), 1);
    assert_eq!(attempts[0].id, abandoned_attempt.attempt.id);
    assert_eq!(attempts[0].state, "recovery_required");

    let logical = recovered_service
        .get_tool_execution(&running_tool.execution.id)
        .unwrap()
        .unwrap();
    assert_eq!(logical.state, "recovery_required");
    assert_eq!(logical.attempt_count, 1);
    let physical = recovered_service
        .list_tool_execution_attempts(&wanex_system_service::ListToolExecutionAttempts {
            execution_id: running_tool.execution.id,
        })
        .unwrap();
    assert_eq!(physical.len(), 1);
    assert_eq!(physical[0].id, physical_attempt.id);
    assert_eq!(physical[0].state, "recovery_required");
    assert_eq!(
        recovered_service
            .get_job(&wanex_system_service::GetJob {
                job_id: abandoned_job.id,
            })
            .unwrap()
            .unwrap()
            .state,
        "failed"
    );
}

#[test]
fn ambiguous_tool_recovery_survives_restart_and_confirmations_requeue_exact_turn() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let fixture = prepare_ambiguous_tool(&service, "confirm", false, true);
    assert_eq!(fixture.recovery.execution.state, "recovery_required");
    assert_eq!(fixture.recovery.execution.recovery_revision, 1);
    assert_eq!(fixture.recovery.turn.state, "recovery_required");
    assert_eq!(fixture.recovery.attempt.state, "recovery_required");
    assert_eq!(fixture.recovery.job.state, "failed");
    assert_eq!(
        service
            .list_session_inputs(&fixture.submitted.turn.session_id)
            .unwrap()[0]
            .status,
        "failed"
    );
    let scope_id = fixture.budget_scope_id.clone().unwrap();
    assert_eq!(
        service.list_budget_grants(&scope_id).unwrap()[0].state,
        "reserved"
    );
    drop(service);

    let service = SystemService::open(dir.path()).unwrap();
    let persisted = service
        .get_tool_execution(&fixture.execution.id)
        .unwrap()
        .unwrap();
    assert_eq!(persisted.state, "recovery_required");
    assert_eq!(
        persisted.recovery.unwrap()["reconciliationRef"],
        json!("remote-confirm")
    );
    let (late_content, late_content_digest) = tool_json_content(json!({"late": true}));
    let late = service
        .finish_tool_execution(&wanex_system_service::FinishToolExecution {
            session_id: fixture.submitted.turn.session_id.clone(),
            turn_id: fixture.submitted.turn.id.clone(),
            session_attempt_id: fixture.started.attempt.id.clone(),
            input_id: fixture.submitted.admission.input_id.clone(),
            job_id: fixture.job.id.clone(),
            worker_id: fixture.invocation_attempt.worker_id.clone(),
            lease_token: fixture.job.lease_token.clone().unwrap(),
            execution_id: fixture.execution.id.clone(),
            invocation_attempt_id: fixture.invocation_attempt.id.clone(),
            state: "succeeded".to_string(),
            content: Some(late_content),
            content_digest: Some(late_content_digest),
            is_error: Some(false),
            result_presentation: None,
            error: None,
        })
        .unwrap();
    assert!(late.is_none());

    let (confirmed_content, confirmed_content_digest) =
        tool_json_content(json!({"remoteId": "remote-confirm", "ok": true}));
    let decision_request = ResolveToolExecutionRecovery {
        execution_id: fixture.execution.id.clone(),
        expected_recovery_revision: 1,
        decision: "confirm_succeeded".to_string(),
        principal_id: "reconciler".to_string(),
        reason: "verified with remote operation log".to_string(),
        idempotency_key: "recover:confirm:succeeded".to_string(),
        content: Some(confirmed_content),
        content_digest: Some(confirmed_content_digest),
        error: None,
    };
    let resolved = service
        .resolve_tool_execution_recovery(&decision_request)
        .unwrap();
    assert_eq!(resolved.execution.state, "succeeded");
    assert_eq!(resolved.execution.recovery_revision, 2);
    assert_eq!(resolved.recovery_decision.action, "turn_requeued");
    let duplicate = service
        .resolve_tool_execution_recovery(&decision_request)
        .unwrap();
    assert_eq!(
        duplicate.recovery_decision.id,
        resolved.recovery_decision.id
    );
    let stale = service
        .resolve_tool_execution_recovery(&ResolveToolExecutionRecovery {
            idempotency_key: "recover:confirm:stale".to_string(),
            ..decision_request.clone()
        })
        .unwrap_err();
    assert!(matches!(stale, SystemServiceError::Conflict(_)));
    assert_eq!(
        service
            .list_session_turns(&ListSessionTurns {
                session_id: fixture.submitted.turn.session_id.clone(),
                state: None,
                before: None,
                limit: None,
            })
            .unwrap()[0]
            .state,
        "queued"
    );
    assert_eq!(
        service
            .list_session_inputs(&fixture.submitted.turn.session_id)
            .unwrap()[0]
            .status,
        "promoted"
    );
    assert_eq!(
        service
            .get_job(&wanex_system_service::GetJob {
                job_id: fixture.job.id.clone(),
            })
            .unwrap()
            .unwrap()
            .state,
        "ready"
    );
    assert_eq!(
        service.list_budget_grants(&scope_id).unwrap()[0].state,
        "reserved"
    );

    let recovered_job = claim_session_turn_job(&service, "worker_confirm_resumed", 60_000).unwrap();
    let recovered_started = start_test_turn(
        &service,
        &fixture.submitted,
        &recovered_job,
        "worker_confirm_resumed",
    );
    let reused = service
        .begin_tool_execution(&BeginToolExecution {
            session_id: fixture.submitted.turn.session_id,
            turn_id: fixture.submitted.turn.id,
            attempt_id: recovered_started.attempt.id.clone(),
            input_id: fixture.submitted.admission.input_id,
            source_message_id: fixture.source_message_id,
            job_id: recovered_job.id,
            worker_id: "worker_confirm_resumed".to_string(),
            lease_token: recovered_job.lease_token.unwrap(),
            principal_id: fixture.execution.principal_id,
            tool_call_id: fixture.execution.tool_call_id,
            tool_name: fixture.execution.tool_name,
            input: fixture.execution.input,
            descriptor: fixture.execution.descriptor,
            permission: fixture.execution.permission,
            call_presentation: fixture.execution.activity.map(|activity| activity.call),
            state: "running".to_string(),
            idempotency_key: fixture.execution.idempotency_key,
        })
        .unwrap();
    assert!(!reused.created);
    assert!(reused.invocation_attempt.is_none());
    assert_eq!(reused.execution.state, "succeeded");
    assert_eq!(reused.execution.attempt_count, 1);
}

#[test]
fn ambiguous_tool_retry_is_bounded_idempotent_and_fences_old_attempt() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let fixture = prepare_ambiguous_tool(&service, "retry", true, false);
    let resolved = service
        .resolve_tool_execution_recovery(&ResolveToolExecutionRecovery {
            execution_id: fixture.execution.id.clone(),
            expected_recovery_revision: 1,
            decision: "retry".to_string(),
            principal_id: "reconciler".to_string(),
            reason: "remote idempotency key is authoritative".to_string(),
            idempotency_key: "recover:retry:idempotent".to_string(),
            content: None,
            content_digest: None,
            error: None,
        })
        .unwrap();
    assert_eq!(resolved.execution.state, "retry_ready");
    assert_eq!(resolved.recovery_decision.action, "turn_requeued");
    let recovered_job = claim_session_turn_job(&service, "worker_retry_resumed", 60_000).unwrap();
    let recovered_started = start_test_turn(
        &service,
        &fixture.submitted,
        &recovered_job,
        "worker_retry_resumed",
    );
    let retried = service
        .begin_tool_execution(&BeginToolExecution {
            session_id: fixture.submitted.turn.session_id.clone(),
            turn_id: fixture.submitted.turn.id.clone(),
            attempt_id: recovered_started.attempt.id.clone(),
            input_id: fixture.submitted.admission.input_id.clone(),
            source_message_id: fixture.source_message_id,
            job_id: recovered_job.id.clone(),
            worker_id: "worker_retry_resumed".to_string(),
            lease_token: recovered_job.lease_token.clone().unwrap(),
            principal_id: fixture.execution.principal_id.clone(),
            tool_call_id: fixture.execution.tool_call_id.clone(),
            tool_name: fixture.execution.tool_name.clone(),
            input: fixture.execution.input.clone(),
            descriptor: fixture.execution.descriptor.clone(),
            permission: fixture.execution.permission.clone(),
            call_presentation: fixture
                .execution
                .activity
                .as_ref()
                .map(|activity| activity.call.clone()),
            state: "running".to_string(),
            idempotency_key: fixture.execution.idempotency_key.clone(),
        })
        .unwrap();
    let retry_attempt = retried.invocation_attempt.unwrap();
    assert_eq!(retried.execution.attempt_count, 2);
    assert_ne!(retry_attempt.id, fixture.invocation_attempt.id);
    let (late_content, late_content_digest) = tool_json_content(json!({"late": true}));
    let late = service
        .finish_tool_execution(&wanex_system_service::FinishToolExecution {
            session_id: fixture.submitted.turn.session_id.clone(),
            turn_id: fixture.submitted.turn.id.clone(),
            session_attempt_id: fixture.started.attempt.id.clone(),
            input_id: fixture.submitted.admission.input_id.clone(),
            job_id: fixture.job.id.clone(),
            worker_id: fixture.invocation_attempt.worker_id.clone(),
            lease_token: fixture.job.lease_token.clone().unwrap(),
            execution_id: fixture.execution.id.clone(),
            invocation_attempt_id: fixture.invocation_attempt.id.clone(),
            state: "succeeded".to_string(),
            content: Some(late_content),
            content_digest: Some(late_content_digest),
            is_error: Some(false),
            result_presentation: None,
            error: None,
        })
        .unwrap();
    assert!(late.is_none());
    let second_recovery = service
        .require_tool_execution_recovery(&RequireToolExecutionRecovery {
            session_id: fixture.submitted.turn.session_id.clone(),
            turn_id: fixture.submitted.turn.id.clone(),
            session_attempt_id: recovered_started.attempt.id,
            input_id: fixture.submitted.admission.input_id.clone(),
            job_id: recovered_job.id.clone(),
            worker_id: "worker_retry_resumed".to_string(),
            lease_token: recovered_job.lease_token.clone().unwrap(),
            execution_id: retried.execution.id.clone(),
            invocation_attempt_id: retry_attempt.id,
            evidence: json!({
                "type": "ambiguous_tool_outcome",
                "message": "second remote response was also lost"
            }),
        })
        .unwrap()
        .unwrap();
    assert_eq!(second_recovery.execution.recovery_revision, 3);
    let exhausted = service
        .resolve_tool_execution_recovery(&ResolveToolExecutionRecovery {
            execution_id: retried.execution.id,
            expected_recovery_revision: 3,
            decision: "retry".to_string(),
            principal_id: "reconciler".to_string(),
            reason: "request a third physical attempt".to_string(),
            idempotency_key: "recover:retry:exhausted".to_string(),
            content: None,
            content_digest: None,
            error: None,
        })
        .unwrap_err();
    assert!(matches!(exhausted, SystemServiceError::Conflict(_)));
    assert_eq!(
        service
            .get_tool_execution(&fixture.execution.id)
            .unwrap()
            .unwrap()
            .state,
        "recovery_required"
    );

    let unsafe_fixture = prepare_ambiguous_tool(&service, "retry_unsafe", false, false);
    let rejected = service
        .resolve_tool_execution_recovery(&ResolveToolExecutionRecovery {
            execution_id: unsafe_fixture.execution.id.clone(),
            expected_recovery_revision: 1,
            decision: "retry".to_string(),
            principal_id: "reconciler".to_string(),
            reason: "unsafe retry request".to_string(),
            idempotency_key: "recover:retry:unsafe".to_string(),
            content: None,
            content_digest: None,
            error: None,
        })
        .unwrap_err();
    assert!(matches!(rejected, SystemServiceError::Conflict(_)));
    assert_eq!(
        service
            .get_tool_execution(&unsafe_fixture.execution.id)
            .unwrap()
            .unwrap()
            .state,
        "recovery_required"
    );
}

#[test]
fn ambiguous_tool_confirmed_failure_and_abandonment_preserve_truthful_replay() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let failed_fixture = prepare_ambiguous_tool(&service, "confirm_failed", false, false);
    let (failed_content, failed_content_digest) =
        tool_json_content(json!({"error": "remote_rejected"}));
    let confirmed = service
        .resolve_tool_execution_recovery(&ResolveToolExecutionRecovery {
            execution_id: failed_fixture.execution.id.clone(),
            expected_recovery_revision: 1,
            decision: "confirm_failed".to_string(),
            principal_id: "reconciler".to_string(),
            reason: "remote operation log records a rejected request".to_string(),
            idempotency_key: "recover:confirm:failed".to_string(),
            content: Some(failed_content.clone()),
            content_digest: Some(failed_content_digest.clone()),
            error: Some(json!({"code": "REMOTE_REJECTED"})),
        })
        .unwrap();
    assert_eq!(confirmed.execution.state, "failed");
    assert_eq!(confirmed.execution.is_error, Some(true));
    assert_eq!(confirmed.execution.content, Some(failed_content));
    assert_eq!(
        confirmed.execution.content_digest,
        Some(failed_content_digest)
    );
    assert_eq!(confirmed.recovery_decision.action, "turn_requeued");

    let abandon_dir = tempdir().unwrap();
    let abandon_service = SystemService::open(abandon_dir.path()).unwrap();
    let abandoned_fixture = prepare_ambiguous_tool(&abandon_service, "abandon", false, true);
    let scope_id = abandoned_fixture.budget_scope_id.clone().unwrap();
    let abandoned = abandon_service
        .resolve_tool_execution_recovery(&ResolveToolExecutionRecovery {
            execution_id: abandoned_fixture.execution.id.clone(),
            expected_recovery_revision: 1,
            decision: "abandon_turn".to_string(),
            principal_id: "reconciler".to_string(),
            reason: "remote system has no reconciliation endpoint".to_string(),
            idempotency_key: "recover:abandon".to_string(),
            content: None,
            content_digest: None,
            error: None,
        })
        .unwrap();
    assert_eq!(abandoned.execution.state, "failed");
    assert_eq!(abandoned.execution.is_error, Some(true));
    assert_eq!(abandoned.recovery_decision.action, "turn_abandoned");
    let turns = abandon_service
        .list_session_turns(&ListSessionTurns {
            session_id: abandoned_fixture.submitted.turn.session_id.clone(),
            state: None,
            before: None,
            limit: None,
        })
        .unwrap();
    assert_eq!(turns[0].state, "failed");
    assert_eq!(
        abandon_service.list_budget_grants(&scope_id).unwrap()[0].state,
        "committed"
    );
    let messages = abandon_service
        .list_session_messages(&abandoned_fixture.submitted.turn.session_id)
        .unwrap();
    let tool_message = messages
        .iter()
        .find(|message| message.role == "tool")
        .expect("abandonment appends an exact tool result batch");
    assert_eq!(tool_message.content.as_array().unwrap().len(), 1);
    assert_eq!(
        tool_message.content[0]["toolCallId"],
        json!(abandoned_fixture.execution.tool_call_id)
    );
    assert_eq!(
        tool_message.content[0]["content"][0]["value"]["error"],
        json!("tool_outcome_unknown")
    );
    assert_eq!(tool_message.content[0]["isError"], json!(true));
}
