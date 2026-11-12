use super::{
    context_support::{
        claim_context_job, complete_context_epoch, context_epoch_identity, context_epoch_request,
        seed_context_turns,
    },
    support::sha256_hex,
};
use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::{
    ActivateContextEpoch, ContextEpochMutationIdentity, FinishContextEpochGeneration,
    GetActiveContextEpoch, ListContextEpochs, MarkContextEpochOutputObserved, PruneContextEpochs,
    SystemService, SystemServiceError,
};

#[test]
fn persists_lease_fenced_semantic_context_epoch_lifecycle() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    seed_context_turns(&service, "ses_ctx", 2);
    let canonical_before = service.list_session_messages("ses_ctx").unwrap();
    let wrong_job = claim_context_job(
        &service,
        "job_ctx_wrong_session",
        "worker_ctx_wrong_session",
        "ses_other",
    );
    let wrong_request = context_epoch_request(
        "ctxepoch_ctx_wrong_session",
        &wrong_job,
        "worker_ctx_wrong_session",
        &canonical_before,
        1,
        None,
        "f",
    );
    let wrong_error = service.begin_context_epoch(&wrong_request).unwrap_err();
    assert!(wrong_error
        .to_string()
        .contains("not authorized for its session"));
    let job = claim_context_job(&service, "job_ctx", "worker_ctx", "ses_ctx");
    let messages = service.list_session_messages("ses_ctx").unwrap();
    let request =
        context_epoch_request("ctxepoch_ctx", &job, "worker_ctx", &messages, 1, None, "a");

    let prepared = service.begin_context_epoch(&request).unwrap();
    assert_eq!(prepared.generation_state, "prepared");
    assert_eq!(service.begin_context_epoch(&request).unwrap(), prepared);

    let stale = service
        .mark_context_epoch_dispatched(&ContextEpochMutationIdentity {
            epoch_id: prepared.id.clone(),
            job_id: job.id.clone(),
            worker_id: "worker_ctx".to_string(),
            lease_token: "stale-lease".to_string(),
        })
        .unwrap_err();
    assert!(matches!(stale, SystemServiceError::Invariant(_)));

    let identity = context_epoch_identity(&prepared.id, &job, "worker_ctx");
    let first_dispatch = service.mark_context_epoch_dispatched(&identity).unwrap();
    assert_eq!(first_dispatch.generation_attempt, 1);
    let retryable = service
        .finish_context_epoch_generation(&FinishContextEpochGeneration {
            epoch_id: prepared.id.clone(),
            job_id: job.id.clone(),
            worker_id: "worker_ctx".to_string(),
            lease_token: job.lease_token.clone().unwrap(),
            generation_attempt: 1,
            outcome: "failed_before_output".to_string(),
            retryable: Some(true),
            summary: None,
            summary_digest: None,
            usage: None,
            error: Some(json!({ "category": "network" })),
            token_estimate_after: None,
            token_savings: None,
        })
        .unwrap();
    assert_eq!(retryable.state, "building");
    assert_eq!(retryable.generation_state, "failed_before_output");

    let second_dispatch = service.mark_context_epoch_dispatched(&identity).unwrap();
    assert_eq!(second_dispatch.generation_attempt, 2);
    service
        .mark_context_epoch_output_observed(&MarkContextEpochOutputObserved {
            epoch_id: prepared.id.clone(),
            job_id: job.id.clone(),
            worker_id: "worker_ctx".to_string(),
            lease_token: job.lease_token.clone().unwrap(),
            generation_attempt: 2,
        })
        .unwrap();
    let summary = "## Goal\nPreserve semantic context";
    let succeeded = service
        .finish_context_epoch_generation(&FinishContextEpochGeneration {
            epoch_id: prepared.id.clone(),
            job_id: job.id.clone(),
            worker_id: "worker_ctx".to_string(),
            lease_token: job.lease_token.clone().unwrap(),
            generation_attempt: 2,
            outcome: "succeeded".to_string(),
            retryable: None,
            summary: Some(summary.to_string()),
            summary_digest: Some(sha256_hex(summary.as_bytes())),
            usage: Some(json!({ "inputTokens": 80, "outputTokens": 12 })),
            error: None,
            token_estimate_after: Some(50),
            token_savings: Some(150),
        })
        .unwrap();
    assert_eq!(succeeded.generation_state, "succeeded");

    let active = service
        .activate_context_epoch(&ActivateContextEpoch {
            epoch_id: prepared.id,
            job_id: job.id,
            worker_id: "worker_ctx".to_string(),
            lease_token: job.lease_token.unwrap(),
            expected_previous_epoch_id: None,
        })
        .unwrap();
    assert_eq!(active.state, "active");
    assert_eq!(active.summary.as_deref(), Some(summary));
    assert_eq!(
        service
            .get_active_context_epoch(&GetActiveContextEpoch {
                session_id: "ses_ctx".to_string(),
            })
            .unwrap()
            .unwrap()
            .id,
        active.id
    );
    assert_eq!(
        service.list_session_messages("ses_ctx").unwrap(),
        canonical_before
    );
}

#[test]
fn rejects_stale_context_predecessor_and_prunes_superseded_epochs() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    seed_context_turns(&service, "ses_ctx_race", 3);
    let messages = service.list_session_messages("ses_ctx_race").unwrap();

    let first_job = claim_context_job(
        &service,
        "job_ctx_first",
        "worker_ctx_first",
        "ses_ctx_race",
    );
    let first_request = context_epoch_request(
        "ctxepoch_ctx_first",
        &first_job,
        "worker_ctx_first",
        &messages,
        1,
        None,
        "b",
    );
    let first = complete_context_epoch(&service, &first_request, &first_job, "worker_ctx_first");
    let first_active = service
        .activate_context_epoch(&ActivateContextEpoch {
            epoch_id: first.id.clone(),
            job_id: first_job.id,
            worker_id: "worker_ctx_first".to_string(),
            lease_token: first_job.lease_token.unwrap(),
            expected_previous_epoch_id: None,
        })
        .unwrap();

    let candidate_job = claim_context_job(
        &service,
        "job_ctx_candidate",
        "worker_ctx_candidate",
        "ses_ctx_race",
    );
    let candidate_request = context_epoch_request(
        "ctxepoch_ctx_candidate",
        &candidate_job,
        "worker_ctx_candidate",
        &messages,
        3,
        Some(&first_active),
        "c",
    );
    let candidate = complete_context_epoch(
        &service,
        &candidate_request,
        &candidate_job,
        "worker_ctx_candidate",
    );

    let winner_job = claim_context_job(
        &service,
        "job_ctx_winner",
        "worker_ctx_winner",
        "ses_ctx_race",
    );
    let winner_request = context_epoch_request(
        "ctxepoch_ctx_winner",
        &winner_job,
        "worker_ctx_winner",
        &messages,
        3,
        Some(&first_active),
        "d",
    );
    let winner =
        complete_context_epoch(&service, &winner_request, &winner_job, "worker_ctx_winner");
    let winner = service
        .activate_context_epoch(&ActivateContextEpoch {
            epoch_id: winner.id,
            job_id: winner_job.id,
            worker_id: "worker_ctx_winner".to_string(),
            lease_token: winner_job.lease_token.unwrap(),
            expected_previous_epoch_id: Some(first_active.id.clone()),
        })
        .unwrap();

    let stale_activation = service
        .activate_context_epoch(&ActivateContextEpoch {
            epoch_id: candidate.id,
            job_id: candidate_job.id,
            worker_id: "worker_ctx_candidate".to_string(),
            lease_token: candidate_job.lease_token.unwrap(),
            expected_previous_epoch_id: Some(first_active.id),
        })
        .unwrap_err();
    assert!(matches!(stale_activation, SystemServiceError::Invariant(_)));
    assert_eq!(
        service
            .get_active_context_epoch(&GetActiveContextEpoch {
                session_id: "ses_ctx_race".to_string(),
            })
            .unwrap()
            .unwrap()
            .id,
        winner.id
    );

    let dry_run = service
        .prune_context_epochs(&PruneContextEpochs {
            session_id: "ses_ctx_race".to_string(),
            keep_last_superseded: Some(0),
            older_than_updated_at: None,
            dry_run: Some(true),
        })
        .unwrap();
    assert!(dry_run.dry_run);
    assert_eq!(dry_run.scanned_count, 1);
    assert_eq!(dry_run.deleted_epoch_ids, vec!["ctxepoch_ctx_first"]);
    assert_eq!(
        service
            .list_context_epochs(&ListContextEpochs {
                session_id: "ses_ctx_race".to_string(),
                state: Some("superseded".to_string()),
            })
            .unwrap()
            .len(),
        1
    );
    let pruned = service
        .prune_context_epochs(&PruneContextEpochs {
            session_id: "ses_ctx_race".to_string(),
            keep_last_superseded: Some(0),
            older_than_updated_at: None,
            dry_run: None,
        })
        .unwrap();
    assert_eq!(pruned.deleted_epoch_ids, vec!["ctxepoch_ctx_first"]);
}

#[test]
fn rejects_unpublished_summaries_with_frozen_limits_and_cancels_atomically() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    seed_context_turns(&service, "ses_rejected", 2);
    let messages = service.list_session_messages("ses_rejected").unwrap();
    let job = claim_context_job(&service, "job_rejected", "worker_rejected", "ses_rejected");
    let mut request = context_epoch_request(
        "epoch_rejected",
        &job,
        "worker_rejected",
        &messages,
        1,
        None,
        "a",
    );
    request.policy = json!({"algorithm":"semantic-summary", "generation":{"initialOutputTokens":16384,"maxOutputTokens":32768}});
    service.begin_context_epoch(&request).unwrap();
    let identity = context_epoch_identity(&request.id, &job, "worker_rejected");
    service.mark_context_epoch_dispatched(&identity).unwrap();
    let mut rejection = FinishContextEpochGeneration {
        epoch_id: request.id.clone(),
        job_id: job.id.clone(),
        worker_id: "worker_rejected".into(),
        lease_token: job.lease_token.clone().unwrap(),
        generation_attempt: 1,
        outcome: "rejected".into(),
        retryable: Some(true),
        summary: None,
        summary_digest: None,
        usage: Some(json!({"outputTokens":16384})),
        error: Some(json!({"code":"summary_truncated"})),
        token_estimate_after: None,
        token_savings: None,
    };
    let mut forged = rejection.clone();
    forged.error = Some(json!({"code":"unknown"}));
    assert!(service.finish_context_epoch_generation(&forged).is_err());
    forged.error = Some(json!({"code":"summary_invalid"}));
    assert!(service.finish_context_epoch_generation(&forged).is_err());
    forged = rejection.clone();
    forged.generation_attempt = 2;
    assert!(service.finish_context_epoch_generation(&forged).is_err());
    let rejected = service.finish_context_epoch_generation(&rejection).unwrap();
    assert_eq!(rejected.state, "building");
    assert!(rejected.summary.is_none());
    service.mark_context_epoch_dispatched(&identity).unwrap();
    rejection.generation_attempt = 2;
    assert!(
        service.finish_context_epoch_generation(&rejection).is_err(),
        "ceiling exhaustion cannot request another identical truncated call"
    );
    let cancelled = service
        .cancel_job(&wanex_system_service::CancelJob {
            job_id: job.id.clone(),
            reason: "explicit stop".into(),
        })
        .unwrap()
        .unwrap();
    assert_eq!(cancelled.state, "cancelled");
    let epochs = service
        .list_context_epochs(&ListContextEpochs {
            session_id: "ses_rejected".into(),
            state: None,
        })
        .unwrap();
    assert_eq!(epochs[0].generation_state, "cancelled");
    assert_eq!(epochs[0].state, "failed");
    assert!(service.mark_context_epoch_dispatched(&identity).is_err());
    rejection.retryable = Some(false);
    assert!(service.finish_context_epoch_generation(&rejection).is_err());
    assert!(service
        .get_active_context_epoch(&GetActiveContextEpoch {
            session_id: "ses_rejected".into(),
        })
        .unwrap()
        .is_none());
    assert_eq!(
        service.list_session_messages("ses_rejected").unwrap(),
        messages
    );
}
