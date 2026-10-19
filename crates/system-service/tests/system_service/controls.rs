use super::support::{
    begin_test_provider_invocation, claim_session_turn_job, shorten_test_job_lease,
    start_test_turn, submit_test_turn, TestTurn,
};
use serde_json::json;
use std::time::Duration;
use tempfile::tempdir;
use wanex_system_service::{
    ApplySessionTurnControl, InterruptSessionTurn, ListSessionTurnControls, ListSessionTurns,
    QueryEvents, SettleSessionTurn, SteerSessionTurn, SystemService, SystemServiceError,
};

#[test]
fn turn_controls_require_exact_attempt_and_owner_lease() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_turn_control"), None, Some("agent"), None)
        .unwrap();
    let submitted = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_turn_control",
            input_id: "inp_turn_control",
            turn_id: "turn_control",
            job_id: "job_turn_control",
            principal_id: "user_control",
            idempotency_key: "idem_turn_control",
            text: "control",
        },
    );
    let job = claim_session_turn_job(&service, "worker_turn_control", 60_000).unwrap();
    let started = start_test_turn(&service, &submitted, &job, "worker_turn_control");

    let rejected = service.steer_session_turn(&SteerSessionTurn {
        session_id: submitted.turn.session_id.clone(),
        principal_id: "user_control".to_string(),
        expected_turn_id: submitted.turn.id.clone(),
        expected_attempt_id: "attempt_wrong".to_string(),
        idempotency_key: "steer_wrong".to_string(),
        content: json!([{"type": "text", "id": "part_wrong", "text": "wrong"}]),
        origin: None,
        metadata: None,
    });
    assert!(matches!(rejected, Err(SystemServiceError::Invariant(_))));

    service
        .steer_session_turn(&SteerSessionTurn {
            session_id: submitted.turn.session_id.clone(),
            principal_id: "user_control".to_string(),
            expected_turn_id: submitted.turn.id.clone(),
            expected_attempt_id: started.attempt.id.clone(),
            idempotency_key: "steer_valid".to_string(),
            content: json!([{"type": "text", "id": "part_steer", "text": "focus tests"}]),
            origin: Some(json!({"kind": "interactive"})),
            metadata: None,
        })
        .unwrap();
    let steer = service
        .list_session_turn_controls(&ListSessionTurnControls {
            session_id: submitted.turn.session_id.clone(),
            turn_id: Some(submitted.turn.id.clone()),
            attempt_id: Some(started.attempt.id.clone()),
            kind: Some("steer".to_string()),
            status: Some("pending".to_string()),
            limit: Some(10),
        })
        .unwrap()
        .pop()
        .unwrap();
    assert!(service
        .apply_session_turn_control(&ApplySessionTurnControl {
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id.clone(),
            attempt_id: started.attempt.id.clone(),
            control_id: steer.id.clone(),
            job_id: job.id.clone(),
            worker_id: "worker_wrong".to_string(),
            lease_token: job.lease_token.clone().unwrap(),
        })
        .unwrap()
        .is_none());
    let applied = service
        .apply_session_turn_control(&ApplySessionTurnControl {
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id.clone(),
            attempt_id: started.attempt.id.clone(),
            control_id: steer.id,
            job_id: job.id.clone(),
            worker_id: "worker_turn_control".to_string(),
            lease_token: job.lease_token.clone().unwrap(),
        })
        .unwrap()
        .unwrap();
    assert_eq!(applied.effect, "steer_promoted_input");

    service
        .interrupt_session_turn(&InterruptSessionTurn {
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id.clone(),
            attempt_id: started.attempt.id.clone(),
            reason: "stop".to_string(),
            principal_id: Some("user_control".to_string()),
            idempotency_key: Some("interrupt_valid".to_string()),
            origin: None,
            metadata: None,
        })
        .unwrap();
    let interrupt = service
        .list_session_turn_controls(&ListSessionTurnControls {
            session_id: submitted.turn.session_id.clone(),
            turn_id: Some(submitted.turn.id.clone()),
            attempt_id: Some(started.attempt.id.clone()),
            kind: Some("interrupt".to_string()),
            status: Some("pending".to_string()),
            limit: Some(10),
        })
        .unwrap()
        .pop()
        .unwrap();
    let applied = service
        .apply_session_turn_control(&ApplySessionTurnControl {
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id.clone(),
            attempt_id: started.attempt.id.clone(),
            control_id: interrupt.id,
            job_id: job.id.clone(),
            worker_id: "worker_turn_control".to_string(),
            lease_token: job.lease_token.clone().unwrap(),
        })
        .unwrap()
        .unwrap();
    assert_eq!(applied.effect, "interrupt_requested_cancel");

    let control_events = service
        .query_events(QueryEvents {
            source_message_ids: None,
            event_type: None,
            session_id: Some(submitted.turn.session_id.clone()),
            plan_proposal_id: None,
            objective_id: None,
            after_occurred_at: None,
            after_event_id: None,
            limit: Some(20),
        })
        .unwrap();
    let control_event_types = control_events
        .iter()
        .map(|event| event.event_type.as_str())
        .collect::<Vec<_>>();
    assert!(control_event_types.contains(&"session.turn.steer_accepted"));
    assert!(control_event_types.contains(&"session.turn.interrupt_requested"));
    assert!(control_event_types.contains(&"session.turn.control_applied"));

    let turn = service
        .list_session_turns(&ListSessionTurns {
            session_id: submitted.turn.session_id.clone(),
            state: None,
            before: None,
            limit: None,
        })
        .unwrap()
        .pop()
        .unwrap();
    assert_eq!(turn.state, "cancel_requested");
    assert_eq!(job.state, "running");
}

#[test]
fn pending_steer_survives_safe_provider_checkpoint_recovery() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_steer_recovery"), None, Some("agent"), None)
        .unwrap();
    let submitted = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_steer_recovery",
            input_id: "inp_steer_recovery",
            turn_id: "turn_steer_recovery",
            job_id: "job_steer_recovery",
            principal_id: "user_steer_recovery",
            idempotency_key: "idem_steer_recovery",
            text: "initial",
        },
    );
    let first_job = claim_session_turn_job(&service, "worker_steer_old", 60_000).unwrap();
    let first_started = start_test_turn(&service, &submitted, &first_job, "worker_steer_old");
    service
        .steer_session_turn(&SteerSessionTurn {
            session_id: submitted.turn.session_id.clone(),
            principal_id: "user_steer_recovery".to_string(),
            expected_turn_id: submitted.turn.id.clone(),
            expected_attempt_id: first_started.attempt.id.clone(),
            idempotency_key: "steer_recovery".to_string(),
            content: json!([{
                "type": "text",
                "id": "part_steer_recovery",
                "text": "adjusted"
            }]),
            origin: None,
            metadata: None,
        })
        .unwrap();
    let invocation = begin_test_provider_invocation(
        &service,
        &submitted,
        &first_started,
        &first_job,
        "worker_steer_old",
    );
    let skipped_control = service.settle_session_turn(&SettleSessionTurn {
        session_id: submitted.turn.session_id.clone(),
        turn_id: submitted.turn.id.clone(),
        attempt_id: first_started.attempt.id.clone(),
        input_id: submitted.admission.input_id.clone(),
        job_id: first_job.id.clone(),
        worker_id: "worker_steer_old".to_string(),
        lease_token: first_job.lease_token.clone().unwrap(),
        outcome: "succeeded".to_string(),
        provider_invocation_id: Some(invocation.id.clone()),
        assistant_message: Some(json!([{
            "type": "text",
            "id": "assistant_skipped_steer",
            "text": "before steer"
        }])),
        provider_state: None,
        result: None,
        error: None,
        reason: None,
    });
    assert!(matches!(
        skipped_control,
        Err(SystemServiceError::Invariant(_))
    ));
    service
        .finish_provider_invocation(&wanex_system_service::FinishProviderInvocation {
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id.clone(),
            attempt_id: first_started.attempt.id.clone(),
            input_id: submitted.admission.input_id.clone(),
            job_id: first_job.id.clone(),
            worker_id: "worker_steer_old".to_string(),
            lease_token: first_job.lease_token.clone().unwrap(),
            invocation_id: invocation.id,
            outcome: "succeeded".to_string(),
            assistant_message: Some(json!([{
                "type": "text",
                "id": "assistant_steer_checkpoint",
                "text": "before steer"
            }])),
            provider_state: None,
            provider_request_id: None,
            error: None,
        })
        .unwrap();

    shorten_test_job_lease(&service, &first_job, "worker_steer_old");
    std::thread::sleep(Duration::from_millis(20));
    let recovered_job = claim_session_turn_job(&service, "worker_steer_new", 60_000).unwrap();
    assert_eq!(recovered_job.id, first_job.id);
    let recovered_started =
        start_test_turn(&service, &submitted, &recovered_job, "worker_steer_new");
    let pending = service
        .list_session_turn_controls(&ListSessionTurnControls {
            session_id: submitted.turn.session_id.clone(),
            turn_id: Some(submitted.turn.id.clone()),
            attempt_id: Some(recovered_started.attempt.id.clone()),
            kind: Some("steer".to_string()),
            status: Some("pending".to_string()),
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0].idempotency_key, "steer_recovery");
    let applied = service
        .apply_session_turn_control(&ApplySessionTurnControl {
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id.clone(),
            attempt_id: recovered_started.attempt.id.clone(),
            control_id: pending[0].id.clone(),
            job_id: recovered_job.id,
            worker_id: "worker_steer_new".to_string(),
            lease_token: recovered_job.lease_token.unwrap(),
        })
        .unwrap()
        .unwrap();
    assert_eq!(applied.effect, "steer_promoted_input");

    let messages = service
        .list_session_messages(&submitted.turn.session_id)
        .unwrap();
    assert_eq!(
        messages
            .iter()
            .map(|message| message.role.as_str())
            .collect::<Vec<_>>(),
        vec!["user", "assistant", "user"]
    );
    assert_eq!(
        messages[2].input_id.as_deref(),
        applied.control.input_id.as_deref()
    );
}
