use super::support::{
    begin_test_provider_invocation, claim_session_turn_job, start_test_turn, submit_test_turn,
    test_execution_binding, test_turn_request, TestTurn,
};
use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::{
    AdmitSessionInput, AppendSessionMessage, BeginToolExecution, FailJob, ListSessionAttempts,
    ListSessionTurns, RequestSessionTurnCancel, SessionTurnPageCursor, SettleSessionTurn,
    StartSessionTurnAttempt, SubmitSessionTurn, SystemService, SystemServiceError,
};

#[test]
fn durable_turns_hide_queued_input_and_preserve_canonical_order() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(
            Some("ses_turn_order"),
            Some("Turn order"),
            Some("agent"),
            None,
        )
        .unwrap();

    let first = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_turn_order",
            input_id: "inp_turn_a",
            turn_id: "turn_a",
            job_id: "job_turn_a",
            principal_id: "user_turn",
            idempotency_key: "idem_turn_a",
            text: "first user message",
        },
    );
    let duplicate = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_turn_order",
            input_id: "inp_turn_a",
            turn_id: "turn_a",
            job_id: "job_turn_a",
            principal_id: "user_turn",
            idempotency_key: "idem_turn_a",
            text: "first user message",
        },
    );
    let second = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_turn_order",
            input_id: "inp_turn_b",
            turn_id: "turn_b",
            job_id: "job_turn_b",
            principal_id: "user_turn",
            idempotency_key: "idem_turn_b",
            text: "second user message",
        },
    );

    assert_eq!(duplicate.turn.id, first.turn.id);
    assert_eq!(
        service.list_session_messages("ses_turn_order").unwrap(),
        vec![]
    );

    let first_job = claim_session_turn_job(&service, "worker_turn_a", 60_000).unwrap();
    assert_eq!(first_job.id, first.job.id);
    assert!(claim_session_turn_job(&service, "worker_turn_blocked", 60_000).is_none());

    let first_started = start_test_turn(&service, &first, &first_job, "worker_turn_a");
    let first_invocation = begin_test_provider_invocation(
        &service,
        &first,
        &first_started,
        &first_job,
        "worker_turn_a",
    );
    let messages = service.list_session_messages("ses_turn_order").unwrap();
    assert_eq!(messages.len(), 1);
    assert_eq!(messages[0].turn_id, "turn_a");
    assert_eq!(messages[0].role, "user");
    assert_eq!(messages[0].sequence, 1);
    let inputs = service.list_session_inputs("ses_turn_order").unwrap();
    assert_eq!(
        inputs
            .iter()
            .find(|input| input.id == second.admission.input_id)
            .unwrap()
            .status,
        "admitted"
    );

    let first_settlement = service
        .settle_session_turn(&SettleSessionTurn {
            session_id: "ses_turn_order".to_string(),
            turn_id: first.turn.id.clone(),
            attempt_id: first_started.attempt.id.clone(),
            input_id: first.admission.input_id.clone(),
            job_id: first_job.id.clone(),
            worker_id: "worker_turn_a".to_string(),
            lease_token: first_job.lease_token.clone().unwrap(),
            outcome: "succeeded".to_string(),
            provider_invocation_id: Some(first_invocation.id),
            assistant_message: Some(json!([{
                "type": "text",
                "id": "assistant_turn_a",
                "text": "first assistant reply"
            }])),
            provider_state: Some(json!([{
                "providerId": "fake",
                "modelId": "model_turn_a",
                "kind": "continuation",
                "replayPolicy": "optional",
                "payload": {"token": "state-a"}
            }])),
            result: Some(json!({"steps": 1})),
            error: None,
            reason: None,
        })
        .unwrap();
    assert_eq!(first_settlement.turn.state, "succeeded");
    assert_eq!(first_settlement.job.state, "succeeded");

    let second_job = claim_session_turn_job(&service, "worker_turn_b", 60_000).unwrap();
    assert_eq!(second_job.id, second.job.id);
    let second_started = start_test_turn(&service, &second, &second_job, "worker_turn_b");
    let second_invocation = begin_test_provider_invocation(
        &service,
        &second,
        &second_started,
        &second_job,
        "worker_turn_b",
    );
    service
        .settle_session_turn(&SettleSessionTurn {
            session_id: "ses_turn_order".to_string(),
            turn_id: second.turn.id.clone(),
            attempt_id: second_started.attempt.id,
            input_id: second.admission.input_id.clone(),
            job_id: second_job.id.clone(),
            worker_id: "worker_turn_b".to_string(),
            lease_token: second_job.lease_token.clone().unwrap(),
            outcome: "succeeded".to_string(),
            provider_invocation_id: Some(second_invocation.id),
            assistant_message: Some(json!([{
                "type": "text",
                "id": "assistant_turn_b",
                "text": "second assistant reply"
            }])),
            provider_state: None,
            result: Some(json!({"steps": 1})),
            error: None,
            reason: None,
        })
        .unwrap();

    let messages = service.list_session_messages("ses_turn_order").unwrap();
    assert_eq!(messages.len(), 4);
    assert_eq!(
        messages
            .iter()
            .map(|message| (
                message.sequence,
                message.turn_id.as_str(),
                message.role.as_str()
            ))
            .collect::<Vec<_>>(),
        vec![
            (1, "turn_a", "user"),
            (2, "turn_a", "assistant"),
            (3, "turn_b", "user"),
            (4, "turn_b", "assistant"),
        ]
    );
    assert_eq!(
        messages[1].provider_state,
        Some(json!([{
            "providerId": "fake",
            "modelId": "model_turn_a",
            "kind": "continuation",
            "replayPolicy": "optional",
            "payload": {"token": "state-a"}
        }]))
    );
    assert_eq!(
        messages[0].execution_binding_digest,
        first.turn.execution_binding_digest
    );
    assert_eq!(
        messages[1].execution_binding_digest,
        first.turn.execution_binding_digest
    );
    assert_eq!(
        service
            .list_session_message_window("ses_turn_order", None, Some(2))
            .unwrap()
            .iter()
            .map(|message| message.sequence)
            .collect::<Vec<_>>(),
        vec![3, 4]
    );
    assert_eq!(
        service
            .list_session_message_window("ses_turn_order", Some(4), Some(2))
            .unwrap()
            .iter()
            .map(|message| message.sequence)
            .collect::<Vec<_>>(),
        vec![2, 3]
    );
    assert_eq!(
        service
            .list_session_messages_by_turn_ids("ses_turn_order", &["turn_a".to_string()])
            .unwrap()
            .iter()
            .map(|message| message.sequence)
            .collect::<Vec<_>>(),
        vec![1, 2]
    );
    assert_eq!(
        service
            .list_session_messages_by_turn_ids_window(
                "ses_turn_order",
                &["turn_a".to_string()],
                Some(1)
            )
            .unwrap()
            .iter()
            .map(|message| message.sequence)
            .collect::<Vec<_>>(),
        vec![2]
    );
    assert!(service
        .list_session_messages_by_turn_ids_window(
            "ses_turn_order",
            &["turn_a".to_string()],
            Some(0)
        )
        .is_err());
    assert!(service
        .list_session_messages_by_turn_ids_window(
            "ses_turn_order",
            &["turn_a".to_string()],
            Some(1001)
        )
        .is_err());
    assert!(service
        .list_session_messages_by_turn_ids_window("other_session", &["turn_a".to_string()], Some(1))
        .unwrap()
        .is_empty());
    assert_eq!(
        service
            .list_session_turns_by_ids("ses_turn_order", &["turn_b".to_string()])
            .unwrap()
            .iter()
            .map(|turn| turn.id.as_str())
            .collect::<Vec<_>>(),
        vec!["turn_b"]
    );
    assert!(service
        .list_session_message_window("ses_turn_order", Some(0), Some(2))
        .is_err());
    assert!(service
        .list_session_message_window("ses_turn_order", None, Some(0))
        .is_err());
    assert_eq!(
        service
            .list_session_input_window("ses_turn_order", Some("completed"), Some(1), false)
            .unwrap()
            .iter()
            .map(|input| input.id.as_str())
            .collect::<Vec<_>>(),
        vec!["inp_turn_b"]
    );

    assert!(service
        .list_session_input_window("ses_turn_order", Some("completed"), Some(1), true)
        .unwrap()
        .is_empty());

    let mut invalid_binding = test_execution_binding("invalid");
    invalid_binding["provider"]["modelId"] = json!("tampered");
    let invalid = service.submit_session_turn(&SubmitSessionTurn {
        id: Some("inp_invalid_binding".to_string()),
        turn_id: Some("turn_invalid_binding".to_string()),
        session_id: "ses_turn_order".to_string(),
        principal_id: "user_turn".to_string(),
        queue: None,
        idempotency_key: "idem_invalid_binding".to_string(),
        input_type: Some("user".to_string()),
        content: json!([{"type": "text", "id": "part_invalid", "text": "invalid"}]),
        origin: None,
        intent: None,
        run_control_policy: None,
        expected_turn_id: None,
        job_id: Some("job_invalid_binding".to_string()),
        job_idempotency_key: None,
        execution_binding: invalid_binding,
        max_steps: Some(1),
        history_revision: None,
        regenerates_turn_id: None,
        scheduled_at: None,
        not_before: None,
        priority: None,
        budget_grant_id: None,
    });
    assert!(matches!(
        invalid,
        Err(SystemServiceError::InvalidJobRequest(_))
    ));
}

#[test]
fn follow_up_admission_requires_the_exact_current_session_head() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_follow_up_head"), None, Some("agent"), None)
        .unwrap();

    let parent = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_follow_up_head",
            input_id: "inp_follow_up_parent",
            turn_id: "turn_follow_up_parent",
            job_id: "job_follow_up_parent",
            principal_id: "user_follow_up",
            idempotency_key: "idem_follow_up_parent",
            text: "long running parent",
        },
    );
    let mut follow_up = test_turn_request(TestTurn {
        session_id: "ses_follow_up_head",
        input_id: "inp_follow_up_child",
        turn_id: "turn_follow_up_child",
        job_id: "job_follow_up_child",
        principal_id: "user_follow_up",
        idempotency_key: "idem_follow_up_child",
        text: "summarize after the parent",
    });
    follow_up.origin = Some(json!({
        "kind": "interactive",
        "sourceRef": "guided-follow-up",
        "parentRef": parent.turn.id
    }));
    follow_up.intent = Some("follow_up".to_string());
    follow_up.run_control_policy = Some("queue_after_current".to_string());
    follow_up.expected_turn_id = Some(parent.turn.id.clone());

    let accepted = service.submit_session_turn(&follow_up).unwrap();
    assert_eq!(accepted.turn.state, "queued");

    let mut later_queued_target = test_turn_request(TestTurn {
        session_id: "ses_follow_up_head",
        input_id: "inp_follow_up_later_target",
        turn_id: "turn_follow_up_later_target",
        job_id: "job_follow_up_later_target",
        principal_id: "user_follow_up",
        idempotency_key: "idem_follow_up_later_target",
        text: "must not target a later queued turn",
    });
    later_queued_target.intent = Some("follow_up".to_string());
    later_queued_target.run_control_policy = Some("queue_after_current".to_string());
    later_queued_target.expected_turn_id = Some(accepted.turn.id.clone());
    assert!(matches!(
        service.submit_session_turn(&later_queued_target),
        Err(SystemServiceError::Conflict(_))
    ));
    assert_eq!(
        service
            .list_session_inputs("ses_follow_up_head")
            .unwrap()
            .len(),
        2
    );
    assert_eq!(
        service
            .list_session_turns(&ListSessionTurns {
                session_id: "ses_follow_up_head".to_string(),
                state: None,
                before: None,
                limit: None,
            })
            .unwrap()
            .len(),
        2
    );

    let worker_id = "worker_follow_up_parent";
    let parent_job = claim_session_turn_job(&service, worker_id, 60_000).unwrap();
    assert_eq!(parent_job.id, parent.job.id);
    let started = start_test_turn(&service, &parent, &parent_job, worker_id);
    let invocation =
        begin_test_provider_invocation(&service, &parent, &started, &parent_job, worker_id);
    service
        .settle_session_turn(&SettleSessionTurn {
            session_id: parent.turn.session_id.clone(),
            turn_id: parent.turn.id.clone(),
            attempt_id: started.attempt.id,
            input_id: parent.admission.input_id.clone(),
            job_id: parent_job.id.clone(),
            worker_id: worker_id.to_string(),
            lease_token: parent_job.lease_token.clone().unwrap(),
            outcome: "succeeded".to_string(),
            provider_invocation_id: Some(invocation.id),
            assistant_message: Some(json!([{
                "type": "text",
                "id": "assistant_follow_up_parent",
                "text": "parent complete"
            }])),
            provider_state: None,
            result: Some(json!({"steps": 1})),
            error: None,
            reason: None,
        })
        .unwrap();

    let replayed = service.submit_session_turn(&follow_up).unwrap();
    assert_eq!(replayed.admission.input_id, accepted.admission.input_id);
    assert_eq!(replayed.turn.id, accepted.turn.id);
    assert_eq!(replayed.job.id, accepted.job.id);

    let mut stale_parent = test_turn_request(TestTurn {
        session_id: "ses_follow_up_head",
        input_id: "inp_follow_up_stale_parent",
        turn_id: "turn_follow_up_stale_parent",
        job_id: "job_follow_up_stale_parent",
        principal_id: "user_follow_up",
        idempotency_key: "idem_follow_up_stale_parent",
        text: "stale parent must fail",
    });
    stale_parent.intent = Some("follow_up".to_string());
    stale_parent.run_control_policy = Some("queue_after_current".to_string());
    stale_parent.expected_turn_id = Some(parent.turn.id.clone());
    assert!(matches!(
        service.submit_session_turn(&stale_parent),
        Err(SystemServiceError::Conflict(_))
    ));
    assert_eq!(
        service
            .list_session_inputs("ses_follow_up_head")
            .unwrap()
            .len(),
        2
    );

    let mut invalid_policy = test_turn_request(TestTurn {
        session_id: "ses_follow_up_head",
        input_id: "inp_follow_up_invalid_policy",
        turn_id: "turn_follow_up_invalid_policy",
        job_id: "job_follow_up_invalid_policy",
        principal_id: "user_follow_up",
        idempotency_key: "idem_follow_up_invalid_policy",
        text: "invalid policy",
    });
    invalid_policy.intent = Some("follow_up".to_string());
    invalid_policy.expected_turn_id = Some(accepted.turn.id);
    assert!(matches!(
        service.submit_session_turn(&invalid_policy),
        Err(SystemServiceError::InvalidJobRequest(_))
    ));
}

#[test]
fn exact_turn_job_input_identity_cannot_be_swapped() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_exact_turn"), None, Some("agent"), None)
        .unwrap();
    let first = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_exact_turn",
            input_id: "inp_exact_a",
            turn_id: "turn_exact_a",
            job_id: "job_exact_a",
            principal_id: "user_exact",
            idempotency_key: "idem_exact_a",
            text: "first",
        },
    );
    let second = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_exact_turn",
            input_id: "inp_exact_b",
            turn_id: "turn_exact_b",
            job_id: "job_exact_b",
            principal_id: "user_exact",
            idempotency_key: "idem_exact_b",
            text: "second",
        },
    );
    let job = claim_session_turn_job(&service, "worker_exact", 60_000).unwrap();

    let swapped = service.start_session_turn_attempt(&StartSessionTurnAttempt {
        session_id: "ses_exact_turn".to_string(),
        turn_id: first.turn.id.clone(),
        input_id: second.admission.input_id.clone(),
        job_id: job.id.clone(),
        worker_id: "worker_exact".to_string(),
        lease_token: job.lease_token.clone().unwrap(),
    });
    assert!(matches!(swapped, Err(SystemServiceError::Invariant(_))));
    assert!(service
        .list_session_messages("ses_exact_turn")
        .unwrap()
        .is_empty());

    let started = start_test_turn(&service, &first, &job, "worker_exact");
    let invocation =
        begin_test_provider_invocation(&service, &first, &started, &job, "worker_exact");
    assert_eq!(
        started.input_message.input_id.as_deref(),
        Some("inp_exact_a")
    );
    service
        .settle_session_turn(&SettleSessionTurn {
            session_id: "ses_exact_turn".to_string(),
            turn_id: first.turn.id,
            attempt_id: started.attempt.id,
            input_id: first.admission.input_id,
            job_id: job.id,
            worker_id: "worker_exact".to_string(),
            lease_token: job.lease_token.unwrap(),
            outcome: "succeeded".to_string(),
            provider_invocation_id: Some(invocation.id),
            assistant_message: Some(json!([{
                "type": "text",
                "id": "assistant_exact",
                "text": "done"
            }])),
            provider_state: None,
            result: None,
            error: None,
            reason: None,
        })
        .unwrap();
}

#[test]
fn different_sessions_can_own_turn_leases_concurrently() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    for session_id in ["ses_parallel_a", "ses_parallel_b"] {
        service
            .create_session(Some(session_id), None, Some("agent"), None)
            .unwrap();
    }
    let first = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_parallel_a",
            input_id: "inp_parallel_a",
            turn_id: "turn_parallel_a",
            job_id: "job_parallel_a",
            principal_id: "user_parallel",
            idempotency_key: "idem_parallel_a",
            text: "first",
        },
    );
    let second = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_parallel_b",
            input_id: "inp_parallel_b",
            turn_id: "turn_parallel_b",
            job_id: "job_parallel_b",
            principal_id: "user_parallel",
            idempotency_key: "idem_parallel_b",
            text: "second",
        },
    );

    let first_job = claim_session_turn_job(&service, "worker_parallel_a", 60_000).unwrap();
    let second_job = claim_session_turn_job(&service, "worker_parallel_b", 60_000).unwrap();
    assert_ne!(first_job.concurrency_key, second_job.concurrency_key);
    let first_started = start_test_turn(&service, &first, &first_job, "worker_parallel_a");
    let second_started = start_test_turn(&service, &second, &second_job, "worker_parallel_b");

    assert_eq!(first_started.turn.state, "running");
    assert_eq!(second_started.turn.state, "running");
}

#[test]
fn queued_cancel_is_terminal_but_running_cancel_waits_for_owner() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_cancel_queued"), None, Some("agent"), None)
        .unwrap();
    let queued = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_cancel_queued",
            input_id: "inp_cancel_queued",
            turn_id: "turn_cancel_queued",
            job_id: "job_cancel_queued",
            principal_id: "user_cancel",
            idempotency_key: "idem_cancel_queued",
            text: "queued",
        },
    );
    let cancelled = service
        .request_session_turn_cancel(&RequestSessionTurnCancel {
            session_id: queued.turn.session_id.clone(),
            turn_id: queued.turn.id.clone(),
            input_id: queued.admission.input_id.clone(),
            job_id: queued.job.id.clone(),
            reason: "cancel before start".to_string(),
        })
        .unwrap();
    assert_eq!(cancelled.status, "cancelled");
    assert_eq!(cancelled.turn.unwrap().state, "cancelled");
    assert_eq!(cancelled.job.unwrap().state, "cancelled");
    assert_eq!(
        service.list_session_inputs("ses_cancel_queued").unwrap()[0].status,
        "cancelled"
    );
    assert!(service
        .list_session_messages("ses_cancel_queued")
        .unwrap()
        .is_empty());

    service
        .create_session(Some("ses_cancel_running"), None, Some("agent"), None)
        .unwrap();
    let running = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_cancel_running",
            input_id: "inp_cancel_running",
            turn_id: "turn_cancel_running",
            job_id: "job_cancel_running",
            principal_id: "user_cancel",
            idempotency_key: "idem_cancel_running",
            text: "running",
        },
    );
    let job = claim_session_turn_job(&service, "worker_cancel_running", 60_000).unwrap();
    let started = start_test_turn(&service, &running, &job, "worker_cancel_running");
    let requested = service
        .request_session_turn_cancel(&RequestSessionTurnCancel {
            session_id: running.turn.session_id.clone(),
            turn_id: running.turn.id.clone(),
            input_id: running.admission.input_id.clone(),
            job_id: running.job.id.clone(),
            reason: "cancel at safe point".to_string(),
        })
        .unwrap();
    assert_eq!(requested.status, "cancel_requested");
    assert_eq!(requested.turn.as_ref().unwrap().state, "cancel_requested");
    assert_eq!(requested.job.as_ref().unwrap().state, "running");

    let duplicate = service
        .request_session_turn_cancel(&RequestSessionTurnCancel {
            session_id: running.turn.session_id.clone(),
            turn_id: running.turn.id.clone(),
            input_id: running.admission.input_id.clone(),
            job_id: running.job.id.clone(),
            reason: "different duplicate reason".to_string(),
        })
        .unwrap();
    assert_eq!(duplicate.status, "cancel_requested");
    assert_eq!(
        duplicate.turn.as_ref().unwrap().cancel_reason.as_deref(),
        Some("cancel at safe point")
    );

    let settlement = service
        .settle_session_turn(&SettleSessionTurn {
            session_id: running.turn.session_id,
            turn_id: running.turn.id,
            attempt_id: started.attempt.id,
            input_id: running.admission.input_id,
            job_id: job.id,
            worker_id: "worker_cancel_running".to_string(),
            lease_token: job.lease_token.unwrap(),
            outcome: "cancelled".to_string(),
            provider_invocation_id: None,
            assistant_message: None,
            provider_state: None,
            result: None,
            error: None,
            reason: Some("cancel at safe point".to_string()),
        })
        .unwrap();
    assert_eq!(settlement.turn.state, "cancelled");
    assert_eq!(settlement.job.state, "cancelled");
}

#[test]
fn worker_failure_settles_unstarted_and_promoted_turns_atomically() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_fail_before"), None, Some("agent"), None)
        .unwrap();
    let before = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_fail_before",
            input_id: "inp_fail_before",
            turn_id: "turn_fail_before",
            job_id: "job_fail_before",
            principal_id: "user_fail",
            idempotency_key: "idem_fail_before",
            text: "before",
        },
    );
    let before_job = claim_session_turn_job(&service, "worker_fail_before", 60_000).unwrap();
    let failed_job = service
        .fail_job(&FailJob {
            job_id: before_job.id.clone(),
            worker_id: "worker_fail_before".to_string(),
            lease_token: before_job.lease_token.unwrap(),
            error: json!({"message": "handler rejected payload"}),
        })
        .unwrap()
        .unwrap();
    assert_eq!(failed_job.state, "failed");
    assert_eq!(
        service
            .list_session_turns(&ListSessionTurns {
                session_id: "ses_fail_before".to_string(),
                state: None,
                before: None,
                limit: None,
            })
            .unwrap()[0]
            .state,
        "failed"
    );
    assert_eq!(
        service.list_session_inputs("ses_fail_before").unwrap()[0].status,
        "failed"
    );
    assert!(service
        .list_session_attempts(&ListSessionAttempts {
            turn_id: before.turn.id,
        })
        .unwrap()
        .is_empty());

    service
        .create_session(Some("ses_fail_after"), None, Some("agent"), None)
        .unwrap();
    let after = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_fail_after",
            input_id: "inp_fail_after",
            turn_id: "turn_fail_after",
            job_id: "job_fail_after",
            principal_id: "user_fail",
            idempotency_key: "idem_fail_after",
            text: "after",
        },
    );
    let after_job = claim_session_turn_job(&service, "worker_fail_after", 60_000).unwrap();
    let started = start_test_turn(&service, &after, &after_job, "worker_fail_after");
    let provider_invocation =
        begin_test_provider_invocation(&service, &after, &started, &after_job, "worker_fail_after");
    let failed_job = service
        .fail_job(&FailJob {
            job_id: after_job.id.clone(),
            worker_id: "worker_fail_after".to_string(),
            lease_token: after_job.lease_token.unwrap(),
            error: json!({"message": "escaped after provider output"}),
        })
        .unwrap()
        .unwrap();
    assert_eq!(failed_job.state, "failed");
    let turn = service
        .list_session_turns(&ListSessionTurns {
            session_id: "ses_fail_after".to_string(),
            state: None,
            before: None,
            limit: None,
        })
        .unwrap()
        .pop()
        .unwrap();
    assert_eq!(turn.state, "recovery_required");
    let attempt = service
        .list_session_attempts(&ListSessionAttempts {
            turn_id: after.turn.id.clone(),
        })
        .unwrap()
        .pop()
        .unwrap();
    assert_eq!(attempt.id, started.attempt.id);
    assert_eq!(attempt.state, "recovery_required");
    let stored_invocation = service
        .list_provider_invocations(&wanex_system_service::ListProviderInvocations {
            session_id: None,
            turn_id: Some(after.turn.id),
        })
        .unwrap()
        .pop()
        .unwrap();
    assert_eq!(stored_invocation.id, provider_invocation.id);
    assert_eq!(stored_invocation.state, "ambiguous");
    assert_eq!(
        service.list_session_inputs("ses_fail_after").unwrap()[0].status,
        "failed"
    );
}

#[test]
fn tool_execution_is_fenced_by_canonical_source_message() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_tool_fence"), None, Some("agent"), None)
        .unwrap();
    let submitted = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_tool_fence",
            input_id: "inp_tool_fence",
            turn_id: "turn_tool_fence",
            job_id: "job_tool_fence",
            principal_id: "user_tool",
            idempotency_key: "idem_tool_fence",
            text: "tool",
        },
    );
    let job = claim_session_turn_job(&service, "worker_tool_fence", 60_000).unwrap();
    let started = start_test_turn(&service, &submitted, &job, "worker_tool_fence");
    let source = service
        .append_session_message(&AppendSessionMessage {
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id.clone(),
            attempt_id: started.attempt.id.clone(),
            input_id: submitted.admission.input_id.clone(),
            job_id: job.id.clone(),
            worker_id: "worker_tool_fence".to_string(),
            lease_token: job.lease_token.clone().unwrap(),
            idempotency_key: "tool-source".to_string(),
            role: "assistant".to_string(),
            content: json!([{
                "type": "tool_call",
                "id": "part_call_read",
                "toolCallId": "call_read",
                "toolName": "workspace_read",
                "input": {"path": "README.md"}
            }]),
            provider_state: None,
        })
        .unwrap()
        .unwrap();

    let request = BeginToolExecution {
        session_id: submitted.turn.session_id.clone(),
        turn_id: submitted.turn.id.clone(),
        attempt_id: started.attempt.id.clone(),
        input_id: submitted.admission.input_id.clone(),
        source_message_id: source.id.clone(),
        job_id: job.id.clone(),
        worker_id: "worker_tool_fence".to_string(),
        lease_token: job.lease_token.clone().unwrap(),
        principal_id: "user_tool".to_string(),
        tool_call_id: "call_read".to_string(),
        tool_name: "workspace_read".to_string(),
        input: json!({"path": "README.md"}),
        descriptor: json!({"name": "workspace_read", "risk": "read_only", "idempotent": true}),
        permission: json!({"status": "deny", "reason": "policy"}),
        call_presentation: None,
        state: "denied".to_string(),
        idempotency_key: "tool:source:call_read".to_string(),
    };
    let first = service.begin_tool_execution(&request).unwrap();
    let duplicate = service.begin_tool_execution(&request).unwrap();
    assert!(first.created);
    assert!(!duplicate.created);
    assert_eq!(first.execution.id, duplicate.execution.id);
    assert_eq!(first.execution.state, "denied");
    assert_eq!(first.execution.attempt_count, 0);
    assert!(first.execution.current_invocation_attempt_id.is_none());
    assert!(first.execution.finished_at.is_some());

    let missing_call = service.begin_tool_execution(&BeginToolExecution {
        tool_call_id: "call_missing".to_string(),
        idempotency_key: "tool:source:call_missing".to_string(),
        ..request
    });
    assert!(matches!(
        missing_call,
        Err(SystemServiceError::Invariant(_))
    ));
}

#[test]
fn pages_session_turns_without_omissions_when_creation_timestamps_tie() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_turn_tie_page"), None, Some("agent"), None)
        .unwrap();
    for suffix in ["a", "b", "c"] {
        submit_test_turn(
            &service,
            TestTurn {
                session_id: "ses_turn_tie_page",
                input_id: &format!("inp_turn_page_{suffix}"),
                turn_id: &format!("turn_page_{suffix}"),
                job_id: &format!("job_turn_page_{suffix}"),
                principal_id: "principal_turn_page",
                idempotency_key: &format!("turn-page:{suffix}"),
                text: suffix,
            },
        );
    }
    let connection = rusqlite::Connection::open(service.db_path()).unwrap();
    connection
        .execute(
            "UPDATE session_turn SET created_at = 42, updated_at = 42
             WHERE session_id = ?",
            ["ses_turn_tie_page"],
        )
        .unwrap();

    let first_page = service
        .list_session_turns(&ListSessionTurns {
            session_id: "ses_turn_tie_page".to_string(),
            state: None,
            before: None,
            limit: Some(2),
        })
        .unwrap();
    assert_eq!(
        first_page
            .iter()
            .map(|turn| turn.id.as_str())
            .collect::<Vec<_>>(),
        vec!["turn_page_b", "turn_page_c"]
    );

    let second_page = service
        .list_session_turns(&ListSessionTurns {
            session_id: "ses_turn_tie_page".to_string(),
            state: None,
            before: Some(SessionTurnPageCursor {
                created_at: first_page[0].created_at,
                turn_id: first_page[0].id.clone(),
            }),
            limit: Some(2),
        })
        .unwrap();
    assert_eq!(
        second_page
            .iter()
            .map(|turn| turn.id.as_str())
            .collect::<Vec<_>>(),
        vec!["turn_page_a"]
    );
    assert_eq!(
        service
            .list_session_turns(&ListSessionTurns {
                session_id: "ses_turn_tie_page".to_string(),
                state: None,
                before: None,
                limit: None,
            })
            .unwrap()
            .iter()
            .map(|turn| turn.id.as_str())
            .collect::<Vec<_>>(),
        vec!["turn_page_a", "turn_page_b", "turn_page_c"]
    );
}

#[test]
fn promotes_a_durable_session_input_into_one_idempotent_turn() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_admitted_input"), None, Some("agent"), None)
        .unwrap();

    let request = test_turn_request(TestTurn {
        session_id: "ses_admitted_input",
        input_id: "inp_admitted_input",
        turn_id: "turn_admitted_input",
        job_id: "job_admitted_input",
        principal_id: "principal_admitted_input",
        idempotency_key: "admitted-input:turn",
        text: "promote this admitted input",
    });
    service
        .admit_session_input(&AdmitSessionInput {
            id: request.id.clone(),
            session_id: request.session_id.clone(),
            principal_id: request.principal_id.clone(),
            idempotency_key: request.idempotency_key.clone(),
            input_type: request.input_type.clone(),
            content: request.content.clone(),
            origin: request.origin.clone(),
            intent: request.intent.clone(),
        })
        .unwrap();

    let promoted = service.submit_session_turn(&request).unwrap();
    assert_eq!(promoted.admission.input_id, "inp_admitted_input");
    assert_eq!(promoted.turn.id, "turn_admitted_input");
    assert_eq!(promoted.turn.primary_input_id, "inp_admitted_input");
    assert_eq!(promoted.turn.job_id, "job_admitted_input");
    assert_eq!(
        service
            .list_session_inputs("ses_admitted_input")
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        service
            .list_session_turns(&ListSessionTurns {
                session_id: "ses_admitted_input".to_string(),
                state: None,
                before: None,
                limit: None,
            })
            .unwrap()
            .len(),
        1
    );

    let replayed = service.submit_session_turn(&request).unwrap();
    assert_eq!(replayed.admission.input_id, promoted.admission.input_id);
    assert_eq!(replayed.turn.id, promoted.turn.id);
    assert_eq!(replayed.job.id, promoted.job.id);
}
