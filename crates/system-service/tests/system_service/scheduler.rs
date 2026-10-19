use super::support::{test_turn_request, TestTurn};
use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::{
    ClaimJob, CompleteJob, EnqueueJob, FailJob, HeartbeatJob, RetryPolicy, RetryStrategy,
    SchedulerJobKind, SystemService,
};

#[test]
fn scheduler_enqueues_claims_heartbeats_and_completes_jobs() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();

    let low = service
        .enqueue_job(&EnqueueJob {
            id: Some("job_low".to_string()),
            kind: SchedulerJobKind::MemoryCompaction,
            queue: None,
            principal_id: "user_scheduler".to_string(),
            payload: json!({ "sessionId": "ses_low" }),
            scheduled_at: Some(10),
            not_before: Some(10),
            priority: Some(1),
            concurrency_key: None,
            max_attempts: Some(2),
            retry_policy: Some(RetryPolicy {
                strategy: RetryStrategy::Fixed,
                initial_delay_ms: Some(100),
                max_delay_ms: Some(100),
            }),
            idempotency_key: Some("same_job".to_string()),
            budget_grant_id: None,
        })
        .unwrap();
    let duplicate = service
        .enqueue_job(&EnqueueJob {
            id: Some("job_duplicate".to_string()),
            kind: SchedulerJobKind::MemoryCompaction,
            queue: None,
            principal_id: "user_scheduler".to_string(),
            payload: json!({ "sessionId": "ses_duplicate" }),
            scheduled_at: Some(10),
            not_before: Some(10),
            priority: Some(1),
            concurrency_key: None,
            max_attempts: Some(2),
            retry_policy: None,
            idempotency_key: Some("same_job".to_string()),
            budget_grant_id: None,
        })
        .unwrap();
    assert_eq!(duplicate.id, low.id);

    service
        .enqueue_job(&EnqueueJob {
            id: Some("job_high".to_string()),
            kind: SchedulerJobKind::ResourceCleanup,
            queue: None,
            principal_id: "user_scheduler".to_string(),
            payload: json!({ "path": "files/tmp" }),
            scheduled_at: Some(10),
            not_before: Some(10),
            priority: Some(10),
            concurrency_key: None,
            max_attempts: Some(1),
            retry_policy: None,
            idempotency_key: None,
            budget_grant_id: None,
        })
        .unwrap();

    let claim = service
        .claim_job(&wanex_system_service::ClaimJob {
            worker_id: "worker_1".to_string(),
            lease_ms: 60_000,
            kinds: None,
            queues: None,
        })
        .unwrap()
        .unwrap();
    assert_eq!(claim.id, "job_high");
    assert_eq!(claim.state, "running");
    assert_eq!(claim.attempt, 1);

    let heartbeat = service
        .heartbeat_job(&HeartbeatJob {
            job_id: claim.id.clone(),
            worker_id: "worker_1".to_string(),
            lease_token: claim.lease_token.clone().unwrap(),
            lease_ms: 60_000,
        })
        .unwrap()
        .unwrap();
    assert!(heartbeat.lease_expires_at >= claim.lease_expires_at);

    let completed = service
        .complete_job(&CompleteJob {
            job_id: claim.id.clone(),
            worker_id: "worker_1".to_string(),
            lease_token: claim.lease_token.unwrap(),
            result: Some(json!({ "ok": true })),
        })
        .unwrap()
        .unwrap();
    assert_eq!(completed.state, "succeeded");
    assert_eq!(completed.result, Some(json!({ "ok": true })));
    assert_eq!(completed.last_error, None);

    let fetched = service
        .get_job(&wanex_system_service::GetJob {
            job_id: "job_high".to_string(),
        })
        .unwrap()
        .unwrap();
    assert_eq!(fetched.id, "job_high");
    assert_eq!(fetched.state, "succeeded");
    assert_eq!(fetched.result, Some(json!({ "ok": true })));

    let missing = service
        .get_job(&wanex_system_service::GetJob {
            job_id: "job_missing".to_string(),
        })
        .unwrap();
    assert!(missing.is_none());

    let ready = service
        .claim_job(&wanex_system_service::ClaimJob {
            worker_id: "worker_2".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::MemoryCompaction]),
            queues: None,
        })
        .unwrap()
        .unwrap();
    assert_eq!(ready.id, "job_low");
}

#[test]
fn scheduler_claims_only_the_requested_queue() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();

    for (id, queue) in [("job_assistant", "assistant"), ("job_coding", "coding")] {
        let job = service
            .enqueue_job(&EnqueueJob {
                id: Some(id.to_string()),
                kind: SchedulerJobKind::MemoryCompaction,
                queue: Some(queue.to_string()),
                principal_id: "queue_test".to_string(),
                payload: json!({ "queue": queue }),
                scheduled_at: Some(10),
                not_before: Some(10),
                priority: None,
                concurrency_key: None,
                max_attempts: Some(1),
                retry_policy: None,
                idempotency_key: None,
                budget_grant_id: None,
            })
            .unwrap();
        assert_eq!(job.queue, queue);
    }

    let coding = service
        .claim_job(&ClaimJob {
            worker_id: "coding_worker".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::MemoryCompaction]),
            queues: Some(vec!["coding".to_string()]),
        })
        .unwrap()
        .unwrap();
    assert_eq!(coding.id, "job_coding");
    assert_eq!(coding.queue, "coding");

    let assistant = service
        .claim_job(&ClaimJob {
            worker_id: "assistant_worker".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::MemoryCompaction]),
            queues: Some(vec!["assistant".to_string()]),
        })
        .unwrap()
        .unwrap();
    assert_eq!(assistant.id, "job_assistant");
    assert_eq!(assistant.queue, "assistant");
}

#[test]
fn repeated_session_turn_submission_must_keep_its_queue() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_queue_idempotency"), None, Some("agent"), None)
        .unwrap();

    let request = test_turn_request(TestTurn {
        session_id: "ses_queue_idempotency",
        input_id: "inp_queue_idempotency",
        turn_id: "turn_queue_idempotency",
        job_id: "job_queue_idempotency",
        principal_id: "queue_test",
        idempotency_key: "queue-idempotency:turn",
        text: "queue identity must be stable",
    });
    let submitted = service.submit_session_turn(&request).unwrap();
    assert_eq!(submitted.job.queue, "default");

    let mut conflicting = request.clone();
    conflicting.queue = Some("coding".to_string());
    let error = service.submit_session_turn(&conflicting).unwrap_err();
    assert!(error
        .to_string()
        .contains("conflicting repeated session turn scheduler job"));
}

#[test]
fn scheduler_accepts_workspace_task_jobs() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();

    let enqueued = service
        .enqueue_job(&EnqueueJob {
            id: Some("job_workspace_task".to_string()),
            kind: SchedulerJobKind::WorkspaceTask,
            queue: None,
            principal_id: "user_workspace_task".to_string(),
            payload: json!({
                "handlerId": "handler.workspace",
                "taskId": "wtsk_system",
                "workspaceId": "workspace_system"
            }),
            scheduled_at: Some(10),
            not_before: Some(10),
            priority: Some(3),
            concurrency_key: None,
            max_attempts: Some(1),
            retry_policy: None,
            idempotency_key: None,
            budget_grant_id: None,
        })
        .unwrap();
    assert_eq!(enqueued.kind, "workspace.task");

    let claimed = service
        .claim_job(&wanex_system_service::ClaimJob {
            worker_id: "worker_workspace_task".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::WorkspaceTask]),
            queues: None,
        })
        .unwrap()
        .unwrap();
    assert_eq!(claimed.id, "job_workspace_task");
    assert_eq!(claimed.kind, "workspace.task");
    assert_eq!(claimed.state, "running");

    let completed = service
        .complete_job(&CompleteJob {
            job_id: claimed.id,
            worker_id: "worker_workspace_task".to_string(),
            lease_token: claimed.lease_token.unwrap(),
            result: Some(json!({
                "taskId": "wtsk_system",
                "status": "succeeded",
                "resourceIds": []
            })),
        })
        .unwrap()
        .unwrap();
    assert_eq!(completed.state, "succeeded");
    assert_eq!(completed.result.as_ref().unwrap()["taskId"], "wtsk_system");
}

#[test]
fn scheduler_retries_reclaims_expired_leases_and_cancels_jobs() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .enqueue_job(&EnqueueJob {
            id: Some("job_retry".to_string()),
            kind: SchedulerJobKind::ProviderRetry,
            queue: None,
            principal_id: "user_scheduler".to_string(),
            payload: json!({ "provider": "fake" }),
            scheduled_at: Some(10),
            not_before: Some(10),
            priority: Some(1),
            concurrency_key: None,
            max_attempts: Some(2),
            retry_policy: Some(RetryPolicy {
                strategy: RetryStrategy::Fixed,
                initial_delay_ms: Some(0),
                max_delay_ms: Some(0),
            }),
            idempotency_key: None,
            budget_grant_id: None,
        })
        .unwrap();
    let first = service
        .claim_job(&wanex_system_service::ClaimJob {
            worker_id: "worker_retry".to_string(),
            lease_ms: 60_000,
            kinds: None,
            queues: None,
        })
        .unwrap()
        .unwrap();
    let retry = service
        .fail_job(&FailJob {
            job_id: first.id.clone(),
            worker_id: "worker_retry".to_string(),
            lease_token: first.lease_token.unwrap(),
            error: json!({ "type": "provider.timeout" }),
        })
        .unwrap()
        .unwrap();
    assert_eq!(retry.state, "retry_scheduled");

    let second = service
        .claim_job(&wanex_system_service::ClaimJob {
            worker_id: "worker_retry_2".to_string(),
            lease_ms: 1,
            kinds: None,
            queues: None,
        })
        .unwrap()
        .unwrap();
    assert_eq!(second.id, "job_retry");
    assert_eq!(second.attempt, 2);

    std::thread::sleep(std::time::Duration::from_millis(5));

    let reclaimed = service
        .claim_job(&wanex_system_service::ClaimJob {
            worker_id: "worker_retry_3".to_string(),
            lease_ms: 60_000,
            kinds: None,
            queues: None,
        })
        .unwrap()
        .unwrap();
    assert_eq!(reclaimed.id, "job_retry");
    assert_eq!(reclaimed.attempt, 3);

    let cancelled = service
        .cancel_job(&wanex_system_service::CancelJob {
            job_id: reclaimed.id,
            reason: "no longer needed".to_string(),
        })
        .unwrap()
        .unwrap();
    assert_eq!(cancelled.state, "cancelled");
    assert!(service
        .claim_job(&wanex_system_service::ClaimJob {
            worker_id: "worker_after_cancel".to_string(),
            lease_ms: 60_000,
            kinds: None,
            queues: None,
        })
        .unwrap()
        .is_none());
}
