use super::{
    support::test_execution_binding,
    team_support::{assert_team_round_result, create_team_delivery_fixture},
};
use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::{
    ClaimJob, CompleteJob, FailJob, FailTeamDeliveryMaterialization, ListSessionTurns,
    MaterializeTeamDelivery, QueryEvents, SchedulerJobKind, SystemService, SystemServiceError,
    UpdateTeamParticipantState,
};

#[test]
fn materializes_team_delivery_with_exact_child_turn_and_replay_fencing() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let fixture = create_team_delivery_fixture(&service, "materialize");

    let context = service
        .get_team_delivery_materialization_context(&fixture.delivery_id)
        .unwrap()
        .expect("routed delivery must expose materialization context");
    assert_eq!(context.conversation.id, fixture.conversation_id);
    assert_eq!(context.participant.id, fixture.participant_id);
    assert_eq!(
        context.participant.agent_session_id.as_deref(),
        Some(fixture.session_id.as_str())
    );
    assert_eq!(context.message.id, fixture.message_id);
    assert_eq!(context.delivery.target_session_id, fixture.session_id);
    assert_eq!(context.dispatch_job.id, fixture.dispatch_job_id);
    assert_eq!(context.child_plan.session_id, fixture.session_id);
    assert_eq!(
        context.child_plan.input_id,
        format!("inp_team_{}", fixture.delivery_id)
    );
    assert_eq!(
        context.child_plan.turn_id,
        format!("turn_team_{}", fixture.delivery_id)
    );
    assert_eq!(
        context.child_plan.job_id,
        format!("job_team_turn_{}", fixture.delivery_id)
    );
    assert_eq!(context.child_plan.content, context.message.content);
    assert_eq!(
        context.child_plan.origin["metadata"]["teamDeliveryId"],
        fixture.delivery_id
    );

    let generic_completion = service
        .complete_job(&CompleteJob {
            job_id: fixture.dispatch_job_id.clone(),
            worker_id: "team_materializer".to_string(),
            lease_token: "not_claimed".to_string(),
            result: None,
        })
        .unwrap_err();
    assert!(matches!(
        generic_completion,
        SystemServiceError::InvalidJobRequest(_)
    ));

    let claimed = service
        .claim_job(&ClaimJob {
            worker_id: "team_materializer".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::TeamDelivery]),
            queues: None,
        })
        .unwrap()
        .expect("team delivery dispatch job must be claimable");
    let lease_token = claimed
        .lease_token
        .clone()
        .expect("claimed dispatch job must have a lease token");
    let binding = test_execution_binding("team_materialize");
    let request = MaterializeTeamDelivery {
        delivery_id: fixture.delivery_id.clone(),
        dispatch_job_id: fixture.dispatch_job_id.clone(),
        worker_id: "team_materializer".to_string(),
        lease_token: lease_token.clone(),
        execution_binding: binding.clone(),
        max_steps: Some(9),
        child_priority: Some(4),
    };

    let stale = service
        .materialize_team_delivery(&MaterializeTeamDelivery {
            lease_token: "stale_lease".to_string(),
            ..request.clone()
        })
        .unwrap_err();
    assert!(matches!(stale, SystemServiceError::Invariant(_)));
    assert!(service
        .list_session_inputs(&fixture.session_id)
        .unwrap()
        .is_empty());
    assert!(service
        .list_session_turns(&ListSessionTurns {
            session_id: fixture.session_id.clone(),
            state: None,
            before: None,
            limit: None,
        })
        .unwrap()
        .is_empty());

    let materialized = service.materialize_team_delivery(&request).unwrap();
    assert!(materialized.created);
    assert_eq!(materialized.delivery.state, "dispatched");
    assert_eq!(materialized.dispatch_job.state, "succeeded");
    assert_eq!(materialized.submission.turn.session_id, fixture.session_id);
    assert_eq!(materialized.submission.turn.max_steps, 9);
    assert_eq!(materialized.submission.turn.execution_binding, binding);
    assert_eq!(materialized.submission.job.kind, "session.turn");
    assert_eq!(materialized.submission.job.priority, 4);
    assert_eq!(
        materialized.delivery.child_input_id.as_deref(),
        Some(format!("inp_team_{}", fixture.delivery_id).as_str())
    );
    assert_eq!(
        materialized.delivery.child_turn_id.as_deref(),
        Some(format!("turn_team_{}", fixture.delivery_id).as_str())
    );
    assert_eq!(
        materialized.delivery.child_turn_job_id.as_deref(),
        Some(format!("job_team_turn_{}", fixture.delivery_id).as_str())
    );

    let replay = service.materialize_team_delivery(&request).unwrap();
    assert!(!replay.created);
    assert_eq!(replay.delivery, materialized.delivery);
    assert_eq!(replay.submission.turn.id, materialized.submission.turn.id);
    assert_eq!(replay.submission.job.id, materialized.submission.job.id);

    let changed_binding = service
        .materialize_team_delivery(&MaterializeTeamDelivery {
            execution_binding: test_execution_binding("team_materialize_changed"),
            ..request
        })
        .unwrap_err();
    assert!(matches!(changed_binding, SystemServiceError::Invariant(_)));
}

#[test]
fn rejects_team_delivery_materialization_after_participant_binding_changes() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let fixture = create_team_delivery_fixture(&service, "stale_participant");
    let claimed = service
        .claim_job(&ClaimJob {
            worker_id: "team_stale_participant_worker".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::TeamDelivery]),
            queues: None,
        })
        .unwrap()
        .expect("stale participant delivery must be claimable");
    service
        .update_team_participant_state(&UpdateTeamParticipantState {
            participant_id: fixture.participant_id.clone(),
            state: "muted".to_string(),
        })
        .unwrap();

    let error = service
        .materialize_team_delivery(&MaterializeTeamDelivery {
            delivery_id: fixture.delivery_id.clone(),
            dispatch_job_id: fixture.dispatch_job_id,
            worker_id: "team_stale_participant_worker".to_string(),
            lease_token: claimed.lease_token.unwrap(),
            execution_binding: test_execution_binding("team_stale_participant"),
            max_steps: None,
            child_priority: None,
        })
        .unwrap_err();
    assert!(matches!(error, SystemServiceError::Invariant(message)
        if message.contains("participant/session binding is no longer active")));
    assert!(service
        .list_session_turns(&ListSessionTurns {
            session_id: fixture.session_id,
            state: None,
            before: None,
            limit: None,
        })
        .unwrap()
        .is_empty());
    assert_eq!(
        service
            .get_team_delivery_materialization_context(&fixture.delivery_id)
            .unwrap()
            .unwrap()
            .delivery
            .state,
        "queued"
    );
}

#[test]
fn synchronizes_team_delivery_retry_failure_and_cancellation() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let retry_fixture = create_team_delivery_fixture(&service, "retry");
    let first_claim = service
        .claim_job(&ClaimJob {
            worker_id: "team_retry_one".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::TeamDelivery]),
            queues: None,
        })
        .unwrap()
        .expect("retry dispatch job must be claimable");
    let first_error = json!({ "type": "resolver", "message": "temporary" });
    let retry = service
        .fail_team_delivery_materialization(&FailTeamDeliveryMaterialization {
            delivery_id: retry_fixture.delivery_id.clone(),
            dispatch_job_id: retry_fixture.dispatch_job_id.clone(),
            worker_id: "team_retry_one".to_string(),
            lease_token: first_claim.lease_token.unwrap(),
            error: first_error.clone(),
        })
        .unwrap();
    assert_eq!(retry.dispatch_job.state, "retry_scheduled");
    assert_eq!(retry.delivery.state, "queued");
    assert_eq!(retry.delivery.last_error, Some(first_error));

    let conn = rusqlite::Connection::open(service.db_path()).unwrap();
    conn.execute(
        "UPDATE scheduler_job SET not_before = 0, max_attempts = 2 WHERE id = ?",
        rusqlite::params![retry_fixture.dispatch_job_id],
    )
    .unwrap();
    let second_claim = service
        .claim_job(&ClaimJob {
            worker_id: "team_retry_two".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::TeamDelivery]),
            queues: None,
        })
        .unwrap()
        .expect("retried dispatch job must be claimable");
    let terminal_error = json!({ "type": "resolver", "message": "terminal" });
    let failed_request = FailTeamDeliveryMaterialization {
        delivery_id: retry_fixture.delivery_id.clone(),
        dispatch_job_id: retry_fixture.dispatch_job_id.clone(),
        worker_id: "team_retry_two".to_string(),
        lease_token: second_claim.lease_token.unwrap(),
        error: terminal_error.clone(),
    };
    let failed = service
        .fail_team_delivery_materialization(&failed_request)
        .unwrap();
    assert_eq!(failed.dispatch_job.state, "failed");
    assert_eq!(failed.delivery.state, "failed");
    assert_eq!(failed.delivery.last_error, Some(terminal_error));
    assert!(failed.delivery.finished_at.is_some());
    assert_team_round_result(&service, &retry_fixture, "failed", 0, 0, 1, 0);
    assert_eq!(
        service
            .fail_team_delivery_materialization(&failed_request)
            .unwrap(),
        failed
    );
    assert!(service
        .fail_team_delivery_materialization(&FailTeamDeliveryMaterialization {
            error: json!({ "type": "resolver", "message": "changed" }),
            ..failed_request
        })
        .is_err());

    let cancelled_fixture = create_team_delivery_fixture(&service, "cancelled");
    let cancelled = service
        .cancel_job(&wanex_system_service::CancelJob {
            job_id: cancelled_fixture.dispatch_job_id.clone(),
            reason: "conversation closed".to_string(),
        })
        .unwrap()
        .expect("queued Team dispatch job must be cancellable");
    assert_eq!(cancelled.state, "cancelled");
    let cancelled_context = service
        .get_team_delivery_materialization_context(&cancelled_fixture.delivery_id)
        .unwrap()
        .unwrap();
    assert_eq!(cancelled_context.delivery.state, "cancelled");
    assert!(cancelled_context.delivery.finished_at.is_some());
    assert_team_round_result(&service, &cancelled_fixture, "cancelled", 0, 0, 0, 1);

    let generic_failure_fixture = create_team_delivery_fixture(&service, "generic_failure");
    conn.execute(
        "UPDATE scheduler_job SET max_attempts = 1 WHERE id = ?",
        rusqlite::params![generic_failure_fixture.dispatch_job_id],
    )
    .unwrap();
    let generic_claim = service
        .claim_job(&ClaimJob {
            worker_id: "team_generic_failure".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::TeamDelivery]),
            queues: None,
        })
        .unwrap()
        .expect("generic failure dispatch job must be claimable");
    let generic_failed = service
        .fail_job(&FailJob {
            job_id: generic_failure_fixture.dispatch_job_id.clone(),
            worker_id: "team_generic_failure".to_string(),
            lease_token: generic_claim.lease_token.unwrap(),
            error: json!({ "type": "worker", "message": "terminal" }),
        })
        .unwrap()
        .unwrap();
    assert_eq!(generic_failed.state, "failed");
    let generic_failure_context = service
        .get_team_delivery_materialization_context(&generic_failure_fixture.delivery_id)
        .unwrap()
        .unwrap();
    assert_eq!(generic_failure_context.delivery.state, "failed");
}

#[test]
fn rolls_back_team_delivery_materialization_without_partial_child_records() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let fixture = create_team_delivery_fixture(&service, "rollback");
    let claimed = service
        .claim_job(&ClaimJob {
            worker_id: "team_rollback".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::TeamDelivery]),
            queues: None,
        })
        .unwrap()
        .expect("rollback dispatch job must be claimable");
    let lease_token = claimed.lease_token.clone().unwrap();
    let conn = rusqlite::Connection::open(service.db_path()).unwrap();
    conn.execute_batch(
        "CREATE TRIGGER force_team_materialization_rollback
         BEFORE UPDATE OF state ON team_delivery
         WHEN NEW.state = 'dispatched'
         BEGIN
           SELECT RAISE(ABORT, 'forced Team materialization rollback');
         END;",
    )
    .unwrap();

    service
        .materialize_team_delivery(&MaterializeTeamDelivery {
            delivery_id: fixture.delivery_id.clone(),
            dispatch_job_id: fixture.dispatch_job_id.clone(),
            worker_id: "team_rollback".to_string(),
            lease_token,
            execution_binding: test_execution_binding("team_rollback"),
            max_steps: Some(7),
            child_priority: Some(2),
        })
        .unwrap_err();

    let context = service
        .get_team_delivery_materialization_context(&fixture.delivery_id)
        .unwrap()
        .unwrap();
    assert_eq!(context.delivery.state, "queued");
    assert_eq!(context.dispatch_job.state, "running");
    assert!(context.delivery.child_input_id.is_none());
    assert!(context.delivery.child_turn_id.is_none());
    assert!(context.delivery.child_turn_job_id.is_none());
    assert!(service
        .list_session_inputs(&fixture.session_id)
        .unwrap()
        .is_empty());
    assert!(service
        .list_session_turns(&ListSessionTurns {
            session_id: fixture.session_id.clone(),
            state: None,
            before: None,
            limit: None,
        })
        .unwrap()
        .is_empty());
    assert!(service
        .get_job(&wanex_system_service::GetJob {
            job_id: format!("job_team_turn_{}", fixture.delivery_id),
        })
        .unwrap()
        .is_none());
    assert!(!service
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
        .unwrap()
        .iter()
        .any(|event| {
            event.event_type == "team.delivery.materialized"
                && event.payload["deliveryId"] == fixture.delivery_id
        }));
}
