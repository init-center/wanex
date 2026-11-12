use super::{
    objective_support::{
        expect_admitted, failed_objective_verifications, passed_objective_verifications,
        test_objective_admission, test_objective_request,
    },
    support::{
        claim_session_turn_job, settle_test_turn_success, start_test_turn, submit_test_turn,
        TestTurn,
    },
};
use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::{
    BudgetAmount, ChangeObjectiveState, ListObjectiveAttemptReviews, ListObjectiveAttempts,
    ListObjectiveVerifications, ListSessionTurns, QueryEvents, ReconcileObjectiveCancellation,
    RecordBudgetUsage, RequestObjectiveCancel, RequestSessionTurnCancel, ReviewObjectiveAttempt,
    SettleSessionTurn, SystemService, SystemServiceError,
};

#[test]
fn objective_contract_binds_exact_turn_and_gates_success_with_verification() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(
            Some("ses_objective"),
            Some("Objective"),
            Some("agent"),
            None,
        )
        .unwrap();

    let request = test_objective_request(
        "objective_system",
        "ses_objective",
        "objective-system-create",
        3,
        None,
    );
    let objective = service.create_objective(&request).unwrap();
    assert_eq!(service.create_objective(&request).unwrap(), objective);
    assert_eq!(objective.state, "active");
    assert_eq!(objective.revision, 1);

    let duplicate_live = service
        .create_objective(&test_objective_request(
            "objective_duplicate_live",
            "ses_objective",
            "objective-duplicate-live-create",
            3,
            None,
        ))
        .unwrap_err();
    assert!(matches!(duplicate_live, SystemServiceError::Conflict(_)));

    let admission_request = test_objective_admission(
        &objective.id,
        objective.revision,
        "initial",
        "objective-system-admit-1",
        "ses_objective",
        "inp_objective_1",
        "turn_objective_1",
        "job_objective_1",
    );
    let (admitted_objective, attempt, submission) =
        expect_admitted(service.admit_objective_attempt(&admission_request).unwrap());
    assert_eq!(admitted_objective.revision, 2);
    assert_eq!(
        admitted_objective.active_attempt_id.as_deref(),
        Some(attempt.id.as_str())
    );
    assert_eq!(attempt.input_id, submission.admission.input_id);
    assert_eq!(attempt.turn_id, submission.turn.id);
    assert_eq!(attempt.job_id, submission.job.id);
    assert_eq!(
        attempt.execution_binding_digest,
        submission.turn.execution_binding_digest
    );
    assert_eq!(attempt.attempt_number, 1);
    assert_eq!(attempt.trigger, "initial");

    let (_, retried_attempt, retried_submission) =
        expect_admitted(service.admit_objective_attempt(&admission_request).unwrap());
    assert_eq!(retried_attempt, attempt);
    assert_eq!(retried_submission.turn, submission.turn);

    let stale_pause = service
        .pause_objective(&ChangeObjectiveState {
            reason_code: None,
            objective_id: objective.id.clone(),
            expected_revision: 1,
            reason: Some("stale writer".to_string()),
            idempotency_key: "objective-system-stale-pause".to_string(),
        })
        .unwrap_err();
    assert!(matches!(stale_pause, SystemServiceError::Conflict(_)));

    let paused = service
        .pause_objective(&ChangeObjectiveState {
            reason_code: None,
            objective_id: objective.id.clone(),
            expected_revision: 2,
            reason: Some("review direction".to_string()),
            idempotency_key: "objective-system-pause".to_string(),
        })
        .unwrap();
    assert_eq!(paused.state, "paused");
    assert_eq!(paused.revision, 3);
    assert_eq!(paused.active_attempt_id, Some(attempt.id.clone()));

    let losing_pause = service
        .pause_objective(&ChangeObjectiveState {
            reason_code: None,
            objective_id: objective.id.clone(),
            expected_revision: 2,
            reason: None,
            idempotency_key: "objective-system-losing-pause".to_string(),
        })
        .unwrap_err();
    assert!(matches!(losing_pause, SystemServiceError::Conflict(_)));

    let resumed = service
        .resume_objective(&ChangeObjectiveState {
            reason_code: None,
            objective_id: objective.id.clone(),
            expected_revision: 3,
            reason: Some("direction accepted".to_string()),
            idempotency_key: "objective-system-resume".to_string(),
        })
        .unwrap();
    assert_eq!(resumed.state, "active");
    assert_eq!(resumed.revision, 4);
    assert_eq!(resumed.active_attempt_id, Some(attempt.id.clone()));

    let premature_review = service
        .review_objective_attempt(&ReviewObjectiveAttempt {
            id: Some("objectivereview_premature".to_string()),
            objective_id: objective.id.clone(),
            attempt_id: attempt.id.clone(),
            expected_revision: 4,
            disposition: "succeeded".to_string(),
            reason: Some("too early".to_string()),
            verifications: passed_objective_verifications(),
            idempotency_key: "objective-system-premature-review".to_string(),
        })
        .unwrap_err();
    assert!(matches!(premature_review, SystemServiceError::Conflict(_)));

    settle_test_turn_success(&service, &submission, "worker_objective_success");

    let unverified_success = service
        .review_objective_attempt(&ReviewObjectiveAttempt {
            id: Some("objectivereview_unverified".to_string()),
            objective_id: objective.id.clone(),
            attempt_id: attempt.id.clone(),
            expected_revision: 4,
            disposition: "succeeded".to_string(),
            reason: Some("missing evidence".to_string()),
            verifications: json!([]),
            idempotency_key: "objective-system-unverified-review".to_string(),
        })
        .unwrap_err();
    assert!(matches!(
        unverified_success,
        SystemServiceError::Invariant(_)
    ));
    assert_eq!(
        service
            .get_objective(&objective.id)
            .unwrap()
            .unwrap()
            .active_attempt_id,
        Some(attempt.id.clone())
    );

    let review_request = ReviewObjectiveAttempt {
        id: Some("objectivereview_success".to_string()),
        objective_id: objective.id.clone(),
        attempt_id: attempt.id.clone(),
        expected_revision: 4,
        disposition: "succeeded".to_string(),
        reason: Some("all checks passed".to_string()),
        verifications: passed_objective_verifications(),
        idempotency_key: "objective-system-success-review".to_string(),
    };
    let reviewed = service.review_objective_attempt(&review_request).unwrap();
    assert_eq!(reviewed.objective.state, "succeeded");
    assert_eq!(reviewed.objective.reason.code, "verification_succeeded");
    assert_eq!(reviewed.objective.revision, 5);
    assert!(reviewed.objective.active_attempt_id.is_none());
    assert!(reviewed.objective.closed_at.is_some());
    assert_eq!(reviewed.review.disposition, "succeeded");
    assert_eq!(reviewed.verifications.len(), 1);
    assert_eq!(reviewed.verifications[0].result, "passed");
    assert_eq!(
        service.review_objective_attempt(&review_request).unwrap(),
        reviewed
    );

    assert_eq!(
        service
            .list_objective_attempts(&ListObjectiveAttempts {
                objective_id: objective.id.clone(),
                limit: Some(10),
            })
            .unwrap(),
        vec![attempt.clone()]
    );
    assert_eq!(
        service
            .list_objective_attempt_reviews(&ListObjectiveAttemptReviews {
                objective_id: objective.id.clone(),
                attempt_id: Some(attempt.id.clone()),
                limit: Some(10),
            })
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        service
            .list_objective_verifications(&ListObjectiveVerifications {
                objective_id: objective.id.clone(),
                attempt_id: Some(attempt.id),
                requirement_id: Some("requirement_tests".to_string()),
                result: Some("passed".to_string()),
                limit: Some(10),
            })
            .unwrap()
            .len(),
        1
    );

    let replacement = service
        .create_objective(&test_objective_request(
            "objective_after_success",
            "ses_objective",
            "objective-after-success-create",
            1,
            None,
        ))
        .unwrap();
    assert_eq!(replacement.state, "active");

    let objective_events = service
        .query_events(QueryEvents {
            source_message_ids: None,
            event_type: None,
            session_id: None,
            plan_proposal_id: None,
            objective_id: Some(objective.id),
            after_occurred_at: None,
            after_event_id: None,
            limit: Some(20),
        })
        .unwrap();
    assert!(objective_events
        .iter()
        .any(|event| event.event_type == "objective.created"));
    assert!(objective_events
        .iter()
        .any(|event| event.event_type == "objective.attempt.admitted"));
    assert!(objective_events
        .iter()
        .any(|event| event.event_type == "objective.verification.recorded"));
    assert!(objective_events
        .iter()
        .any(|event| event.event_type == "objective.attempt.reviewed"));
}

#[test]
fn objective_admission_yields_to_user_work_and_enforces_attempt_limit() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_objective_priority"), None, Some("agent"), None)
        .unwrap();
    let objective = service
        .create_objective(&test_objective_request(
            "objective_priority",
            "ses_objective_priority",
            "objective-priority-create",
            1,
            None,
        ))
        .unwrap();
    let user_turn = submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_objective_priority",
            input_id: "inp_objective_user",
            turn_id: "turn_objective_user",
            job_id: "job_objective_user",
            principal_id: "user_objective",
            idempotency_key: "objective-user-work",
            text: "user work wins",
        },
    );

    let attempt_request = test_objective_admission(
        &objective.id,
        1,
        "initial",
        "objective-priority-admit-1",
        "ses_objective_priority",
        "inp_objective_priority_1",
        "turn_objective_priority_1",
        "job_objective_priority_1",
    );
    let blocked = service
        .admit_objective_attempt(&attempt_request)
        .unwrap_err();
    assert!(matches!(blocked, SystemServiceError::Conflict(_)));
    assert!(service
        .list_objective_attempts(&ListObjectiveAttempts {
            objective_id: objective.id.clone(),
            limit: None,
        })
        .unwrap()
        .is_empty());

    service
        .request_session_turn_cancel(&RequestSessionTurnCancel {
            session_id: user_turn.turn.session_id,
            turn_id: user_turn.turn.id,
            input_id: user_turn.admission.input_id,
            job_id: user_turn.job.id,
            reason: "release priority test".to_string(),
        })
        .unwrap();

    let (active, attempt, submission) =
        expect_admitted(service.admit_objective_attempt(&attempt_request).unwrap());
    assert_eq!(active.revision, 2);
    settle_test_turn_success(&service, &submission, "worker_objective_limit");
    let limited = service
        .review_objective_attempt(&ReviewObjectiveAttempt {
            id: Some("objectivereview_limit".to_string()),
            objective_id: objective.id.clone(),
            attempt_id: attempt.id,
            expected_revision: 2,
            disposition: "continue".to_string(),
            reason: Some("verification needs another attempt".to_string()),
            verifications: failed_objective_verifications(),
            idempotency_key: "objective-priority-limit-review".to_string(),
        })
        .unwrap();
    assert_eq!(limited.objective.state, "limit_reached");
    assert_eq!(limited.objective.reason.code, "max_attempts");
    assert!(limited.objective.closed_at.is_some());
}

#[test]
fn objective_budget_is_reserved_per_attempt_and_enforced_after_settlement() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_objective_budget"), None, Some("agent"), None)
        .unwrap();
    let objective = service
        .create_objective(&test_objective_request(
            "objective_budget",
            "ses_objective_budget",
            "objective-budget-create",
            3,
            Some(json!({
                "tokens": 10,
                "costMicros": null,
                "wallTimeMs": null,
                "toolCalls": null
            })),
        ))
        .unwrap();
    assert_eq!(
        objective.stop_policy.budget.as_ref().unwrap().tokens,
        Some(10)
    );

    let admission_request = test_objective_admission(
        &objective.id,
        1,
        "initial",
        "objective-budget-admit-1",
        "ses_objective_budget",
        "inp_objective_budget_1",
        "turn_objective_budget_1",
        "job_objective_budget_1",
    );
    let (_, attempt, submission) =
        expect_admitted(service.admit_objective_attempt(&admission_request).unwrap());
    let grant_id = attempt
        .budget_grant_id
        .clone()
        .expect("objective budget grant");
    let (_, retried_attempt, _) =
        expect_admitted(service.admit_objective_attempt(&admission_request).unwrap());
    assert_eq!(
        retried_attempt.budget_grant_id.as_deref(),
        Some(grant_id.as_str())
    );
    service
        .record_budget_usage(&RecordBudgetUsage {
            grant_id,
            usage: BudgetAmount {
                tokens: Some(10),
                cost_micros: None,
                wall_time_ms: None,
                tool_calls: None,
            },
            source: "objective-test".to_string(),
            source_id: attempt.id.clone(),
            idempotency_key: "objective-budget-usage".to_string(),
        })
        .unwrap();
    settle_test_turn_success(&service, &submission, "worker_objective_budget");

    let reviewed = service
        .review_objective_attempt(&ReviewObjectiveAttempt {
            id: Some("objectivereview_budget".to_string()),
            objective_id: objective.id,
            attempt_id: attempt.id,
            expected_revision: 2,
            disposition: "continue".to_string(),
            reason: Some("budget consumed".to_string()),
            verifications: failed_objective_verifications(),
            idempotency_key: "objective-budget-review".to_string(),
        })
        .unwrap();
    assert_eq!(reviewed.objective.state, "limit_reached");
    assert_eq!(reviewed.objective.reason.code, "budget");
}

#[test]
fn objective_cancellation_waits_for_an_exact_running_turn_settlement() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(
            Some("ses_objective_cancel_queued"),
            None,
            Some("agent"),
            None,
        )
        .unwrap();
    let queued_objective = service
        .create_objective(&test_objective_request(
            "objective_cancel_queued",
            "ses_objective_cancel_queued",
            "objective-cancel-queued-create",
            3,
            None,
        ))
        .unwrap();
    let (_, _, queued_submission) = expect_admitted(
        service
            .admit_objective_attempt(&test_objective_admission(
                &queued_objective.id,
                1,
                "initial",
                "objective-cancel-queued-admit",
                "ses_objective_cancel_queued",
                "inp_objective_cancel_queued",
                "turn_objective_cancel_queued",
                "job_objective_cancel_queued",
            ))
            .unwrap(),
    );
    let queued_cancelled = service
        .request_objective_cancel(&RequestObjectiveCancel {
            objective_id: queued_objective.id,
            expected_revision: 2,
            reason: "cancel queued objective".to_string(),
            idempotency_key: "objective-cancel-queued".to_string(),
        })
        .unwrap();
    assert_eq!(queued_cancelled.objective.state, "cancelled");
    assert_eq!(
        queued_cancelled.turn_cancellation.unwrap().status,
        "cancelled"
    );
    assert_eq!(
        service
            .list_session_turns(&ListSessionTurns {
                session_id: queued_submission.turn.session_id,
                state: Some("cancelled".to_string()),
                before: None,
                limit: None,
            })
            .unwrap()
            .len(),
        1
    );

    service
        .create_session(
            Some("ses_objective_cancel_running"),
            None,
            Some("agent"),
            None,
        )
        .unwrap();
    let running_objective = service
        .create_objective(&test_objective_request(
            "objective_cancel_running",
            "ses_objective_cancel_running",
            "objective-cancel-running-create",
            3,
            None,
        ))
        .unwrap();
    let (_, running_attempt, running_submission) = expect_admitted(
        service
            .admit_objective_attempt(&test_objective_admission(
                &running_objective.id,
                1,
                "initial",
                "objective-cancel-running-admit",
                "ses_objective_cancel_running",
                "inp_objective_cancel_running",
                "turn_objective_cancel_running",
                "job_objective_cancel_running",
            ))
            .unwrap(),
    );
    let job = claim_session_turn_job(&service, "worker_objective_cancel", 60_000).unwrap();
    assert_eq!(job.id, running_submission.job.id);
    let started = start_test_turn(
        &service,
        &running_submission,
        &job,
        "worker_objective_cancel",
    );
    let requested = service
        .request_objective_cancel(&RequestObjectiveCancel {
            objective_id: running_objective.id.clone(),
            expected_revision: 2,
            reason: "cancel running objective".to_string(),
            idempotency_key: "objective-cancel-running".to_string(),
        })
        .unwrap();
    assert_eq!(requested.objective.state, "cancel_requested");
    assert_eq!(requested.objective.revision, 3);
    assert_eq!(
        requested.turn_cancellation.as_ref().unwrap().status,
        "cancel_requested"
    );

    let premature_reconcile = service
        .reconcile_objective_cancellation(&ReconcileObjectiveCancellation {
            objective_id: running_objective.id.clone(),
            attempt_id: running_attempt.id.clone(),
            expected_revision: 3,
            idempotency_key: "objective-cancel-running-premature-reconcile".to_string(),
        })
        .unwrap_err();
    assert!(matches!(
        premature_reconcile,
        SystemServiceError::Conflict(_)
    ));

    service
        .settle_session_turn(&SettleSessionTurn {
            session_id: running_submission.turn.session_id,
            turn_id: running_submission.turn.id,
            attempt_id: started.attempt.id,
            input_id: running_submission.admission.input_id,
            job_id: job.id,
            worker_id: "worker_objective_cancel".to_string(),
            lease_token: job.lease_token.unwrap(),
            outcome: "cancelled".to_string(),
            provider_invocation_id: None,
            assistant_message: None,
            provider_state: None,
            result: None,
            error: None,
            reason: Some("cancel running objective".to_string()),
        })
        .unwrap();
    let cancelled = service
        .reconcile_objective_cancellation(&ReconcileObjectiveCancellation {
            objective_id: running_objective.id,
            attempt_id: running_attempt.id,
            expected_revision: 3,
            idempotency_key: "objective-cancel-running-reconcile".to_string(),
        })
        .unwrap();
    assert_eq!(cancelled.state, "cancelled");
    assert_eq!(cancelled.reason.code, "cancelled");
    assert_eq!(cancelled.revision, 4);
    assert!(cancelled.active_attempt_id.is_none());
    assert!(cancelled.closed_at.is_some());
}

#[test]
fn objective_origin_preserves_metadata_without_changing_binding_or_retry_identity() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_metadata"), None, Some("agent"), None)
        .unwrap();
    let objective = service
        .create_objective(&test_objective_request(
            "objective_metadata",
            "ses_metadata",
            "metadata-create",
            3,
            None,
        ))
        .unwrap();
    let mut request = test_objective_admission(
        &objective.id,
        objective.revision,
        "initial",
        "metadata-admit",
        "ses_metadata",
        "inp_metadata",
        "turn_metadata",
        "job_metadata",
    );
    for origin in [
        json!({"kind":"objective", "sourceRef":objective.id, "metadata":[]}),
        json!({"kind":"objective", "sourceRef":"another-objective", "metadata":{}}),
        json!({"kind":"objective", "sourceRef":objective.id, "parentRef":"other"}),
    ] {
        request.turn.origin = Some(origin);
        assert!(matches!(
            service.admit_objective_attempt(&request).unwrap_err(),
            SystemServiceError::Invariant(_)
        ));
    }
    let origin = json!({"kind":"objective", "sourceRef":objective.id, "metadata":{"executionProfile":"selected", "revision":2}});
    request.turn.origin = Some(origin.clone());
    let (_, attempt, submission) =
        expect_admitted(service.admit_objective_attempt(&request).unwrap());
    let input = service
        .list_session_inputs("ses_metadata")
        .unwrap()
        .remove(0);
    assert_eq!(input.origin, Some(origin));
    drop(service);
    let service = SystemService::open(dir.path()).unwrap();
    let (_, replay, replay_submission) =
        expect_admitted(service.admit_objective_attempt(&request).unwrap());
    assert_eq!(attempt, replay);
    assert_eq!(submission.admission, replay_submission.admission);
    assert_eq!(
        service
            .list_session_inputs("ses_metadata")
            .unwrap()
            .remove(0),
        input
    );
    request.turn.origin.as_mut().unwrap()["metadata"]["revision"] = json!(3);
    assert!(service.admit_objective_attempt(&request).is_err());
}

#[test]
fn verification_pause_requires_settled_work_and_retains_the_exact_attempt() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_verification_pause"), None, Some("agent"), None)
        .unwrap();
    let objective = service
        .create_objective(&test_objective_request(
            "objective_verification_pause",
            "ses_verification_pause",
            "verification-create",
            3,
            None,
        ))
        .unwrap();
    let pause = |revision, key: &str| ChangeObjectiveState {
        objective_id: objective.id.clone(),
        expected_revision: revision,
        reason_code: Some("verification_inconclusive".into()),
        reason: None,
        idempotency_key: key.into(),
    };
    assert!(service
        .pause_objective(&pause(1, "before-attempt"))
        .is_err());
    let (admitted, attempt, submission) = expect_admitted(
        service
            .admit_objective_attempt(&test_objective_admission(
                &objective.id,
                1,
                "initial",
                "verification-admit",
                "ses_verification_pause",
                "inp_verification_pause",
                "turn_verification_pause",
                "job_verification_pause",
            ))
            .unwrap(),
    );
    assert!(service
        .pause_objective(&pause(admitted.revision, "before-settlement"))
        .is_err());
    settle_test_turn_success(&service, &submission, "worker_verification_pause");
    let paused = service
        .pause_objective(&pause(admitted.revision, "after-settlement"))
        .unwrap();
    assert_eq!(paused.state, "paused");
    assert_eq!(paused.reason.code, "verification_inconclusive");
    assert_eq!(
        paused.active_attempt_id.as_deref(),
        Some(attempt.id.as_str())
    );
    assert_eq!(
        service
            .pause_objective(&pause(admitted.revision, "after-settlement"))
            .unwrap(),
        paused
    );
    let resumed = service
        .resume_objective(&ChangeObjectiveState {
            objective_id: objective.id.clone(),
            expected_revision: paused.revision,
            reason_code: None,
            reason: None,
            idempotency_key: "retry-check".into(),
        })
        .unwrap();
    assert_eq!(resumed.active_attempt_id, paused.active_attempt_id);
    assert_eq!(resumed.state, "active");
    assert!(service
        .resume_objective(&pause(resumed.revision, "invalid-resume-reason"))
        .is_err());
    let completed = service
        .review_objective_attempt(&ReviewObjectiveAttempt {
            id: Some("verification-review".into()),
            objective_id: objective.id,
            attempt_id: attempt.id,
            expected_revision: resumed.revision,
            disposition: "succeeded".into(),
            reason: Some("Confirmed existing result".into()),
            verifications: passed_objective_verifications(),
            idempotency_key: "verification-review".into(),
        })
        .unwrap();
    assert_eq!(completed.objective.state, "succeeded");
}
