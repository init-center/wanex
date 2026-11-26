use super::{
    support::{begin_test_provider_invocation, claim_session_turn_job, start_test_turn},
    team_support::{
        assert_team_round_result, create_team_delivery_fixture, materialize_team_delivery_fixture,
        materialize_team_delivery_fixture_with_pass, settle_team_child_with_pass_tools,
    },
};
use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::{
    ClaimJob, CompleteJob, FailJob, ListSessionTurns, ListTeamMessages, ProjectTeamDeliveryOutcome,
    QueryEvents, RequestSessionTurnCancel, SchedulerJobKind, SettleSessionTurn, SystemService,
    SystemServiceError, UpdateTeamConversationState, UpdateTeamParticipantState,
};

#[test]
fn projects_successful_team_child_turn_into_one_canonical_reply() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let fixture = create_team_delivery_fixture(&service, "outcome_success");
    let materialized = materialize_team_delivery_fixture(&service, &fixture, "outcome_success");
    assert!(matches!(
        service
            .complete_job(&CompleteJob {
                job_id: materialized.submission.job.id.clone(),
                worker_id: "invalid_generic_child_completion".to_string(),
                lease_token: "not_claimed".to_string(),
                result: None,
            })
            .unwrap_err(),
        SystemServiceError::InvalidJobRequest(_)
    ));
    assert!(matches!(
        service
            .cancel_job(&wanex_system_service::CancelJob {
                job_id: materialized.submission.job.id.clone(),
                reason: "invalid generic child cancellation".to_string(),
            })
            .unwrap_err(),
        SystemServiceError::InvalidJobRequest(_)
    ));
    let child_job = claim_session_turn_job(&service, "team_child_success", 60_000)
        .expect("Team child session turn must be claimable");
    assert_eq!(child_job.id, materialized.submission.job.id);
    let started = start_test_turn(
        &service,
        &materialized.submission,
        &child_job,
        "team_child_success",
    );
    let invocation = begin_test_provider_invocation(
        &service,
        &materialized.submission,
        &started,
        &child_job,
        "team_child_success",
    );
    let settlement_request = SettleSessionTurn {
        session_id: fixture.session_id.clone(),
        turn_id: materialized.submission.turn.id.clone(),
        attempt_id: started.attempt.id,
        input_id: materialized.submission.admission.input_id.clone(),
        job_id: child_job.id.clone(),
        worker_id: "team_child_success".to_string(),
        lease_token: child_job.lease_token.clone().unwrap(),
        outcome: "succeeded".to_string(),
        provider_invocation_id: Some(invocation.id),
        assistant_message: Some(json!([
            {
                "type": "reasoning",
                "id": "part_team_outcome_private_reasoning",
                "text": "Private analysis",
                "visibility": "internal"
            },
            {
                "type": "text",
                "id": "part_team_outcome_success",
                "text": "The plan is sound.",
                "visibility": "assistant",
                "providerMetadata": { "trace": "must not become public" }
            }
        ])),
        provider_state: None,
        result: Some(json!({ "steps": 1 })),
        error: None,
        reason: None,
    };
    let settled = service.settle_session_turn(&settlement_request).unwrap();
    assert_eq!(settled.turn.state, "succeeded");
    let before_projection = service
        .get_team_delivery_materialization_context(&fixture.delivery_id)
        .unwrap()
        .unwrap();
    assert_eq!(before_projection.delivery.state, "dispatched");
    let outcome_job_id = before_projection
        .delivery
        .outcome_job_id
        .clone()
        .expect("terminal child turn must atomically enqueue an outcome job");
    let outcome_job = service
        .get_job(&wanex_system_service::GetJob {
            job_id: outcome_job_id.clone(),
        })
        .unwrap()
        .unwrap();
    assert_eq!(outcome_job.kind, "team.delivery.outcome");
    assert_eq!(outcome_job.state, "ready");
    assert_eq!(outcome_job.payload["childTurnId"], settled.turn.id);
    let generic_completion = service
        .complete_job(&CompleteJob {
            job_id: outcome_job_id.clone(),
            worker_id: "team_outcome_projector".to_string(),
            lease_token: "not_claimed".to_string(),
            result: None,
        })
        .unwrap_err();
    assert!(matches!(
        generic_completion,
        SystemServiceError::InvalidJobRequest(_)
    ));

    service
        .update_team_participant_state(&UpdateTeamParticipantState {
            participant_id: fixture.participant_id.clone(),
            state: "muted".to_string(),
        })
        .unwrap();
    service
        .update_team_conversation_state(&UpdateTeamConversationState {
            conversation_id: fixture.conversation_id.clone(),
            state: "closed".to_string(),
        })
        .unwrap();
    let claimed = service
        .claim_job(&ClaimJob {
            worker_id: "team_outcome_projector".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::TeamDeliveryOutcome]),
            queues: None,
        })
        .unwrap()
        .expect("Team outcome job must be claimable");
    assert_eq!(claimed.id, outcome_job_id);
    let request = ProjectTeamDeliveryOutcome {
        delivery_id: fixture.delivery_id.clone(),
        outcome_job_id: claimed.id.clone(),
        worker_id: "team_outcome_projector".to_string(),
        lease_token: claimed.lease_token.clone().unwrap(),
    };
    assert!(service
        .project_team_delivery_outcome(&ProjectTeamDeliveryOutcome {
            outcome_job_id: "job_team_outcome_wrong_delivery".to_string(),
            ..request.clone()
        })
        .is_err());
    assert!(service
        .project_team_delivery_outcome(&ProjectTeamDeliveryOutcome {
            lease_token: "stale_lease".to_string(),
            ..request.clone()
        })
        .is_err());
    let projected = service.project_team_delivery_outcome(&request).unwrap();
    assert!(projected.created);
    assert_eq!(projected.delivery.state, "responded");
    assert_eq!(projected.outcome_job.state, "succeeded");
    assert_eq!(
        projected.child_assistant_message.as_ref().unwrap().id,
        settled.assistant_message.as_ref().unwrap().id
    );
    let reply = projected
        .reply_message
        .as_ref()
        .expect("successful Team child turn must produce a reply message");
    assert_eq!(reply.state, "visible");
    assert_eq!(reply.author_participant_id, fixture.participant_id);
    assert_eq!(
        reply.parent_message_id.as_deref(),
        Some(fixture.message_id.as_str())
    );
    assert_eq!(
        reply.discussion_round_id.as_deref(),
        Some(fixture.round_id.as_str())
    );
    assert!(reply.targets.is_empty());
    assert_eq!(reply.content.as_array().unwrap().len(), 1);
    assert_eq!(reply.content[0]["text"], "The plan is sound.");
    assert_eq!(reply.content[0]["visibility"], "assistant");
    assert!(reply.content[0].get("providerMetadata").is_none());
    assert_eq!(
        projected.delivery.reply_message_id.as_deref(),
        Some(reply.id.as_str())
    );
    assert_team_round_result(&service, &fixture, "completed", 1, 0, 0, 0);

    let replay = service.project_team_delivery_outcome(&request).unwrap();
    assert!(!replay.created);
    assert_eq!(replay.delivery, projected.delivery);
    assert_eq!(replay.reply_message, projected.reply_message);
    let round_close_events = service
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
        .into_iter()
        .filter(|event| {
            event.event_type == "team.discussion_round.closed"
                && event.payload["discussionRoundId"] == fixture.round_id
        })
        .count();
    assert_eq!(round_close_events, 1);
    service.settle_session_turn(&settlement_request).unwrap();
    assert_eq!(
        service
            .list_jobs(&wanex_system_service::ListJobs {
                state: None,
                kind: Some("team.delivery.outcome".to_string()),
                limit: Some(10),
            })
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn projects_team_child_failure_and_cancellation_without_fake_messages() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();

    let failed_fixture = create_team_delivery_fixture(&service, "outcome_failed");
    let failed_materialized =
        materialize_team_delivery_fixture(&service, &failed_fixture, "outcome_failed");
    let failed_child_job = claim_session_turn_job(&service, "team_child_failed", 60_000).unwrap();
    let failed_started = start_test_turn(
        &service,
        &failed_materialized.submission,
        &failed_child_job,
        "team_child_failed",
    );
    service
        .settle_session_turn(&SettleSessionTurn {
            session_id: failed_fixture.session_id.clone(),
            turn_id: failed_materialized.submission.turn.id.clone(),
            attempt_id: failed_started.attempt.id,
            input_id: failed_materialized.submission.admission.input_id,
            job_id: failed_child_job.id,
            worker_id: "team_child_failed".to_string(),
            lease_token: failed_child_job.lease_token.unwrap(),
            outcome: "failed".to_string(),
            provider_invocation_id: None,
            assistant_message: None,
            provider_state: None,
            result: None,
            error: Some(json!({ "type": "provider", "message": "unavailable" })),
            reason: Some("provider unavailable".to_string()),
        })
        .unwrap();
    let failed_outcome_job = service
        .claim_job(&ClaimJob {
            worker_id: "team_outcome_failed".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::TeamDeliveryOutcome]),
            queues: None,
        })
        .unwrap()
        .unwrap();
    let failed = service
        .project_team_delivery_outcome(&ProjectTeamDeliveryOutcome {
            delivery_id: failed_fixture.delivery_id.clone(),
            outcome_job_id: failed_outcome_job.id,
            worker_id: "team_outcome_failed".to_string(),
            lease_token: failed_outcome_job.lease_token.unwrap(),
        })
        .unwrap();
    assert_eq!(failed.delivery.state, "failed");
    assert!(failed.reply_message.is_none());
    assert!(failed.delivery.reply_message_id.is_none());
    assert_team_round_result(&service, &failed_fixture, "failed", 0, 0, 1, 0);
    assert_eq!(
        service
            .list_team_messages(&ListTeamMessages {
                conversation_id: failed_fixture.conversation_id,
                state: None,
                after_created_at: None,
                after_message_id: None,
                limit: Some(10),
            })
            .unwrap()
            .len(),
        1
    );

    let cancelled_fixture = create_team_delivery_fixture(&service, "outcome_cancelled");
    let cancelled_materialized =
        materialize_team_delivery_fixture(&service, &cancelled_fixture, "outcome_cancelled");
    let cancelled = service
        .request_session_turn_cancel(&RequestSessionTurnCancel {
            session_id: cancelled_fixture.session_id.clone(),
            turn_id: cancelled_materialized.submission.turn.id.clone(),
            input_id: cancelled_materialized.submission.admission.input_id,
            job_id: cancelled_materialized.submission.job.id,
            reason: "no longer needed".to_string(),
        })
        .unwrap();
    assert_eq!(cancelled.status, "cancelled");
    let cancelled_outcome_job = service
        .claim_job(&ClaimJob {
            worker_id: "team_outcome_cancelled".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::TeamDeliveryOutcome]),
            queues: None,
        })
        .unwrap()
        .unwrap();
    let cancelled_projection = service
        .project_team_delivery_outcome(&ProjectTeamDeliveryOutcome {
            delivery_id: cancelled_fixture.delivery_id.clone(),
            outcome_job_id: cancelled_outcome_job.id,
            worker_id: "team_outcome_cancelled".to_string(),
            lease_token: cancelled_outcome_job.lease_token.unwrap(),
        })
        .unwrap();
    assert_eq!(cancelled_projection.delivery.state, "cancelled");
    assert!(cancelled_projection.reply_message.is_none());
    assert_team_round_result(&service, &cancelled_fixture, "cancelled", 0, 0, 0, 1);

    let before_attempt_fixture =
        create_team_delivery_fixture(&service, "outcome_before_attempt_failure");
    let before_attempt_materialized = materialize_team_delivery_fixture(
        &service,
        &before_attempt_fixture,
        "outcome_before_attempt_failure",
    );
    let before_attempt_job =
        claim_session_turn_job(&service, "team_child_before_attempt", 60_000).unwrap();
    assert_eq!(
        before_attempt_job.id,
        before_attempt_materialized.submission.job.id
    );
    service
        .fail_job(&FailJob {
            job_id: before_attempt_job.id,
            worker_id: "team_child_before_attempt".to_string(),
            lease_token: before_attempt_job.lease_token.unwrap(),
            error: json!({ "type": "worker", "message": "spawn failed" }),
        })
        .unwrap()
        .unwrap();
    let before_attempt_outcome_job = service
        .claim_job(&ClaimJob {
            worker_id: "team_outcome_before_attempt".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::TeamDeliveryOutcome]),
            queues: None,
        })
        .unwrap()
        .unwrap();
    let before_attempt_projection = service
        .project_team_delivery_outcome(&ProjectTeamDeliveryOutcome {
            delivery_id: before_attempt_fixture.delivery_id,
            outcome_job_id: before_attempt_outcome_job.id,
            worker_id: "team_outcome_before_attempt".to_string(),
            lease_token: before_attempt_outcome_job.lease_token.unwrap(),
        })
        .unwrap();
    assert_eq!(before_attempt_projection.delivery.state, "failed");
    assert!(before_attempt_projection.reply_message.is_none());
}

#[test]
fn rolls_back_team_outcome_projection_without_partial_reply() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let fixture = create_team_delivery_fixture(&service, "outcome_rollback");
    let materialized = materialize_team_delivery_fixture(&service, &fixture, "outcome_rollback");
    let child_job = claim_session_turn_job(&service, "team_child_rollback", 60_000).unwrap();
    let started = start_test_turn(
        &service,
        &materialized.submission,
        &child_job,
        "team_child_rollback",
    );
    let invocation = begin_test_provider_invocation(
        &service,
        &materialized.submission,
        &started,
        &child_job,
        "team_child_rollback",
    );
    service
        .settle_session_turn(&SettleSessionTurn {
            session_id: fixture.session_id.clone(),
            turn_id: materialized.submission.turn.id,
            attempt_id: started.attempt.id,
            input_id: materialized.submission.admission.input_id,
            job_id: child_job.id,
            worker_id: "team_child_rollback".to_string(),
            lease_token: child_job.lease_token.unwrap(),
            outcome: "succeeded".to_string(),
            provider_invocation_id: Some(invocation.id),
            assistant_message: Some(json!([{
                "type": "text",
                "id": "part_team_outcome_rollback",
                "text": "This reply must roll back."
            }])),
            provider_state: None,
            result: Some(json!({ "steps": 1 })),
            error: None,
            reason: None,
        })
        .unwrap();
    let outcome_job = service
        .claim_job(&ClaimJob {
            worker_id: "team_outcome_rollback".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::TeamDeliveryOutcome]),
            queues: None,
        })
        .unwrap()
        .unwrap();
    let conn = rusqlite::Connection::open(service.db_path()).unwrap();
    conn.execute_batch(
        "CREATE TRIGGER force_team_outcome_rollback
         BEFORE UPDATE OF state ON team_delivery
         WHEN NEW.state = 'responded'
         BEGIN
           SELECT RAISE(ABORT, 'forced Team outcome rollback');
         END;",
    )
    .unwrap();
    service
        .project_team_delivery_outcome(&ProjectTeamDeliveryOutcome {
            delivery_id: fixture.delivery_id.clone(),
            outcome_job_id: outcome_job.id.clone(),
            worker_id: "team_outcome_rollback".to_string(),
            lease_token: outcome_job.lease_token.unwrap(),
        })
        .unwrap_err();

    let context = service
        .get_team_delivery_materialization_context(&fixture.delivery_id)
        .unwrap()
        .unwrap();
    assert_eq!(context.delivery.state, "dispatched");
    assert!(context.delivery.reply_message_id.is_none());
    assert_eq!(
        service
            .get_job(&wanex_system_service::GetJob {
                job_id: outcome_job.id,
            })
            .unwrap()
            .unwrap()
            .state,
        "running"
    );
    assert!(service
        .get_team_message(&format!("tmsg_team_reply_{}", fixture.delivery_id))
        .unwrap()
        .is_none());
    assert_eq!(
        service
            .list_team_messages(&ListTeamMessages {
                conversation_id: fixture.conversation_id,
                state: None,
                after_created_at: None,
                after_message_id: None,
                limit: Some(10),
            })
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn rolls_back_child_terminal_settlement_when_team_outcome_outbox_fails() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let fixture = create_team_delivery_fixture(&service, "outbox_rollback");
    let materialized = materialize_team_delivery_fixture(&service, &fixture, "outbox_rollback");
    let child_job = claim_session_turn_job(&service, "team_outbox_rollback", 60_000).unwrap();
    let started = start_test_turn(
        &service,
        &materialized.submission,
        &child_job,
        "team_outbox_rollback",
    );
    let invocation = begin_test_provider_invocation(
        &service,
        &materialized.submission,
        &started,
        &child_job,
        "team_outbox_rollback",
    );
    let conn = rusqlite::Connection::open(service.db_path()).unwrap();
    conn.execute_batch(
        "CREATE TRIGGER force_team_outcome_outbox_rollback
         BEFORE INSERT ON scheduler_job
         WHEN NEW.kind = 'team.delivery.outcome'
         BEGIN
           SELECT RAISE(ABORT, 'forced Team outcome outbox rollback');
         END;",
    )
    .unwrap();
    service
        .settle_session_turn(&SettleSessionTurn {
            session_id: fixture.session_id.clone(),
            turn_id: materialized.submission.turn.id.clone(),
            attempt_id: started.attempt.id,
            input_id: materialized.submission.admission.input_id,
            job_id: child_job.id.clone(),
            worker_id: "team_outbox_rollback".to_string(),
            lease_token: child_job.lease_token.unwrap(),
            outcome: "succeeded".to_string(),
            provider_invocation_id: Some(invocation.id),
            assistant_message: Some(json!([{
                "type": "text",
                "id": "part_team_outbox_rollback",
                "text": "This settlement must roll back."
            }])),
            provider_state: None,
            result: Some(json!({ "steps": 1 })),
            error: None,
            reason: None,
        })
        .unwrap_err();

    let turn = service
        .list_session_turns(&ListSessionTurns {
            session_id: fixture.session_id.clone(),
            state: None,
            before: None,
            limit: None,
        })
        .unwrap()
        .into_iter()
        .find(|turn| turn.id == materialized.submission.turn.id)
        .unwrap();
    assert_eq!(turn.state, "running");
    assert!(turn.finished_at.is_none());
    assert_eq!(
        service
            .get_job(&wanex_system_service::GetJob {
                job_id: child_job.id,
            })
            .unwrap()
            .unwrap()
            .state,
        "running"
    );
    assert!(service
        .list_session_messages(&fixture.session_id)
        .unwrap()
        .iter()
        .all(|message| message.role != "assistant"));
    let delivery = service
        .get_team_delivery_materialization_context(&fixture.delivery_id)
        .unwrap()
        .unwrap()
        .delivery;
    assert_eq!(delivery.state, "dispatched");
    assert!(delivery.outcome_job_id.is_none());
    assert!(service
        .list_jobs(&wanex_system_service::ListJobs {
            state: None,
            kind: Some("team.delivery.outcome".to_string()),
            limit: Some(10),
        })
        .unwrap()
        .is_empty());
}

#[test]
fn synchronizes_terminal_team_outcome_worker_failure_and_cancellation() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let failed_fixture = create_team_delivery_fixture(&service, "outcome_worker_failed");
    let failed_materialized =
        materialize_team_delivery_fixture(&service, &failed_fixture, "outcome_worker_failed");
    service
        .request_session_turn_cancel(&RequestSessionTurnCancel {
            session_id: failed_fixture.session_id.clone(),
            turn_id: failed_materialized.submission.turn.id,
            input_id: failed_materialized.submission.admission.input_id,
            job_id: failed_materialized.submission.job.id,
            reason: "create terminal child outcome".to_string(),
        })
        .unwrap();
    let failed_outcome_job_id = service
        .get_team_delivery_materialization_context(&failed_fixture.delivery_id)
        .unwrap()
        .unwrap()
        .delivery
        .outcome_job_id
        .unwrap();
    let conn = rusqlite::Connection::open(service.db_path()).unwrap();
    conn.execute(
        "UPDATE scheduler_job SET max_attempts = 1 WHERE id = ?",
        rusqlite::params![failed_outcome_job_id],
    )
    .unwrap();
    let failed_claim = service
        .claim_job(&ClaimJob {
            worker_id: "team_outcome_worker_failed".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::TeamDeliveryOutcome]),
            queues: None,
        })
        .unwrap()
        .unwrap();
    let failed_job = service
        .fail_job(&FailJob {
            job_id: failed_claim.id,
            worker_id: "team_outcome_worker_failed".to_string(),
            lease_token: failed_claim.lease_token.unwrap(),
            error: json!({ "type": "projection", "message": "terminal failure" }),
        })
        .unwrap()
        .unwrap();
    assert_eq!(failed_job.state, "failed");
    assert_eq!(
        service
            .get_team_delivery_materialization_context(&failed_fixture.delivery_id)
            .unwrap()
            .unwrap()
            .delivery
            .state,
        "failed"
    );

    let cancelled_fixture = create_team_delivery_fixture(&service, "outcome_worker_cancelled");
    let cancelled_materialized =
        materialize_team_delivery_fixture(&service, &cancelled_fixture, "outcome_worker_cancelled");
    service
        .request_session_turn_cancel(&RequestSessionTurnCancel {
            session_id: cancelled_fixture.session_id.clone(),
            turn_id: cancelled_materialized.submission.turn.id,
            input_id: cancelled_materialized.submission.admission.input_id,
            job_id: cancelled_materialized.submission.job.id,
            reason: "create cancellable outcome job".to_string(),
        })
        .unwrap();
    let cancelled_outcome_job_id = service
        .get_team_delivery_materialization_context(&cancelled_fixture.delivery_id)
        .unwrap()
        .unwrap()
        .delivery
        .outcome_job_id
        .unwrap();
    service
        .cancel_job(&wanex_system_service::CancelJob {
            job_id: cancelled_outcome_job_id,
            reason: "operator cancelled projection".to_string(),
        })
        .unwrap()
        .unwrap();
    let cancelled_delivery = service
        .get_team_delivery_materialization_context(&cancelled_fixture.delivery_id)
        .unwrap()
        .unwrap()
        .delivery;
    assert_eq!(cancelled_delivery.state, "cancelled");
    assert_eq!(
        cancelled_delivery.last_error.unwrap()["type"],
        "outcome_projection_cancelled"
    );
}

#[test]
fn projects_exact_bound_team_pass_without_creating_a_reply() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let fixture = create_team_delivery_fixture(&service, "explicit_pass");
    let materialized =
        materialize_team_delivery_fixture_with_pass(&service, &fixture, "explicit_pass");
    let executions = settle_team_child_with_pass_tools(
        &service,
        &fixture,
        &materialized,
        "explicit_pass",
        1,
        false,
    );
    let pass_execution = &executions[0];
    let outcome_job = service
        .claim_job(&ClaimJob {
            worker_id: "team_pass_projector".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::TeamDeliveryOutcome]),
            queues: None,
        })
        .unwrap()
        .unwrap();
    let request = ProjectTeamDeliveryOutcome {
        delivery_id: fixture.delivery_id.clone(),
        outcome_job_id: outcome_job.id,
        worker_id: "team_pass_projector".to_string(),
        lease_token: outcome_job.lease_token.unwrap(),
    };
    let projected = service.project_team_delivery_outcome(&request).unwrap();
    assert_eq!(projected.delivery.state, "passed");
    assert_team_round_result(&service, &fixture, "completed", 0, 1, 0, 0);
    assert_eq!(
        projected
            .delivery
            .participation_tool_execution_id
            .as_deref(),
        Some(pass_execution.id.as_str())
    );
    assert!(projected.delivery.reply_message_id.is_none());
    assert!(projected.reply_message.is_none());
    assert_eq!(
        projected.child_assistant_message.as_ref().unwrap().content[0]["text"],
        "Pass recorded."
    );
    assert_eq!(
        projected.outcome_job.result.as_ref().unwrap()["participationToolExecutionId"],
        pass_execution.id
    );
    assert_eq!(
        service
            .list_team_messages(&ListTeamMessages {
                conversation_id: fixture.conversation_id,
                state: None,
                after_created_at: None,
                after_message_id: None,
                limit: Some(10),
            })
            .unwrap()
            .len(),
        1
    );
    let replay = service.project_team_delivery_outcome(&request).unwrap();
    assert!(!replay.created);
    assert_eq!(replay.delivery, projected.delivery);
    assert!(replay.reply_message.is_none());
}

#[test]
fn rejects_forged_or_duplicate_team_pass_evidence() {
    for (suffix, pass_count, forge_first_result, expected_message) in [
        ("forged_pass", 1, true, "result does not match"),
        ("duplicate_pass", 2, false, "multiple successful pass"),
    ] {
        let dir = tempdir().unwrap();
        let service = SystemService::open(dir.path()).unwrap();
        let fixture = create_team_delivery_fixture(&service, suffix);
        let materialized = materialize_team_delivery_fixture_with_pass(&service, &fixture, suffix);
        settle_team_child_with_pass_tools(
            &service,
            &fixture,
            &materialized,
            suffix,
            pass_count,
            forge_first_result,
        );
        let outcome_job = service
            .claim_job(&ClaimJob {
                worker_id: format!("team_{suffix}_projector"),
                lease_ms: 60_000,
                kinds: Some(vec![SchedulerJobKind::TeamDeliveryOutcome]),
                queues: None,
            })
            .unwrap()
            .unwrap();
        let error = service
            .project_team_delivery_outcome(&ProjectTeamDeliveryOutcome {
                delivery_id: fixture.delivery_id.clone(),
                outcome_job_id: outcome_job.id.clone(),
                worker_id: format!("team_{suffix}_projector"),
                lease_token: outcome_job.lease_token.unwrap(),
            })
            .unwrap_err();
        assert!(error.to_string().contains(expected_message));
        let context = service
            .get_team_delivery_materialization_context(&fixture.delivery_id)
            .unwrap()
            .unwrap();
        assert_eq!(context.delivery.state, "dispatched");
        assert!(context.delivery.participation_tool_execution_id.is_none());
        assert_eq!(
            service
                .get_job(&wanex_system_service::GetJob {
                    job_id: outcome_job.id,
                })
                .unwrap()
                .unwrap()
                .state,
            "running"
        );
    }
}

#[test]
fn rolls_back_team_pass_projection_without_partial_terminal_state() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let fixture = create_team_delivery_fixture(&service, "pass_rollback");
    let materialized =
        materialize_team_delivery_fixture_with_pass(&service, &fixture, "pass_rollback");
    settle_team_child_with_pass_tools(&service, &fixture, &materialized, "pass_rollback", 1, false);
    let outcome_job = service
        .claim_job(&ClaimJob {
            worker_id: "team_pass_rollback_projector".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::TeamDeliveryOutcome]),
            queues: None,
        })
        .unwrap()
        .unwrap();
    let conn = rusqlite::Connection::open(service.db_path()).unwrap();
    conn.execute_batch(
        "CREATE TRIGGER force_team_pass_projection_rollback
         BEFORE UPDATE OF state ON team_delivery
         WHEN NEW.state = 'passed'
         BEGIN
           SELECT RAISE(ABORT, 'forced Team pass projection rollback');
         END;",
    )
    .unwrap();
    service
        .project_team_delivery_outcome(&ProjectTeamDeliveryOutcome {
            delivery_id: fixture.delivery_id.clone(),
            outcome_job_id: outcome_job.id.clone(),
            worker_id: "team_pass_rollback_projector".to_string(),
            lease_token: outcome_job.lease_token.unwrap(),
        })
        .unwrap_err();
    let context = service
        .get_team_delivery_materialization_context(&fixture.delivery_id)
        .unwrap()
        .unwrap();
    assert_eq!(context.delivery.state, "dispatched");
    assert!(context.delivery.participation_tool_execution_id.is_none());
    assert!(context.delivery.reply_message_id.is_none());
    assert_eq!(
        service
            .get_job(&wanex_system_service::GetJob {
                job_id: outcome_job.id,
            })
            .unwrap()
            .unwrap()
            .state,
        "running"
    );
}

#[test]
fn settles_interrupted_team_provider_on_failure_and_reopen_without_replay() {
    for mode in ["worker", "legacy", "settle"] {
        let dir = tempdir().unwrap();
        let service = SystemService::open(dir.path()).unwrap();
        let fixture = create_team_delivery_fixture(&service, "interrupted_provider");
        let materialized =
            materialize_team_delivery_fixture(&service, &fixture, "interrupted_provider");
        let worker = "interrupted_team_member";
        let job = claim_session_turn_job(&service, worker, 60_000).unwrap();
        let started = start_test_turn(&service, &materialized.submission, &job, worker);
        let invocation = begin_test_provider_invocation(
            &service,
            &materialized.submission,
            &started,
            &job,
            worker,
        );
        let abort = json!({"type": "worker.error", "name": "ProviderStreamError", "message": "The response stream was aborted"});
        if mode == "settle" {
            service
                .settle_session_turn(&SettleSessionTurn {
                    session_id: fixture.session_id.clone(),
                    turn_id: materialized.submission.turn.id.clone(),
                    attempt_id: started.attempt.id,
                    input_id: materialized.submission.admission.input_id,
                    job_id: job.id,
                    worker_id: worker.to_string(),
                    lease_token: job.lease_token.unwrap(),
                    outcome: "recovery_required".to_string(),
                    provider_invocation_id: None,
                    assistant_message: None,
                    provider_state: None,
                    result: None,
                    error: Some(abort.clone()),
                    reason: None,
                })
                .unwrap();
        } else {
            service
                .fail_job(&FailJob {
                    job_id: job.id,
                    worker_id: worker.to_string(),
                    lease_token: job.lease_token.unwrap(),
                    error: if mode == "legacy" {
                        json!({"type": "worker.error"})
                    } else {
                        abort.clone()
                    },
                })
                .unwrap();
        }
        let turn_id = &materialized.submission.turn.id;
        if mode == "legacy" {
            assert_eq!(
                service.get_session_turn(turn_id).unwrap().unwrap().state,
                "recovery_required"
            );
            assert!(service
                .get_team_delivery_materialization_context(&fixture.delivery_id)
                .unwrap()
                .unwrap()
                .delivery
                .outcome_job_id
                .is_none());
            // Construct the previously persisted error shape with an otherwise real
            // interrupted execution. The unclassified failure alone cannot settle it.
            let conn = rusqlite::Connection::open(service.db_path()).unwrap();
            conn.execute("UPDATE session_turn SET error_json=json_set(error_json, '$.cause', json(?)) WHERE id=?", rusqlite::params![abort.to_string(), turn_id]).unwrap();
        } else {
            assert_eq!(
                service.get_session_turn(turn_id).unwrap().unwrap().state,
                "failed"
            );
        }
        drop(service);
        let service = SystemService::open(dir.path()).unwrap();
        let turn = service.get_session_turn(turn_id).unwrap().unwrap();
        assert_eq!(turn.state, "failed");
        assert_eq!(turn.error.unwrap()["code"], "provider_response_abandoned");
        assert!(claim_session_turn_job(&service, "unexpected_replay", 60_000).is_none());
        let conn = rusqlite::Connection::open(service.db_path()).unwrap();
        let state: String = conn
            .query_row(
                "SELECT state FROM provider_invocation WHERE id=?",
                [&invocation.id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(state, "ambiguous");
        drop(conn);
        let outcome = service
            .claim_job(&ClaimJob {
                worker_id: "settle_interrupted_team".to_string(),
                lease_ms: 60_000,
                kinds: Some(vec![SchedulerJobKind::TeamDeliveryOutcome]),
                queues: None,
            })
            .unwrap()
            .unwrap();
        let receipt = service
            .project_team_delivery_outcome(&ProjectTeamDeliveryOutcome {
                delivery_id: fixture.delivery_id.clone(),
                outcome_job_id: outcome.id,
                worker_id: "settle_interrupted_team".to_string(),
                lease_token: outcome.lease_token.unwrap(),
            })
            .unwrap();
        assert!(receipt.reply_message.is_none());
        assert_team_round_result(&service, &fixture, "failed", 0, 0, 1, 0);
        assert_eq!(
            service
                .list_jobs(&wanex_system_service::ListJobs {
                    state: None,
                    kind: Some("team.delivery.outcome".to_string()),
                    limit: Some(10)
                })
                .unwrap()
                .len(),
            1
        );
    }
}
