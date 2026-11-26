use super::{
    media_support::{
        claim_media_generation, deferred_media_tool_request, media_generation_binding,
        prepare_deferred_media_tool, submit_media_generation, DeferredMediaVariant,
    },
    support::{claim_session_turn_job, sha256_hex, sha256_json, start_test_turn, test_now_ms},
};
use serde_json::json;
use std::time::Duration;
use tempfile::tempdir;
use wanex_system_service::{
    ClaimJob, IngestResource, ListSessionTurns, RequestSessionTurnCancel,
    ResolveToolExecutionRecovery, SchedulerJobKind, SystemService, SystemServiceError,
    ToolResultContentPart,
};

#[test]
fn media_generation_persists_and_validates_frozen_model_options() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let mut binding = media_generation_binding("model-options");
    binding["model"]["generationOptions"] = json!([
        {"name":"n","description":"Image count","type":"integer","minimum":1,"maximum":2},
        {"name":"quality","description":"Image quality","type":"string","enum":["high","low"]}
    ]);
    binding["endpointDigest"] = json!(sha256_json(&json!({
        "id": binding["endpointId"], "connection": binding["connection"],
        "protocol": binding["protocol"], "model": binding["model"]
    })));
    for (index, options) in [
        json!({"n":3}),
        json!({"quality":"auto"}),
        json!({"unknown":true}),
    ]
    .iter()
    .enumerate()
    {
        let mut invalid = binding.clone();
        invalid["request"]["options"] = options.clone();
        invalid["requestDigest"] = json!(sha256_json(&invalid["request"]));
        assert!(service
            .submit_media_generation(&wanex_system_service::SubmitMediaGenerationOperation {
                id: None,
                job_id: None,
                principal_id: "media-options-user".to_string(),
                idempotency_key: format!("invalid-options-{index}"),
                binding: invalid,
                priority: None,
            })
            .is_err());
    }
    assert!(service
        .list_media_generations(&wanex_system_service::ListMediaGenerationOperations {
            principal_id: Some("media-options-user".to_string()),
            state: None,
            limit: None,
        })
        .unwrap()
        .is_empty());
    binding["request"]["options"] = json!({"n":2,"quality":"high"});
    binding["requestDigest"] = json!(sha256_json(&binding["request"]));
    service
        .submit_media_generation(&wanex_system_service::SubmitMediaGenerationOperation {
            id: None,
            job_id: None,
            principal_id: "media-options-user".to_string(),
            idempotency_key: "valid-options".to_string(),
            binding: binding.clone(),
            priority: None,
        })
        .unwrap();
    drop(service);
    let reopened = SystemService::open(dir.path()).unwrap();
    let records = reopened
        .list_media_generations(&wanex_system_service::ListMediaGenerationOperations {
            principal_id: Some("media-options-user".to_string()),
            state: None,
            limit: None,
        })
        .unwrap();
    assert_eq!(records.len(), 1);
    assert_eq!(records[0].binding, binding);
}

#[test]
fn media_generation_rejects_altered_request_evidence_before_enqueue() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let mut binding = media_generation_binding("altered-evidence");
    binding["request"]["prompt"] = json!("altered after digest");
    let result =
        service.submit_media_generation(&wanex_system_service::SubmitMediaGenerationOperation {
            id: Some("media-altered-evidence".to_string()),
            job_id: Some("media-altered-evidence-job".to_string()),
            principal_id: "media-user".to_string(),
            idempotency_key: "media-altered-evidence-key".to_string(),
            binding,
            priority: None,
        });
    assert!(matches!(result, Err(SystemServiceError::InvalidInput(_))));
    assert!(service
        .list_media_generations(&wanex_system_service::ListMediaGenerationOperations {
            principal_id: Some("media-user".to_string()),
            state: None,
            limit: None,
        })
        .unwrap()
        .is_empty());
}

#[test]
fn media_generation_submission_is_atomic_idempotent_and_lease_fenced() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let submitted = submit_media_generation(&service, "atomic");

    assert_eq!(submitted.operation.state, "queued");
    assert_eq!(submitted.job.kind, "media.generate");
    assert_eq!(submitted.job.payload["operationId"], submitted.operation.id);
    let repeated = submit_media_generation(&service, "atomic");
    assert_eq!(repeated.operation.id, submitted.operation.id);
    assert_eq!(repeated.job.id, submitted.job.id);

    let rollback =
        service.submit_media_generation(&wanex_system_service::SubmitMediaGenerationOperation {
            id: Some(submitted.operation.id.clone()),
            job_id: Some("job_media_rollback".to_string()),
            principal_id: "media-user".to_string(),
            idempotency_key: "media-key-rollback".to_string(),
            binding: media_generation_binding("rollback"),
            priority: None,
        });
    assert!(rollback.is_err());
    assert!(service
        .get_job(&wanex_system_service::GetJob {
            job_id: "job_media_rollback".to_string(),
        })
        .unwrap()
        .is_none());

    let claimed = claim_media_generation(&service, "media-worker", 60_000);
    let lease_token = claimed.lease_token.clone().unwrap();
    let fenced =
        service.begin_media_generation(&wanex_system_service::BeginMediaGenerationOperation {
            operation_id: submitted.operation.id.clone(),
            worker_id: "media-worker".to_string(),
            lease_token: "wrong-token".to_string(),
        });
    assert!(matches!(fenced, Err(SystemServiceError::Invariant(_))));
    let begun = service
        .begin_media_generation(&wanex_system_service::BeginMediaGenerationOperation {
            operation_id: submitted.operation.id,
            worker_id: "media-worker".to_string(),
            lease_token,
        })
        .unwrap()
        .unwrap();
    assert_eq!(begun.action, "started");
    assert_eq!(begun.operation.state, "submitting");
}

#[test]
fn media_generation_reference_inputs_require_model_image_support_before_enqueue() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let mut binding = media_generation_binding("text-only-reference");
    binding["request"]["inputResources"] = json!([{
        "resourceId": "res_reference", "sha256": "a".repeat(64),
        "sizeBytes": 3, "kind": "image", "mediaType": "image/png"
    }]);
    binding["requestDigest"] = json!(sha256_json(&binding["request"]));
    let error = service
        .submit_media_generation(&wanex_system_service::SubmitMediaGenerationOperation {
            id: Some("media-text-only-reference".to_string()),
            job_id: Some("job-text-only-reference".to_string()),
            principal_id: "media-user".to_string(),
            idempotency_key: "media-text-only-reference".to_string(),
            binding,
            priority: None,
        })
        .unwrap_err();
    assert!(
        error
            .to_string()
            .contains("capability route endpoint does not satisfy its requirement"),
        "{error}"
    );
    assert!(service
        .list_media_generations(&wanex_system_service::ListMediaGenerationOperations {
            principal_id: None,
            state: None,
            limit: None,
        })
        .unwrap()
        .is_empty());
    assert!(service
        .get_job(&wanex_system_service::GetJob {
            job_id: "job-text-only-reference".to_string(),
        })
        .unwrap()
        .is_none());
}

#[test]
fn media_generation_persists_acceptance_during_cancel_race() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let submitted = submit_media_generation(&service, "cancel-race");
    let claimed = claim_media_generation(&service, "media-cancel-worker", 60_000);
    let lease_token = claimed.lease_token.clone().unwrap();
    service
        .begin_media_generation(&wanex_system_service::BeginMediaGenerationOperation {
            operation_id: submitted.operation.id.clone(),
            worker_id: "media-cancel-worker".to_string(),
            lease_token: lease_token.clone(),
        })
        .unwrap();
    let cancelled = service
        .request_media_generation_cancel(&wanex_system_service::RequestMediaGenerationCancel {
            operation_id: submitted.operation.id.clone(),
            reason: "cancel raced with provider acceptance".to_string(),
        })
        .unwrap()
        .unwrap();
    assert_eq!(cancelled.state, "cancel_requested");

    let accepted = service
        .accept_media_generation(&wanex_system_service::AcceptMediaGenerationOperation {
            operation_id: submitted.operation.id.clone(),
            worker_id: "media-cancel-worker".to_string(),
            lease_token: lease_token.clone(),
            external_operation_id: "provider-operation-cancel-race".to_string(),
            provider_checkpoint: Some(json!({ "cursor": 1 })),
        })
        .unwrap()
        .unwrap();
    assert_eq!(accepted.state, "cancel_requested");
    assert_eq!(
        accepted.external_operation_id.as_deref(),
        Some("provider-operation-cancel-race")
    );

    let suspension = service
        .suspend_media_generation(&wanex_system_service::SuspendMediaGenerationOperation {
            operation_id: submitted.operation.id.clone(),
            worker_id: "media-cancel-worker".to_string(),
            lease_token: lease_token.clone(),
            delay_ms: 60_000,
            outcome: "scheduled".to_string(),
            provider_checkpoint: None,
            progress: None,
            error: None,
        })
        .unwrap()
        .unwrap();
    assert_eq!(suspension.action, "cancel");
    assert_eq!(suspension.operation.state, "cancel_requested");
    assert_eq!(suspension.job.state, "running");

    let settled = service
        .settle_media_generation(&wanex_system_service::SettleMediaGenerationOperation {
            operation_id: submitted.operation.id,
            worker_id: "media-cancel-worker".to_string(),
            lease_token,
            poll_outcome: "none".to_string(),
            outcome: "cancelled".to_string(),
            error: None,
            reason: Some("provider cancellation completed".to_string()),
        })
        .unwrap()
        .unwrap();
    assert_eq!(settled.state, "cancelled");
}

#[test]
fn media_generation_suspension_releases_lease_and_resumes_only_when_due() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let submitted = submit_media_generation(&service, "suspension");
    let claimed = claim_media_generation(&service, "media-suspend-worker", 60_000);
    let lease_token = claimed.lease_token.clone().unwrap();
    service
        .begin_media_generation(&wanex_system_service::BeginMediaGenerationOperation {
            operation_id: submitted.operation.id.clone(),
            worker_id: "media-suspend-worker".to_string(),
            lease_token: lease_token.clone(),
        })
        .unwrap();
    service
        .accept_media_generation(&wanex_system_service::AcceptMediaGenerationOperation {
            operation_id: submitted.operation.id.clone(),
            worker_id: "media-suspend-worker".to_string(),
            lease_token: lease_token.clone(),
            external_operation_id: "provider-operation-suspension".to_string(),
            provider_checkpoint: Some(json!({ "cursor": 1 })),
        })
        .unwrap();
    let before_suspend = test_now_ms();
    let suspended = service
        .suspend_media_generation(&wanex_system_service::SuspendMediaGenerationOperation {
            operation_id: submitted.operation.id.clone(),
            worker_id: "media-suspend-worker".to_string(),
            lease_token,
            delay_ms: 60_000,
            outcome: "pending".to_string(),
            provider_checkpoint: Some(json!({ "cursor": 2 })),
            progress: Some(json!({ "percent": 50 })),
            error: None,
        })
        .unwrap()
        .unwrap();

    assert_eq!(suspended.action, "suspended");
    assert_eq!(suspended.operation.poll_count, 1);
    assert_eq!(suspended.operation.consecutive_poll_failures, 0);
    let next_poll_at = suspended.operation.next_poll_at.unwrap();
    assert!(next_poll_at >= before_suspend + 60_000);
    assert_eq!(
        suspended.operation.provider_checkpoint,
        Some(json!({ "cursor": 2 }))
    );
    assert_eq!(suspended.job.state, "pending");
    assert_eq!(suspended.job.not_before, Some(next_poll_at));
    assert!(suspended.job.lease_owner.is_none());
    assert!(suspended.job.lease_token.is_none());
    assert!(service
        .claim_job(&ClaimJob {
            worker_id: "media-too-early-worker".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::MediaGenerate]),
            queues: None,
        })
        .unwrap()
        .is_none());

    let due_at = test_now_ms().saturating_sub(1);
    let conn = rusqlite::Connection::open(service.db_path()).unwrap();
    conn.execute(
        "UPDATE scheduler_job SET not_before = ? WHERE id = ?",
        rusqlite::params![due_at, submitted.job.id],
    )
    .unwrap();
    conn.execute(
        "UPDATE media_generation_operation SET next_poll_at = ? WHERE id = ?",
        rusqlite::params![due_at, submitted.operation.id],
    )
    .unwrap();
    drop(conn);
    let resumed_job = claim_media_generation(&service, "media-resume-worker", 60_000);
    assert_eq!(resumed_job.id, submitted.job.id);
    let resumed = service
        .begin_media_generation(&wanex_system_service::BeginMediaGenerationOperation {
            operation_id: submitted.operation.id,
            worker_id: "media-resume-worker".to_string(),
            lease_token: resumed_job.lease_token.unwrap(),
        })
        .unwrap()
        .unwrap();
    assert_eq!(resumed.action, "resume_polling");
    assert_eq!(resumed.operation.state, "polling");
    assert!(resumed.operation.next_poll_at.is_none());
}

#[test]
fn media_generation_cancel_wakes_a_suspended_provider_operation() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let submitted = submit_media_generation(&service, "suspended-cancel");
    let claimed = claim_media_generation(&service, "media-cancel-first", 60_000);
    let lease_token = claimed.lease_token.clone().unwrap();
    service
        .begin_media_generation(&wanex_system_service::BeginMediaGenerationOperation {
            operation_id: submitted.operation.id.clone(),
            worker_id: "media-cancel-first".to_string(),
            lease_token: lease_token.clone(),
        })
        .unwrap();
    service
        .accept_media_generation(&wanex_system_service::AcceptMediaGenerationOperation {
            operation_id: submitted.operation.id.clone(),
            worker_id: "media-cancel-first".to_string(),
            lease_token: lease_token.clone(),
            external_operation_id: "provider-operation-suspended-cancel".to_string(),
            provider_checkpoint: None,
        })
        .unwrap();
    service
        .suspend_media_generation(&wanex_system_service::SuspendMediaGenerationOperation {
            operation_id: submitted.operation.id.clone(),
            worker_id: "media-cancel-first".to_string(),
            lease_token,
            delay_ms: 60_000,
            outcome: "scheduled".to_string(),
            provider_checkpoint: None,
            progress: None,
            error: None,
        })
        .unwrap();

    let cancelled = service
        .request_media_generation_cancel(&wanex_system_service::RequestMediaGenerationCancel {
            operation_id: submitted.operation.id.clone(),
            reason: "cancel suspended provider work".to_string(),
        })
        .unwrap()
        .unwrap();
    assert_eq!(cancelled.state, "cancel_requested");
    assert!(cancelled.next_poll_at.is_none());

    let cancellation_job = claim_media_generation(&service, "media-cancel-resume", 60_000);
    assert_eq!(cancellation_job.id, submitted.job.id);
    let begun = service
        .begin_media_generation(&wanex_system_service::BeginMediaGenerationOperation {
            operation_id: submitted.operation.id,
            worker_id: "media-cancel-resume".to_string(),
            lease_token: cancellation_job.lease_token.unwrap(),
        })
        .unwrap()
        .unwrap();
    assert_eq!(begun.action, "cancel");
}

#[test]
fn deferred_media_tool_handoff_is_atomic_lease_free_and_idempotent() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let fixture = prepare_deferred_media_tool(&service, "handoff");

    assert_eq!(fixture.receipt.turn.state, "waiting");
    assert!(fixture.receipt.turn.current_attempt_id.is_none());
    assert_eq!(fixture.receipt.session_attempt.state, "suspended");
    assert_eq!(fixture.receipt.session_job.state, "waiting");
    assert!(fixture.receipt.session_job.lease_owner.is_none());
    assert!(fixture.receipt.session_job.lease_token.is_none());
    assert!(fixture.receipt.session_job.lease_expires_at.is_none());
    assert_eq!(fixture.receipt.tool_execution.state, "waiting");
    assert_eq!(fixture.receipt.tool_invocation_attempt.state, "suspended");
    assert_eq!(fixture.media_operation.state, "queued");
    assert_eq!(fixture.media_job.state, "ready");
    assert_eq!(
        fixture.media_operation.conversation.as_ref().unwrap(),
        &wanex_system_service::MediaGenerationConversationRelation {
            session_id: fixture.submitted.turn.session_id.clone(),
            turn_id: fixture.submitted.turn.id.clone(),
            source_message_id: fixture.source_message_id.clone(),
            tool_execution_id: fixture.receipt.tool_execution.id.clone(),
            tool_call_id: fixture.receipt.tool_execution.tool_call_id.clone(),
        }
    );
    assert!(claim_session_turn_job(&service, "waiting-session-worker", 60_000).is_none());

    let replay = service.defer_tool_execution(&fixture.request).unwrap();
    assert_eq!(replay, fixture.receipt);
    let operations = service
        .list_media_generations(&wanex_system_service::ListMediaGenerationOperations {
            principal_id: Some(fixture.receipt.tool_execution.principal_id.clone()),
            state: None,
            limit: None,
        })
        .unwrap();
    assert_eq!(operations.len(), 1);
}

#[test]
fn image_description_provenance_is_keyed_by_source_endpoint_and_prompt() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let ingest = |bytes: &[u8], kind: &str, media_type: &str, origin: &str| {
        service
            .ingest_resource(&IngestResource {
                id: None,
                logical_path: None,
                content: bytes.to_vec(),
                media_type: Some(media_type.to_string()),
                kind: Some(kind.to_string()),
                origin: Some(origin.to_string()),
                label: None,
                source: None,
                metadata: None,
                width: None,
                height: None,
                duration_ms: None,
                expected_sha256: None,
            })
            .unwrap()
    };
    let evidence = |record: &wanex_system_service::ResourceRecord| {
        wanex_system_service::ResourceInputEvidence {
            resource_id: record.id.clone(),
            sha256: record.sha256.clone(),
            size_bytes: record.size_bytes,
            kind: record.kind.clone(),
            media_type: record.media_type.clone(),
        }
    };
    let image = ingest(b"photo-bytes", "image", "image/png", "user_upload");
    let description = ingest(b"A red triangle.", "document", "text/plain", "model_output");
    let endpoint_digest = "e".repeat(64);
    let key = sha256_hex(format!("{}\n{}\nv1", image.sha256, endpoint_digest).as_bytes());
    let record = |description_key: String| wanex_system_service::RecordResourceProvenance {
        resource: evidence(&description),
        cause: wanex_system_service::ResourceProvenanceCause::ImageDescription {
            description_key,
            endpoint_digest: endpoint_digest.clone(),
            prompt_version: "v1".to_string(),
        },
        input_resources: vec![evidence(&image)],
    };

    assert!(service
        .record_resource_provenance(&record("0".repeat(64)))
        .is_err());
    service
        .record_resource_provenance(&record(key.clone()))
        .unwrap();
    let found = service
        .list_resource_provenance(&wanex_system_service::ListResourceProvenance {
            resource_id: None,
            cause_kind: Some("image_description".to_string()),
            cause_id: Some(key),
            limit: Some(1),
        })
        .unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].resource.resource_id, description.id);
}

#[test]
fn image_question_provenance_binds_order_question_and_session() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let ingest = |bytes: &[u8], kind: &str, media_type: &str, origin: &str| {
        service
            .ingest_resource(&IngestResource {
                id: None,
                logical_path: None,
                content: bytes.to_vec(),
                media_type: Some(media_type.to_string()),
                kind: Some(kind.to_string()),
                origin: Some(origin.to_string()),
                label: None,
                source: None,
                metadata: None,
                width: None,
                height: None,
                duration_ms: None,
                expected_sha256: None,
            })
            .unwrap()
    };
    let evidence = |record: &wanex_system_service::ResourceRecord| {
        wanex_system_service::ResourceInputEvidence {
            resource_id: record.id.clone(),
            sha256: record.sha256.clone(),
            size_bytes: record.size_bytes,
            kind: record.kind.clone(),
            media_type: record.media_type.clone(),
        }
    };
    let first = evidence(&ingest(b"first-image", "image", "image/png", "user_upload"));
    let second = evidence(&ingest(
        b"second-image",
        "image",
        "image/png",
        "user_upload",
    ));
    let answer = evidence(&ingest(
        b"First is darker.",
        "document",
        "text/plain",
        "model_output",
    ));
    let endpoint = "e".repeat(64);
    let question = "a".repeat(64);
    let scope = "b".repeat(64);
    let key = sha256_hex(
        serde_json::to_string(&json!([
            "image-question-v1",
            scope,
            endpoint,
            question,
            [
                [first.resource_id, first.sha256],
                [second.resource_id, second.sha256]
            ]
        ]))
        .unwrap()
        .as_bytes(),
    );
    let record = wanex_system_service::RecordResourceProvenance {
        resource: answer,
        cause: wanex_system_service::ResourceProvenanceCause::ImageQuestion {
            description_key: key.clone(),
            endpoint_digest: endpoint,
            prompt_version: "image-question-v1".to_string(),
            question_digest: question,
            scope_key: scope,
        },
        input_resources: vec![first, second],
    };
    let mut reversed = record.clone();
    reversed.input_resources.reverse();
    assert!(service.record_resource_provenance(&reversed).is_err());
    let mut changed = record.clone();
    if let wanex_system_service::ResourceProvenanceCause::ImageQuestion {
        ref mut question_digest,
        ..
    } = changed.cause
    {
        *question_digest = "c".repeat(64);
    }
    assert!(service.record_resource_provenance(&changed).is_err());
    let mut foreign = record.clone();
    if let wanex_system_service::ResourceProvenanceCause::ImageQuestion {
        ref mut scope_key, ..
    } = foreign.cause
    {
        *scope_key = "d".repeat(64);
    }
    assert!(service.record_resource_provenance(&foreign).is_err());
    let mut empty = record.clone();
    empty.input_resources.clear();
    assert!(service.record_resource_provenance(&empty).is_err());
    service.record_resource_provenance(&record).unwrap();
    let found = service
        .list_resource_provenance(&wanex_system_service::ListResourceProvenance {
            resource_id: None,
            cause_kind: Some("image_question".to_string()),
            cause_id: Some(key),
            limit: Some(1),
        })
        .unwrap();
    assert_eq!(found.len(), 1);
}

#[test]
fn deferred_media_generation_accepts_only_resources_visible_in_the_session() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let ingest = |id: &str, bytes: &[u8]| {
        let record = service
            .ingest_resource(&IngestResource {
                id: Some(id.to_string()),
                logical_path: None,
                content: bytes.to_vec(),
                media_type: Some("image/png".to_string()),
                kind: Some("image".to_string()),
                origin: Some("user_upload".to_string()),
                label: None,
                source: None,
                metadata: None,
                width: None,
                height: None,
                duration_ms: None,
                expected_sha256: None,
            })
            .unwrap();
        json!({
            "resourceId": record.id,
            "sha256": record.sha256,
            "sizeBytes": record.size_bytes,
            "kind": record.kind,
            "mediaType": record.media_type
        })
    };
    let attached = ingest("res_reference_attached", b"attached-image");
    let foreign = ingest("res_reference_foreign", b"foreign-image");

    let (_, _, accepted) = deferred_media_tool_request(
        &service,
        "reference_visible",
        &DeferredMediaVariant::Reference {
            attached: attached.clone(),
            referenced: attached.clone(),
        },
    );
    let receipt = service.defer_tool_execution(&accepted).unwrap();
    assert!(matches!(
        receipt.operation,
        wanex_system_service::DeferredToolOperationReceipt::MediaGeneration { .. }
    ));

    let (_, _, rejected) = deferred_media_tool_request(
        &service,
        "reference_foreign",
        &DeferredMediaVariant::Reference {
            attached,
            referenced: foreign,
        },
    );
    let error = service.defer_tool_execution(&rejected).unwrap_err();
    assert!(
        error
            .to_string()
            .contains("media input resource is not part of this conversation"),
        "{error}"
    );
}

#[test]
fn deferred_media_success_settles_resource_tool_content_and_wakes_session() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let fixture = prepare_deferred_media_tool(&service, "success");
    let media_job = claim_media_generation(&service, "deferred-success-media", 60_000);
    let lease_token = media_job.lease_token.clone().unwrap();
    service
        .begin_media_generation(&wanex_system_service::BeginMediaGenerationOperation {
            operation_id: fixture.media_operation.id.clone(),
            worker_id: "deferred-success-media".to_string(),
            lease_token: lease_token.clone(),
        })
        .unwrap();
    let resource = service
        .ingest_resource(&IngestResource {
            id: Some("res_deferred_media_success".to_string()),
            logical_path: Some("resources/deferred/success.png".to_string()),
            content: b"deferred-media-success".to_vec(),
            media_type: Some("image/png".to_string()),
            kind: Some("image".to_string()),
            origin: Some("model_output".to_string()),
            label: Some("Generated image".to_string()),
            source: None,
            metadata: None,
            width: Some(64),
            height: Some(64),
            duration_ms: None,
            expected_sha256: None,
        })
        .unwrap();
    service
        .record_resource_provenance(&wanex_system_service::RecordResourceProvenance {
            resource: wanex_system_service::ResourceInputEvidence {
                resource_id: resource.id.clone(),
                sha256: resource.sha256.clone(),
                size_bytes: resource.size_bytes,
                kind: resource.kind.clone(),
                media_type: resource.media_type.clone(),
            },
            cause: wanex_system_service::ResourceProvenanceCause::MediaGeneration {
                operation_id: fixture.media_operation.id.clone(),
            },
            input_resources: vec![],
        })
        .unwrap();
    let completed = service
        .complete_media_generation(&wanex_system_service::CompleteMediaGenerationOperation {
            operation_id: fixture.media_operation.id.clone(),
            worker_id: "deferred-success-media".to_string(),
            lease_token,
            poll_outcome: "none".to_string(),
            output_resource_ids: vec![resource.id.clone()],
            result: None,
        })
        .unwrap()
        .unwrap();
    assert_eq!(completed.state, "succeeded");

    let tool = service
        .get_tool_execution(&fixture.receipt.tool_execution.id)
        .unwrap()
        .unwrap();
    assert_eq!(tool.state, "succeeded");
    assert_eq!(tool.is_error, Some(false));
    assert_eq!(
        tool.content.unwrap(),
        vec![ToolResultContentPart::Resource {
            resource_id: resource.id,
            sha256: resource.sha256,
            size_bytes: resource.size_bytes,
            kind: "image".to_string(),
            media_type: Some("image/png".to_string()),
        }]
    );
    let session_job = service
        .get_job(&wanex_system_service::GetJob {
            job_id: fixture.submitted.job.id.clone(),
        })
        .unwrap()
        .unwrap();
    assert_eq!(session_job.state, "ready");
    assert!(session_job.lease_owner.is_none());
    let resumed_job = claim_session_turn_job(&service, "deferred-success-session", 60_000)
        .expect("deferred Session Job should wake");
    let resumed = start_test_turn(
        &service,
        &fixture.submitted,
        &resumed_job,
        "deferred-success-session",
    );
    assert_ne!(resumed.attempt.id, fixture.receipt.session_attempt.id);
    assert_eq!(resumed.attempt.attempt_number, 2);
}

#[test]
fn deferred_media_failure_and_waiting_cancellation_wake_canonical_tool_errors() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();

    let failed = prepare_deferred_media_tool(&service, "failed");
    let failed_job = claim_media_generation(&service, "deferred-failed-media", 60_000);
    let failed_token = failed_job.lease_token.clone().unwrap();
    service
        .begin_media_generation(&wanex_system_service::BeginMediaGenerationOperation {
            operation_id: failed.media_operation.id.clone(),
            worker_id: "deferred-failed-media".to_string(),
            lease_token: failed_token.clone(),
        })
        .unwrap();
    service
        .settle_media_generation(&wanex_system_service::SettleMediaGenerationOperation {
            operation_id: failed.media_operation.id.clone(),
            worker_id: "deferred-failed-media".to_string(),
            lease_token: failed_token,
            poll_outcome: "none".to_string(),
            outcome: "failed".to_string(),
            error: Some(json!({"type": "provider_rejected", "code": "unsafe_prompt"})),
            reason: Some("provider rejected image generation".to_string()),
        })
        .unwrap();
    let failed_tool = service
        .get_tool_execution(&failed.receipt.tool_execution.id)
        .unwrap()
        .unwrap();
    assert_eq!(failed_tool.state, "failed");
    assert_eq!(failed_tool.is_error, Some(true));
    assert_eq!(
        failed_tool.content.unwrap(),
        vec![ToolResultContentPart::Json {
            value: json!({
                "error": "media_generation_failed",
                "operationId": failed.media_operation.id,
                "message": "provider rejected image generation"
            })
        }]
    );
    assert_eq!(
        service
            .get_job(&wanex_system_service::GetJob {
                job_id: failed.submitted.job.id,
            })
            .unwrap()
            .unwrap()
            .state,
        "ready"
    );

    let cancel_dir = tempdir().unwrap();
    let cancel_service = SystemService::open(cancel_dir.path()).unwrap();
    let cancelled = prepare_deferred_media_tool(&cancel_service, "cancelled");
    let cancellation = cancel_service
        .request_session_turn_cancel(&RequestSessionTurnCancel {
            session_id: cancelled.submitted.turn.session_id.clone(),
            turn_id: cancelled.submitted.turn.id.clone(),
            input_id: cancelled.submitted.turn.primary_input_id.clone(),
            job_id: cancelled.submitted.job.id.clone(),
            reason: "user cancelled deferred generation".to_string(),
        })
        .unwrap();
    assert_eq!(cancellation.status, "cancel_requested");
    assert_eq!(
        cancellation.cascade_job_ids,
        vec![cancelled.media_job.id.clone()]
    );
    let cancel_job = claim_media_generation(&cancel_service, "deferred-cancel-media", 60_000);
    let cancel_token = cancel_job.lease_token.clone().unwrap();
    let begun = cancel_service
        .begin_media_generation(&wanex_system_service::BeginMediaGenerationOperation {
            operation_id: cancelled.media_operation.id.clone(),
            worker_id: "deferred-cancel-media".to_string(),
            lease_token: cancel_token.clone(),
        })
        .unwrap()
        .unwrap();
    assert_eq!(begun.action, "cancel");
    cancel_service
        .settle_media_generation(&wanex_system_service::SettleMediaGenerationOperation {
            operation_id: cancelled.media_operation.id.clone(),
            worker_id: "deferred-cancel-media".to_string(),
            lease_token: cancel_token,
            poll_outcome: "none".to_string(),
            outcome: "cancelled".to_string(),
            error: None,
            reason: Some("user cancelled deferred generation".to_string()),
        })
        .unwrap();
    let cancelled_tool = cancel_service
        .get_tool_execution(&cancelled.receipt.tool_execution.id)
        .unwrap()
        .unwrap();
    assert_eq!(cancelled_tool.state, "failed");
    assert_eq!(cancelled_tool.is_error, Some(true));
    let cancelled_turn = cancel_service
        .list_session_turns(&ListSessionTurns {
            session_id: cancelled.submitted.turn.session_id,
            state: None,
            before: None,
            limit: None,
        })
        .unwrap()
        .into_iter()
        .find(|turn| turn.id == cancelled.submitted.turn.id)
        .unwrap();
    assert_eq!(cancelled_turn.state, "cancel_requested");
    assert_eq!(
        cancel_service
            .get_job(&wanex_system_service::GetJob {
                job_id: cancelled.submitted.job.id,
            })
            .unwrap()
            .unwrap()
            .state,
        "ready"
    );
}

#[test]
fn deferred_media_recovery_requires_reconciliation_and_rejects_retry() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let fixture = prepare_deferred_media_tool(&service, "recovery");
    let media_job = claim_media_generation(&service, "deferred-recovery-media", 60_000);
    let lease_token = media_job.lease_token.clone().unwrap();
    service
        .begin_media_generation(&wanex_system_service::BeginMediaGenerationOperation {
            operation_id: fixture.media_operation.id.clone(),
            worker_id: "deferred-recovery-media".to_string(),
            lease_token: lease_token.clone(),
        })
        .unwrap();
    service
        .settle_media_generation(&wanex_system_service::SettleMediaGenerationOperation {
            operation_id: fixture.media_operation.id,
            worker_id: "deferred-recovery-media".to_string(),
            lease_token,
            poll_outcome: "none".to_string(),
            outcome: "recovery_required".to_string(),
            error: Some(json!({"type": "ambiguous_provider_submission"})),
            reason: Some("provider submission is ambiguous".to_string()),
        })
        .unwrap();
    let execution = service
        .get_tool_execution(&fixture.receipt.tool_execution.id)
        .unwrap()
        .unwrap();
    assert_eq!(execution.state, "recovery_required");
    let retry = service.resolve_tool_execution_recovery(&ResolveToolExecutionRecovery {
        execution_id: execution.id,
        expected_recovery_revision: execution.recovery_revision,
        decision: "retry".to_string(),
        principal_id: "reconciler".to_string(),
        reason: "try the deferred operation again".to_string(),
        idempotency_key: "deferred-recovery-retry".to_string(),
        content: None,
        content_digest: None,
        error: None,
    });
    assert!(
        matches!(retry, Err(SystemServiceError::Conflict(message)) if message == "deferred tool recovery cannot be retried")
    );
}

#[test]
fn media_generation_recovers_ambiguous_submission_without_redispatch() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let submitted = submit_media_generation(&service, "ambiguous");
    let first = claim_media_generation(&service, "media-worker-first", 1);
    service
        .begin_media_generation(&wanex_system_service::BeginMediaGenerationOperation {
            operation_id: submitted.operation.id.clone(),
            worker_id: "media-worker-first".to_string(),
            lease_token: first.lease_token.unwrap(),
        })
        .unwrap();
    std::thread::sleep(Duration::from_millis(10));

    let second = claim_media_generation(&service, "media-worker-second", 60_000);
    let recovered = service
        .begin_media_generation(&wanex_system_service::BeginMediaGenerationOperation {
            operation_id: submitted.operation.id,
            worker_id: "media-worker-second".to_string(),
            lease_token: second.lease_token.unwrap(),
        })
        .unwrap()
        .unwrap();
    assert_eq!(recovered.action, "recovery_required");
    assert_eq!(recovered.operation.state, "recovery_required");
    assert!(recovered.operation.external_operation_id.is_none());
    assert_eq!(recovered.job.state, "failed");
}

#[test]
fn media_generation_completion_requires_an_available_resource() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let submitted = submit_media_generation(&service, "completion");
    let claimed = claim_media_generation(&service, "media-complete-worker", 60_000);
    let lease_token = claimed.lease_token.clone().unwrap();
    service
        .begin_media_generation(&wanex_system_service::BeginMediaGenerationOperation {
            operation_id: submitted.operation.id.clone(),
            worker_id: "media-complete-worker".to_string(),
            lease_token: lease_token.clone(),
        })
        .unwrap();

    let unavailable = service.complete_media_generation(
        &wanex_system_service::CompleteMediaGenerationOperation {
            operation_id: submitted.operation.id.clone(),
            worker_id: "media-complete-worker".to_string(),
            lease_token: lease_token.clone(),
            poll_outcome: "none".to_string(),
            output_resource_ids: vec!["resource-does-not-exist".to_string()],
            result: None,
        },
    );
    assert!(matches!(unavailable, Err(SystemServiceError::Invariant(_))));

    let resource = service
        .ingest_resource(&IngestResource {
            id: Some("res_media_generated".to_string()),
            logical_path: Some("resources/image/generated.png".to_string()),
            content: b"generated-media".to_vec(),
            media_type: Some("image/png".to_string()),
            kind: Some("image".to_string()),
            origin: Some("model_output".to_string()),
            label: None,
            source: None,
            metadata: None,
            width: None,
            height: None,
            duration_ms: None,
            expected_sha256: None,
        })
        .unwrap();
    assert_eq!(resource.state, "available");
    let missing_provenance = service.complete_media_generation(
        &wanex_system_service::CompleteMediaGenerationOperation {
            operation_id: submitted.operation.id.clone(),
            worker_id: "media-complete-worker".to_string(),
            lease_token: lease_token.clone(),
            poll_outcome: "none".to_string(),
            output_resource_ids: vec![resource.id.clone()],
            result: None,
        },
    );
    assert!(matches!(
        missing_provenance,
        Err(SystemServiceError::Invariant(_))
    ));
    service
        .record_resource_provenance(&wanex_system_service::RecordResourceProvenance {
            resource: wanex_system_service::ResourceInputEvidence {
                resource_id: resource.id.clone(),
                sha256: resource.sha256.clone(),
                size_bytes: resource.size_bytes,
                kind: resource.kind.clone(),
                media_type: resource.media_type.clone(),
            },
            cause: wanex_system_service::ResourceProvenanceCause::MediaGeneration {
                operation_id: submitted.operation.id.clone(),
            },
            input_resources: vec![],
        })
        .unwrap();
    let completed = service
        .complete_media_generation(&wanex_system_service::CompleteMediaGenerationOperation {
            operation_id: submitted.operation.id,
            worker_id: "media-complete-worker".to_string(),
            lease_token,
            poll_outcome: "none".to_string(),
            output_resource_ids: vec![resource.id],
            result: Some(json!({ "published": true })),
        })
        .unwrap()
        .unwrap();
    assert_eq!(completed.state, "succeeded");
    assert_eq!(completed.output_resource_ids, vec!["res_media_generated"]);
}
