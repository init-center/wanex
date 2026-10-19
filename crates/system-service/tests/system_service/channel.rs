use super::support::{register_test_connector, test_execution_binding};
use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::{
    CompleteChannelDelivery, FailChannelDelivery, IngestChannelInboundEvent, ListChannelBindings,
    ListChannelInboundEvents, ListChannelProjections, ProjectChannelInboundEvent,
    PutChannelBinding, PutTeamConversation, PutTeamParticipant, RetryPolicy, RetryStrategy,
    SchedulerJobKind, SubmitChannelDelivery, SystemService, SystemServiceError,
    UpdateChannelInboundEventState, UpdateConnectorRegistrationState, UpdatePluginManifestState,
};

#[test]
fn records_channel_bindings_inbound_events_and_delivery_jobs() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    register_test_connector(
        &service,
        "connector.telegram",
        &["channel.connect", "channel.receive", "channel.deliver"],
    );

    let binding = service
        .put_channel_binding(&PutChannelBinding {
            id: Some("bind_telegram_user_1".to_string()),
            connector_id: "connector.telegram".to_string(),
            channel_kind: "telegram".to_string(),
            channel_id: "bot-main".to_string(),
            external_identity_id: "tg_user_1".to_string(),
            principal_id: "principal_user_1".to_string(),
            display_name: Some("Ada".to_string()),
            metadata: Some(json!({ "locale": "en" })),
            idempotency_key: Some("telegram-user-1-binding".to_string()),
        })
        .unwrap();
    assert_eq!(binding.state, "active");
    assert_eq!(binding.principal_id, "principal_user_1");

    let duplicate_binding = service
        .put_channel_binding(&PutChannelBinding {
            id: Some("ignored_binding_id".to_string()),
            connector_id: "connector.telegram".to_string(),
            channel_kind: "telegram".to_string(),
            channel_id: "bot-main".to_string(),
            external_identity_id: "tg_user_1".to_string(),
            principal_id: "principal_user_1".to_string(),
            display_name: Some("Ada".to_string()),
            metadata: Some(json!({ "locale": "en" })),
            idempotency_key: Some("telegram-user-1-binding".to_string()),
        })
        .unwrap();
    assert_eq!(duplicate_binding.id, binding.id);

    let bindings = service
        .list_channel_bindings(&ListChannelBindings {
            connector_id: Some("connector.telegram".to_string()),
            channel_kind: Some("telegram".to_string()),
            channel_id: Some("bot-main".to_string()),
            principal_id: Some("principal_user_1".to_string()),
            external_identity_id: None,
            state: Some("active".to_string()),
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(bindings.len(), 1);
    assert_eq!(bindings[0].id, binding.id);

    let inbound = service
        .ingest_channel_inbound_event(&IngestChannelInboundEvent {
            id: Some("chin_telegram_evt_1".to_string()),
            connector_id: "connector.telegram".to_string(),
            channel_kind: "telegram".to_string(),
            channel_id: "bot-main".to_string(),
            external_event_id: "telegram-update-1".to_string(),
            external_thread_id: Some("telegram-chat-1".to_string()),
            sender_external_identity_id: "tg_user_1".to_string(),
            principal_id: None,
            payload: json!({ "message": { "text": "hello" } }),
            metadata: Some(json!({ "transport": "polling" })),
            received_at: Some(10),
            idempotency_key: Some("telegram-update-1".to_string()),
        })
        .unwrap();
    assert_eq!(inbound.state, "received");
    assert_eq!(inbound.principal_id.as_deref(), Some("principal_user_1"));

    let duplicate_inbound = service
        .ingest_channel_inbound_event(&IngestChannelInboundEvent {
            id: Some("ignored_inbound_id".to_string()),
            connector_id: "connector.telegram".to_string(),
            channel_kind: "telegram".to_string(),
            channel_id: "bot-main".to_string(),
            external_event_id: "telegram-update-1".to_string(),
            external_thread_id: Some("telegram-chat-1".to_string()),
            sender_external_identity_id: "tg_user_1".to_string(),
            principal_id: None,
            payload: json!({ "message": { "text": "hello" } }),
            metadata: None,
            received_at: Some(10),
            idempotency_key: Some("telegram-update-1".to_string()),
        })
        .unwrap();
    assert_eq!(duplicate_inbound.id, inbound.id);

    let inbound_events = service
        .list_channel_inbound_events(&ListChannelInboundEvents {
            connector_id: Some("connector.telegram".to_string()),
            channel_kind: Some("telegram".to_string()),
            channel_id: Some("bot-main".to_string()),
            state: Some("received".to_string()),
            after_received_at: Some(0),
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(inbound_events.len(), 1);
    assert_eq!(inbound_events[0].id, inbound.id);

    let projected = service
        .update_channel_inbound_event_state(&UpdateChannelInboundEventState {
            event_id: inbound.id.clone(),
            state: "projected".to_string(),
            metadata: Some(json!({ "projectedTo": "session.input" })),
        })
        .unwrap();
    assert_eq!(projected.state, "projected");
    assert_eq!(projected.metadata.unwrap()["projectedTo"], "session.input");

    let submission = service
        .submit_channel_delivery(&SubmitChannelDelivery {
            id: Some("chdel_telegram_1".to_string()),
            connector_id: "connector.telegram".to_string(),
            channel_kind: "telegram".to_string(),
            channel_id: "bot-main".to_string(),
            target_external_identity_id: Some("tg_user_1".to_string()),
            external_thread_id: Some("telegram-chat-1".to_string()),
            principal_id: "principal_user_1".to_string(),
            payload: json!({ "text": "hi back" }),
            metadata: Some(json!({ "replyTo": "telegram-update-1" })),
            job_id: Some("job_channel_delivery_telegram_1".to_string()),
            idempotency_key: Some("telegram-delivery-1".to_string()),
            scheduled_at: None,
            not_before: None,
            priority: Some(5),
            max_attempts: Some(3),
            retry_policy: None,
            budget_grant_id: None,
        })
        .unwrap();
    assert_eq!(submission.delivery.id, "chdel_telegram_1");
    assert_eq!(submission.delivery.state, "pending");
    assert_eq!(
        submission.delivery.scheduler_job_id.as_deref(),
        Some("job_channel_delivery_telegram_1")
    );
    assert_eq!(submission.job.kind, "channel.delivery");
    assert_eq!(submission.job.payload["deliveryId"], "chdel_telegram_1");
    assert_eq!(submission.job.payload["payload"]["text"], "hi back");

    let duplicate_submission = service
        .submit_channel_delivery(&SubmitChannelDelivery {
            id: Some("ignored_delivery_id".to_string()),
            connector_id: "connector.telegram".to_string(),
            channel_kind: "telegram".to_string(),
            channel_id: "bot-main".to_string(),
            target_external_identity_id: Some("tg_user_1".to_string()),
            external_thread_id: Some("telegram-chat-1".to_string()),
            principal_id: "principal_user_1".to_string(),
            payload: json!({ "text": "hi back" }),
            metadata: None,
            job_id: Some("ignored_job_id".to_string()),
            idempotency_key: Some("telegram-delivery-1".to_string()),
            scheduled_at: None,
            not_before: None,
            priority: Some(5),
            max_attempts: Some(3),
            retry_policy: None,
            budget_grant_id: None,
        })
        .unwrap();
    assert_eq!(duplicate_submission.delivery.id, submission.delivery.id);
    assert_eq!(duplicate_submission.job.id, submission.job.id);

    let revoked = service
        .revoke_channel_binding(&wanex_system_service::RevokeChannelBinding {
            binding_id: binding.id,
        })
        .unwrap();
    assert_eq!(revoked.state, "revoked");
    assert!(revoked.revoked_at.is_some());

    let invalid = service
        .put_channel_binding(&PutChannelBinding {
            id: None,
            connector_id: "".to_string(),
            channel_kind: "telegram".to_string(),
            channel_id: "bot-main".to_string(),
            external_identity_id: "tg_user_2".to_string(),
            principal_id: "principal_user_2".to_string(),
            display_name: None,
            metadata: None,
            idempotency_key: None,
        })
        .unwrap_err();
    assert!(matches!(invalid, SystemServiceError::Invariant(_)));
}

#[test]
fn enforces_connector_capabilities_for_channel_transport_operations() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();

    let missing_registration = service
        .put_channel_binding(&PutChannelBinding {
            id: None,
            connector_id: "connector.missing".to_string(),
            channel_kind: "telegram".to_string(),
            channel_id: "bot-main".to_string(),
            external_identity_id: "tg_missing".to_string(),
            principal_id: "principal_missing".to_string(),
            display_name: None,
            metadata: None,
            idempotency_key: None,
        })
        .unwrap_err();
    assert!(matches!(
        missing_registration,
        SystemServiceError::Invariant(_)
    ));

    register_test_connector(&service, "connector.receive_only", &["channel.receive"]);
    let missing_connect = service
        .put_channel_binding(&PutChannelBinding {
            id: None,
            connector_id: "connector.receive_only".to_string(),
            channel_kind: "telegram".to_string(),
            channel_id: "bot-main".to_string(),
            external_identity_id: "tg_receive_only".to_string(),
            principal_id: "principal_receive_only".to_string(),
            display_name: None,
            metadata: None,
            idempotency_key: None,
        })
        .unwrap_err();
    assert!(matches!(missing_connect, SystemServiceError::Invariant(_)));

    let inbound = service
        .ingest_channel_inbound_event(&IngestChannelInboundEvent {
            id: Some("chin_receive_only".to_string()),
            connector_id: "connector.receive_only".to_string(),
            channel_kind: "telegram".to_string(),
            channel_id: "bot-main".to_string(),
            external_event_id: "receive-only-event".to_string(),
            external_thread_id: None,
            sender_external_identity_id: "tg_receive_only".to_string(),
            principal_id: Some("principal_receive_only".to_string()),
            payload: json!({ "message": { "text": "allowed" } }),
            metadata: None,
            received_at: None,
            idempotency_key: Some("receive-only-event".to_string()),
        })
        .unwrap();
    assert_eq!(inbound.state, "received");

    let missing_deliver = service
        .submit_channel_delivery(&SubmitChannelDelivery {
            id: None,
            connector_id: "connector.receive_only".to_string(),
            channel_kind: "telegram".to_string(),
            channel_id: "bot-main".to_string(),
            target_external_identity_id: Some("tg_receive_only".to_string()),
            external_thread_id: None,
            principal_id: "principal_receive_only".to_string(),
            payload: json!({ "text": "blocked" }),
            metadata: None,
            job_id: None,
            idempotency_key: None,
            scheduled_at: None,
            not_before: None,
            priority: None,
            max_attempts: None,
            retry_policy: None,
            budget_grant_id: None,
        })
        .unwrap_err();
    assert!(matches!(missing_deliver, SystemServiceError::Invariant(_)));

    let disabled_connector = service
        .update_connector_registration_state(&UpdateConnectorRegistrationState {
            connector_id: "connector.receive_only".to_string(),
            state: "disabled".to_string(),
        })
        .unwrap();
    assert_eq!(disabled_connector.state, "disabled");
    let disabled_ingest = service
        .ingest_channel_inbound_event(&IngestChannelInboundEvent {
            id: None,
            connector_id: "connector.receive_only".to_string(),
            channel_kind: "telegram".to_string(),
            channel_id: "bot-main".to_string(),
            external_event_id: "receive-only-disabled".to_string(),
            external_thread_id: None,
            sender_external_identity_id: "tg_receive_only".to_string(),
            principal_id: Some("principal_receive_only".to_string()),
            payload: json!({}),
            metadata: None,
            received_at: None,
            idempotency_key: None,
        })
        .unwrap_err();
    assert!(matches!(disabled_ingest, SystemServiceError::Invariant(_)));

    register_test_connector(&service, "connector.disabled_plugin", &["channel.deliver"]);
    service
        .update_plugin_manifest_state(&UpdatePluginManifestState {
            plugin_id: "plugin.connector.disabled_plugin".to_string(),
            version: "1.0.0".to_string(),
            state: "disabled".to_string(),
        })
        .unwrap();
    let disabled_plugin_delivery = service
        .submit_channel_delivery(&SubmitChannelDelivery {
            id: None,
            connector_id: "connector.disabled_plugin".to_string(),
            channel_kind: "telegram".to_string(),
            channel_id: "bot-main".to_string(),
            target_external_identity_id: Some("tg_disabled_plugin".to_string()),
            external_thread_id: None,
            principal_id: "principal_disabled_plugin".to_string(),
            payload: json!({ "text": "blocked" }),
            metadata: None,
            job_id: None,
            idempotency_key: None,
            scheduled_at: None,
            not_before: None,
            priority: None,
            max_attempts: None,
            retry_policy: None,
            budget_grant_id: None,
        })
        .unwrap_err();
    assert!(matches!(
        disabled_plugin_delivery,
        SystemServiceError::Invariant(_)
    ));
}

#[test]
fn acknowledges_channel_delivery_atomically_with_scheduler_jobs() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    register_test_connector(
        &service,
        "connector.telegram",
        &["channel.connect", "channel.receive", "channel.deliver"],
    );

    let success = service
        .submit_channel_delivery(&SubmitChannelDelivery {
            id: Some("chdel_ack_success".to_string()),
            connector_id: "connector.telegram".to_string(),
            channel_kind: "telegram".to_string(),
            channel_id: "bot-main".to_string(),
            target_external_identity_id: Some("tg_user_ack".to_string()),
            external_thread_id: Some("telegram-chat-ack".to_string()),
            principal_id: "principal_ack".to_string(),
            payload: json!({ "text": "success" }),
            metadata: None,
            job_id: Some("job_channel_ack_success".to_string()),
            idempotency_key: Some("channel-ack-success".to_string()),
            scheduled_at: None,
            not_before: None,
            priority: None,
            max_attempts: None,
            retry_policy: None,
            budget_grant_id: None,
        })
        .unwrap();
    assert_eq!(success.delivery.state, "pending");
    let claimed = service
        .claim_job(&wanex_system_service::ClaimJob {
            worker_id: "connector_worker_success".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::ChannelDelivery]),
            queues: None,
        })
        .unwrap()
        .expect("channel delivery job should be claimable");
    let ack = service
        .complete_channel_delivery(&CompleteChannelDelivery {
            delivery_id: success.delivery.id.clone(),
            worker_id: "connector_worker_success".to_string(),
            lease_token: claimed.lease_token.clone().unwrap(),
            result: Some(json!({ "externalMessageId": "telegram-message-1" })),
            metadata: Some(json!({ "transport": "sendMessage" })),
        })
        .unwrap()
        .expect("delivery acknowledgement should succeed");
    assert_eq!(ack.delivery.state, "sent");
    assert_eq!(ack.delivery.finished_at, ack.job.finished_at);
    assert_eq!(ack.job.state, "succeeded");
    assert_eq!(
        ack.job.result.unwrap()["externalMessageId"],
        "telegram-message-1"
    );
    let repeated = service
        .complete_channel_delivery(&CompleteChannelDelivery {
            delivery_id: success.delivery.id.clone(),
            worker_id: "connector_worker_success".to_string(),
            lease_token: claimed.lease_token.unwrap(),
            result: Some(json!({ "externalMessageId": "ignored" })),
            metadata: None,
        })
        .unwrap()
        .expect("terminal success acknowledgement is idempotent");
    assert_eq!(repeated.delivery.state, "sent");
    assert_eq!(repeated.job.state, "succeeded");
    assert_eq!(
        repeated.job.result.unwrap()["externalMessageId"],
        "telegram-message-1"
    );

    let retryable = service
        .submit_channel_delivery(&SubmitChannelDelivery {
            id: Some("chdel_ack_retry".to_string()),
            connector_id: "connector.telegram".to_string(),
            channel_kind: "telegram".to_string(),
            channel_id: "bot-main".to_string(),
            target_external_identity_id: Some("tg_user_retry".to_string()),
            external_thread_id: None,
            principal_id: "principal_ack".to_string(),
            payload: json!({ "text": "retry" }),
            metadata: None,
            job_id: Some("job_channel_ack_retry".to_string()),
            idempotency_key: Some("channel-ack-retry".to_string()),
            scheduled_at: None,
            not_before: None,
            priority: None,
            max_attempts: Some(2),
            retry_policy: Some(RetryPolicy {
                strategy: RetryStrategy::Fixed,
                initial_delay_ms: Some(0),
                max_delay_ms: Some(0),
            }),
            budget_grant_id: None,
        })
        .unwrap();
    let claimed_retry = service
        .claim_job(&wanex_system_service::ClaimJob {
            worker_id: "connector_worker_retry".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::ChannelDelivery]),
            queues: None,
        })
        .unwrap()
        .expect("retryable delivery should be claimable");
    assert_eq!(claimed_retry.id, retryable.job.id);
    let retry_ack = service
        .fail_channel_delivery(&FailChannelDelivery {
            delivery_id: retryable.delivery.id.clone(),
            worker_id: "connector_worker_retry".to_string(),
            lease_token: claimed_retry.lease_token.unwrap(),
            error: json!({ "type": "network", "message": "timeout" }),
            metadata: Some(json!({ "attempt": 1 })),
        })
        .unwrap()
        .expect("retry acknowledgement should succeed");
    assert_eq!(retry_ack.delivery.state, "pending");
    assert!(retry_ack.delivery.finished_at.is_none());
    assert_eq!(retry_ack.job.state, "retry_scheduled");

    let terminal_claim = service
        .claim_job(&wanex_system_service::ClaimJob {
            worker_id: "connector_worker_terminal".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::ChannelDelivery]),
            queues: None,
        })
        .unwrap()
        .expect("retry_scheduled delivery should be claimable again");
    assert_eq!(terminal_claim.id, retryable.job.id);
    let terminal_ack = service
        .fail_channel_delivery(&FailChannelDelivery {
            delivery_id: retryable.delivery.id,
            worker_id: "connector_worker_terminal".to_string(),
            lease_token: terminal_claim.lease_token.unwrap(),
            error: json!({ "type": "platform", "message": "blocked" }),
            metadata: Some(json!({ "attempt": 2 })),
        })
        .unwrap()
        .expect("terminal failure acknowledgement should succeed");
    assert_eq!(terminal_ack.delivery.state, "failed");
    assert!(terminal_ack.delivery.finished_at.is_some());
    assert_eq!(terminal_ack.job.state, "failed");

    let stale = service
        .submit_channel_delivery(&SubmitChannelDelivery {
            id: Some("chdel_ack_stale".to_string()),
            connector_id: "connector.telegram".to_string(),
            channel_kind: "telegram".to_string(),
            channel_id: "bot-main".to_string(),
            target_external_identity_id: Some("tg_user_stale".to_string()),
            external_thread_id: None,
            principal_id: "principal_ack".to_string(),
            payload: json!({ "text": "stale" }),
            metadata: None,
            job_id: Some("job_channel_ack_stale".to_string()),
            idempotency_key: Some("channel-ack-stale".to_string()),
            scheduled_at: None,
            not_before: None,
            priority: None,
            max_attempts: None,
            retry_policy: None,
            budget_grant_id: None,
        })
        .unwrap();
    let claimed_stale = service
        .claim_job(&wanex_system_service::ClaimJob {
            worker_id: "connector_worker_stale".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::ChannelDelivery]),
            queues: None,
        })
        .unwrap()
        .expect("stale test delivery should be claimable");
    assert_eq!(claimed_stale.id, stale.job.id);
    let stale_ack = service
        .complete_channel_delivery(&CompleteChannelDelivery {
            delivery_id: stale.delivery.id.clone(),
            worker_id: "connector_worker_stale".to_string(),
            lease_token: "wrong_lease".to_string(),
            result: Some(json!({ "externalMessageId": "should-not-commit" })),
            metadata: None,
        })
        .unwrap();
    assert!(stale_ack.is_none());
    let jobs = service
        .list_jobs(&wanex_system_service::ListJobs {
            state: Some("running".to_string()),
            kind: Some("channel.delivery".to_string()),
            limit: Some(10),
        })
        .unwrap();
    let still_running = jobs
        .iter()
        .find(|job| job.id == "job_channel_ack_stale")
        .expect("stale job should remain running");
    assert!(still_running.result.is_none());
}

#[test]
fn projects_channel_inbound_events_into_runtime_primitives() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    register_test_connector(
        &service,
        "connector.telegram",
        &["channel.connect", "channel.receive", "channel.deliver"],
    );

    service
        .create_session(
            Some("ses_projection"),
            Some("Projection Session"),
            Some("chat"),
            None,
        )
        .unwrap();
    let session_inbound = service
        .ingest_channel_inbound_event(&IngestChannelInboundEvent {
            id: Some("chin_projection_session".to_string()),
            connector_id: "connector.telegram".to_string(),
            channel_kind: "telegram".to_string(),
            channel_id: "bot-main".to_string(),
            external_event_id: "projection-session-event".to_string(),
            external_thread_id: Some("telegram-chat-projection".to_string()),
            sender_external_identity_id: "tg_projection_user".to_string(),
            principal_id: Some("principal_projection".to_string()),
            payload: json!({ "message": { "text": "run this" } }),
            metadata: None,
            received_at: Some(10),
            idempotency_key: Some("projection-session-event".to_string()),
        })
        .unwrap();
    let session_projection = service
        .project_channel_inbound_event(&ProjectChannelInboundEvent {
            id: Some("chproj_session_turn".to_string()),
            inbound_event_id: session_inbound.id.clone(),
            target: json!({
                "kind": "session.turn",
                "sessionId": "ses_projection",
                "principalId": "principal_projection",
                "content": [{ "type": "text", "id": "part_projection_session", "text": "run this" }],
                "inputId": "inp_projection_session",
                "turnId": "turn_projection_session",
                "jobId": "job_projection_session",
                "executionBinding": test_execution_binding("channel_projection"),
                "maxSteps": 3
            }),
            metadata: Some(json!({ "source": "channel" })),
            idempotency_key: Some("projection-session-key".to_string()),
        })
        .unwrap();
    assert_eq!(session_projection.projection.target_kind, "session.turn");
    assert_eq!(
        session_projection.projection.target_id.as_deref(),
        Some("turn_projection_session")
    );
    assert_eq!(
        session_projection.projection.target_job_id.as_deref(),
        Some("job_projection_session")
    );
    assert_eq!(session_projection.job.unwrap().kind, "session.turn");
    let duplicate_session_projection = service
        .project_channel_inbound_event(&ProjectChannelInboundEvent {
            id: Some("ignored_projection_id".to_string()),
            inbound_event_id: session_inbound.id.clone(),
            target: json!({
                "kind": "session.turn",
                "sessionId": "ses_projection",
                "principalId": "principal_projection",
                "content": [{ "type": "text", "id": "ignored", "text": "ignored" }],
                "executionBinding": test_execution_binding("ignored_projection")
            }),
            metadata: None,
            idempotency_key: Some("projection-session-key".to_string()),
        })
        .unwrap();
    assert_eq!(
        duplicate_session_projection.projection.id,
        session_projection.projection.id
    );

    let conversation = service
        .put_team_conversation(&PutTeamConversation {
            id: Some("team_projection".to_string()),
            principal_id: "principal_projection".to_string(),
            title: Some("Projection Team".to_string()),
            mode: Some("hybrid".to_string()),
            metadata: None,
            idempotency_key: Some("team-projection".to_string()),
        })
        .unwrap();
    let speaker = service
        .put_team_participant(&PutTeamParticipant {
            id: Some("tpart_projection_user".to_string()),
            conversation_id: conversation.id.clone(),
            principal_id: "principal_projection".to_string(),
            kind: "user".to_string(),
            display_name: Some("Ada".to_string()),
            role: Some("user".to_string()),
            agent_session_id: None,
            metadata: None,
            idempotency_key: Some("team-projection-user".to_string()),
        })
        .unwrap();
    let team_inbound = service
        .ingest_channel_inbound_event(&IngestChannelInboundEvent {
            id: Some("chin_projection_team".to_string()),
            connector_id: "connector.telegram".to_string(),
            channel_kind: "telegram".to_string(),
            channel_id: "bot-main".to_string(),
            external_event_id: "projection-team-event".to_string(),
            external_thread_id: Some("telegram-chat-projection".to_string()),
            sender_external_identity_id: "tg_projection_user".to_string(),
            principal_id: Some("principal_projection".to_string()),
            payload: json!({ "message": { "text": "team hello" } }),
            metadata: None,
            received_at: Some(20),
            idempotency_key: Some("projection-team-event".to_string()),
        })
        .unwrap();
    let team_projection = service
        .project_channel_inbound_event(&ProjectChannelInboundEvent {
            id: Some("chproj_team_message".to_string()),
            inbound_event_id: team_inbound.id.clone(),
            target: json!({
                "kind": "team.message",
                "conversationId": conversation.id,
                "authorParticipantId": speaker.id,
                "messageId": "tmsg_projection_team",
                "targets": [{ "kind": "all" }],
                "content": [{ "type": "text", "id": "part_projection_team", "text": "team hello" }],
                "metadata": { "source": "channel" }
            }),
            metadata: None,
            idempotency_key: Some("projection-team-key".to_string()),
        })
        .unwrap();
    assert_eq!(team_projection.projection.target_kind, "team.message");
    assert_eq!(
        team_projection.projection.target_id.as_deref(),
        Some("tmsg_projection_team")
    );
    assert!(team_projection.job.is_none());

    let workspace_inbound = service
        .ingest_channel_inbound_event(&IngestChannelInboundEvent {
            id: Some("chin_projection_workspace".to_string()),
            connector_id: "connector.telegram".to_string(),
            channel_kind: "telegram".to_string(),
            channel_id: "bot-main".to_string(),
            external_event_id: "projection-workspace-event".to_string(),
            external_thread_id: Some("telegram-chat-projection".to_string()),
            sender_external_identity_id: "tg_projection_user".to_string(),
            principal_id: Some("principal_projection".to_string()),
            payload: json!({ "message": { "text": "fix file" } }),
            metadata: None,
            received_at: Some(30),
            idempotency_key: Some("projection-workspace-event".to_string()),
        })
        .unwrap();
    let workspace_projection = service
        .project_channel_inbound_event(&ProjectChannelInboundEvent {
            id: Some("chproj_workspace_task".to_string()),
            inbound_event_id: workspace_inbound.id.clone(),
            target: json!({
                "kind": "workspace.task",
                "handlerId": "coding.default",
                "principalId": "principal_projection",
                "access": "writable",
                "strategy": "git_worktree",
                "input": { "prompt": "fix file" },
                "taskId": "wtsk_projection",
                "workspaceId": "workspace_projection",
                "jobId": "job_projection_workspace"
            }),
            metadata: None,
            idempotency_key: Some("projection-workspace-key".to_string()),
        })
        .unwrap();
    assert_eq!(
        workspace_projection.projection.target_kind,
        "workspace.task"
    );
    assert_eq!(
        workspace_projection.projection.target_id.as_deref(),
        Some("wtsk_projection")
    );
    assert_eq!(
        workspace_projection.projection.target_job_id.as_deref(),
        Some("job_projection_workspace")
    );
    let workspace_job = workspace_projection.job.unwrap();
    assert_eq!(workspace_job.kind, "workspace.task");
    assert_eq!(workspace_job.payload["handlerId"], "coding.default");
    assert_eq!(workspace_job.payload["access"], "writable");
    assert_eq!(workspace_job.payload["input"]["prompt"], "fix file");

    let ignored_inbound = service
        .ingest_channel_inbound_event(&IngestChannelInboundEvent {
            id: Some("chin_projection_ignored".to_string()),
            connector_id: "connector.telegram".to_string(),
            channel_kind: "telegram".to_string(),
            channel_id: "bot-main".to_string(),
            external_event_id: "projection-ignored-event".to_string(),
            external_thread_id: Some("telegram-chat-projection".to_string()),
            sender_external_identity_id: "tg_projection_user".to_string(),
            principal_id: Some("principal_projection".to_string()),
            payload: json!({ "message": { "text": "spam" } }),
            metadata: None,
            received_at: Some(40),
            idempotency_key: Some("projection-ignored-event".to_string()),
        })
        .unwrap();
    let ignored_projection = service
        .project_channel_inbound_event(&ProjectChannelInboundEvent {
            id: Some("chproj_ignored".to_string()),
            inbound_event_id: ignored_inbound.id,
            target: json!({
                "kind": "ignored",
                "reason": "spam"
            }),
            metadata: Some(json!({ "moderation": "drop" })),
            idempotency_key: Some("projection-ignored-key".to_string()),
        })
        .unwrap();
    assert_eq!(ignored_projection.projection.target_kind, "ignored");
    assert_eq!(ignored_projection.projection.state, "ignored");
    assert!(ignored_projection.job.is_none());

    let projections = service
        .list_channel_projections(&ListChannelProjections {
            inbound_event_id: None,
            target_kind: None,
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(projections.len(), 4);
}
