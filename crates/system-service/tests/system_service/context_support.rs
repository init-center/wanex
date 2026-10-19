use super::support::{
    settle_test_turn_success, sha256_hex, submit_test_turn, test_execution_binding, TestTurn,
};
use serde_json::json;
use wanex_system_service::{
    BeginContextEpoch, ClaimJob, ContextEpochMutationIdentity, EnqueueJob,
    FinishContextEpochGeneration, MarkContextEpochOutputObserved, SchedulerJobKind,
    SchedulerJobRecord, SystemService,
};

pub(super) fn seed_context_turns(service: &SystemService, session_id: &str, count: usize) {
    service
        .create_session(Some(session_id), None, Some("agent"), None)
        .unwrap();
    for index in 1..=count {
        let suffix = format!("{session_id}_{index}");
        let submission = submit_test_turn(
            service,
            TestTurn {
                session_id,
                input_id: &format!("inp_{suffix}"),
                turn_id: &format!("turn_{suffix}"),
                job_id: &format!("job_turn_{suffix}"),
                principal_id: "user_context",
                idempotency_key: &format!("idem_{suffix}"),
                text: "remember canonical context",
            },
        );
        settle_test_turn_success(service, &submission, &format!("worker_turn_{suffix}"));
    }
}

pub(super) fn claim_context_job(
    service: &SystemService,
    job_id: &str,
    worker_id: &str,
    session_id: &str,
) -> SchedulerJobRecord {
    service
        .enqueue_job(&EnqueueJob {
            id: Some(job_id.to_string()),
            kind: SchedulerJobKind::MemoryCompaction,
            queue: None,
            principal_id: "context_worker".to_string(),
            payload: json!({ "evidence": { "sessionId": session_id } }),
            scheduled_at: None,
            not_before: None,
            priority: None,
            concurrency_key: None,
            max_attempts: Some(1),
            retry_policy: None,
            idempotency_key: None,
            budget_grant_id: None,
        })
        .unwrap();
    service
        .claim_job(&ClaimJob {
            worker_id: worker_id.to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::MemoryCompaction]),
            queues: None,
        })
        .unwrap()
        .unwrap()
}

pub(super) fn context_epoch_request(
    epoch_id: &str,
    job: &SchedulerJobRecord,
    worker_id: &str,
    messages: &[wanex_system_service::SessionMessageRecord],
    cut_message_index: usize,
    previous: Option<&wanex_system_service::ContextEpochRecord>,
    digest_seed: &str,
) -> BeginContextEpoch {
    let cut = &messages[cut_message_index];
    let retained = &messages[cut_message_index + 1];
    let head = messages.last().unwrap();
    BeginContextEpoch {
        id: epoch_id.to_string(),
        session_id: cut.session_id.clone(),
        job_id: job.id.clone(),
        worker_id: worker_id.to_string(),
        lease_token: job.lease_token.clone().unwrap(),
        max_provider_attempts: 2,
        previous_epoch_id: previous.map(|epoch| epoch.id.clone()),
        previous_summary_digest: previous.and_then(|epoch| epoch.summary_digest.clone()),
        source_head_sequence: head.sequence,
        source_head_message_id: head.id.clone(),
        cut_sequence: cut.sequence,
        cut_message_id: cut.id.clone(),
        retained_from_sequence: retained.sequence,
        retained_from_message_id: retained.id.clone(),
        source_digest: digest_seed.repeat(64),
        policy: json!({ "algorithm": "semantic-summary", "seed": digest_seed }),
        policy_digest: digest_seed.repeat(64),
        model_endpoint: test_execution_binding(digest_seed)["modelEndpoint"].clone(),
        request_digest: digest_seed.repeat(64),
        token_estimate_before: 200,
    }
}

pub(super) fn context_epoch_identity(
    epoch_id: &str,
    job: &SchedulerJobRecord,
    worker_id: &str,
) -> ContextEpochMutationIdentity {
    ContextEpochMutationIdentity {
        epoch_id: epoch_id.to_string(),
        job_id: job.id.clone(),
        worker_id: worker_id.to_string(),
        lease_token: job.lease_token.clone().unwrap(),
    }
}

pub(super) fn complete_context_epoch(
    service: &SystemService,
    request: &BeginContextEpoch,
    job: &SchedulerJobRecord,
    worker_id: &str,
) -> wanex_system_service::ContextEpochRecord {
    let prepared = service.begin_context_epoch(request).unwrap();
    let dispatched = service
        .mark_context_epoch_dispatched(&context_epoch_identity(&prepared.id, job, worker_id))
        .unwrap();
    service
        .mark_context_epoch_output_observed(&MarkContextEpochOutputObserved {
            epoch_id: prepared.id.clone(),
            job_id: job.id.clone(),
            worker_id: worker_id.to_string(),
            lease_token: job.lease_token.clone().unwrap(),
            generation_attempt: dispatched.generation_attempt,
        })
        .unwrap();
    let summary = format!("## Goal\nSummary for {}", prepared.id);
    service
        .finish_context_epoch_generation(&FinishContextEpochGeneration {
            epoch_id: prepared.id,
            job_id: job.id.clone(),
            worker_id: worker_id.to_string(),
            lease_token: job.lease_token.clone().unwrap(),
            generation_attempt: dispatched.generation_attempt,
            outcome: "succeeded".to_string(),
            retryable: None,
            summary: Some(summary.clone()),
            summary_digest: Some(sha256_hex(summary.as_bytes())),
            usage: None,
            error: None,
            token_estimate_after: Some(50),
            token_savings: Some(150),
        })
        .unwrap()
}
