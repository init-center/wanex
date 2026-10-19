use super::support::register_test_connector;
use serde_json::json;
use std::time::Duration;
use tempfile::tempdir;
use wanex_system_service::{
    FinishConnectorSession, HeartbeatConnectorSession, ListConnectorCredentials,
    ListConnectorSessions, PutConnectorCredential, QueryEvents, RevokeConnectorCredential,
    StartConnectorSession, SystemService, SystemServiceError, UpdateConnectorRegistrationState,
};

#[test]
fn manages_connector_credentials_and_session_lifecycle() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    register_test_connector(
        &service,
        "connector.session_test",
        &["channel.connect", "channel.receive", "channel.deliver"],
    );

    let credential = service
        .put_connector_credential(&PutConnectorCredential {
            id: Some("conncred_session_test".to_string()),
            connector_id: "connector.session_test".to_string(),
            kind: "bot-token".to_string(),
            secret_ref: "keychain://wanex/session-test/bot".to_string(),
            metadata: Some(json!({ "label": "session test bot" })),
            idempotency_key: Some("credential-session-test".to_string()),
        })
        .unwrap();
    assert_eq!(credential.state, "active");
    assert_eq!(credential.secret_ref, "keychain://wanex/session-test/bot");

    let duplicate_credential = service
        .put_connector_credential(&PutConnectorCredential {
            id: Some("ignored_conncred_session_test".to_string()),
            connector_id: "connector.session_test".to_string(),
            kind: "bot-token".to_string(),
            secret_ref: "keychain://wanex/session-test/bot".to_string(),
            metadata: None,
            idempotency_key: Some("credential-session-test".to_string()),
        })
        .unwrap();
    assert_eq!(duplicate_credential.id, credential.id);

    let active_credentials = service
        .list_connector_credentials(&ListConnectorCredentials {
            connector_id: Some("connector.session_test".to_string()),
            state: Some("active".to_string()),
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(active_credentials.len(), 1);

    let session = service
        .start_connector_session(&StartConnectorSession {
            id: Some("connses_session_test".to_string()),
            connector_id: "connector.session_test".to_string(),
            credential_id: credential.id.clone(),
            owner_id: "connector_worker_1".to_string(),
            lease_ms: 60_000,
            state: Some("connecting".to_string()),
            metadata: Some(json!({ "phase": "boot" })),
            idempotency_key: Some("session-start-test".to_string()),
        })
        .unwrap();
    assert_eq!(session.state, "connecting");
    assert_eq!(session.owner_id, "connector_worker_1");

    let duplicate_session = service
        .start_connector_session(&StartConnectorSession {
            id: Some("ignored_connses_session_test".to_string()),
            connector_id: "connector.session_test".to_string(),
            credential_id: credential.id.clone(),
            owner_id: "connector_worker_1".to_string(),
            lease_ms: 60_000,
            state: Some("connected".to_string()),
            metadata: Some(json!({ "phase": "ignored" })),
            idempotency_key: Some("session-start-test".to_string()),
        })
        .unwrap();
    assert_eq!(duplicate_session.id, session.id);
    assert_eq!(duplicate_session.state, "connecting");

    let wrong_owner = service
        .heartbeat_connector_session(&HeartbeatConnectorSession {
            session_id: session.id.clone(),
            owner_id: "connector_worker_2".to_string(),
            lease_token: session.lease_token.clone(),
            lease_ms: 60_000,
            state: Some("connected".to_string()),
            metadata: None,
        })
        .unwrap_err();
    assert!(matches!(wrong_owner, SystemServiceError::Invariant(_)));

    let connected = service
        .heartbeat_connector_session(&HeartbeatConnectorSession {
            session_id: session.id.clone(),
            owner_id: "connector_worker_1".to_string(),
            lease_token: session.lease_token.clone(),
            lease_ms: 60_000,
            state: Some("connected".to_string()),
            metadata: Some(json!({ "phase": "ready" })),
        })
        .unwrap();
    assert_eq!(connected.state, "connected");
    assert_eq!(connected.metadata.unwrap()["phase"], "ready");

    let live_conflict = service
        .start_connector_session(&StartConnectorSession {
            id: None,
            connector_id: "connector.session_test".to_string(),
            credential_id: credential.id.clone(),
            owner_id: "connector_worker_2".to_string(),
            lease_ms: 60_000,
            state: Some("connecting".to_string()),
            metadata: None,
            idempotency_key: Some("session-live-conflict".to_string()),
        })
        .unwrap_err();
    assert!(matches!(live_conflict, SystemServiceError::Invariant(_)));

    let failed = service
        .finish_connector_session(&FinishConnectorSession {
            session_id: session.id.clone(),
            owner_id: "connector_worker_1".to_string(),
            lease_token: session.lease_token.clone(),
            state: "failed".to_string(),
            metadata: Some(json!({ "attempt": 1 })),
            error: Some(json!({ "message": "transport closed" })),
        })
        .unwrap();
    assert_eq!(failed.state, "failed");
    assert_eq!(failed.last_error.unwrap()["message"], "transport closed");
    assert!(failed.finished_at.is_some());

    let replacement = service
        .start_connector_session(&StartConnectorSession {
            id: Some("connses_session_replacement".to_string()),
            connector_id: "connector.session_test".to_string(),
            credential_id: credential.id.clone(),
            owner_id: "connector_worker_2".to_string(),
            lease_ms: 60_000,
            state: Some("connected".to_string()),
            metadata: None,
            idempotency_key: Some("session-replacement-test".to_string()),
        })
        .unwrap();
    assert_eq!(replacement.state, "connected");
    let disconnected = service
        .finish_connector_session(&FinishConnectorSession {
            session_id: replacement.id.clone(),
            owner_id: "connector_worker_2".to_string(),
            lease_token: replacement.lease_token,
            state: "disconnected".to_string(),
            metadata: None,
            error: None,
        })
        .unwrap();
    assert_eq!(disconnected.state, "disconnected");

    let expiring = service
        .start_connector_session(&StartConnectorSession {
            id: Some("connses_expiring".to_string()),
            connector_id: "connector.session_test".to_string(),
            credential_id: credential.id.clone(),
            owner_id: "connector_worker_old".to_string(),
            lease_ms: 1,
            state: Some("connecting".to_string()),
            metadata: None,
            idempotency_key: Some("session-expiring-test".to_string()),
        })
        .unwrap();
    std::thread::sleep(Duration::from_millis(5));
    let expired_heartbeat = service
        .heartbeat_connector_session(&HeartbeatConnectorSession {
            session_id: expiring.id.clone(),
            owner_id: "connector_worker_old".to_string(),
            lease_token: expiring.lease_token,
            lease_ms: 60_000,
            state: Some("connected".to_string()),
            metadata: None,
        })
        .unwrap_err();
    assert!(matches!(
        expired_heartbeat,
        SystemServiceError::Invariant(_)
    ));

    let reclaimed = service
        .start_connector_session(&StartConnectorSession {
            id: Some("connses_reclaimed".to_string()),
            connector_id: "connector.session_test".to_string(),
            credential_id: credential.id.clone(),
            owner_id: "connector_worker_new".to_string(),
            lease_ms: 60_000,
            state: Some("connected".to_string()),
            metadata: None,
            idempotency_key: Some("session-reclaimed-test".to_string()),
        })
        .unwrap();
    assert_eq!(reclaimed.id, "connses_reclaimed");
    assert_eq!(reclaimed.owner_id, "connector_worker_new");

    let listed_sessions = service
        .list_connector_sessions(&ListConnectorSessions {
            connector_id: Some("connector.session_test".to_string()),
            state: None,
            owner_id: None,
            limit: Some(10),
        })
        .unwrap();
    assert!(listed_sessions
        .iter()
        .any(|record| record.id == expiring.id && record.state == "expired"));
    assert!(listed_sessions
        .iter()
        .any(|record| record.id == reclaimed.id && record.state == "connected"));

    let revoked = service
        .revoke_connector_credential(&RevokeConnectorCredential {
            credential_id: credential.id.clone(),
        })
        .unwrap();
    assert_eq!(revoked.state, "revoked");
    assert!(revoked.revoked_at.is_some());
    let revoked_start = service
        .start_connector_session(&StartConnectorSession {
            id: None,
            connector_id: "connector.session_test".to_string(),
            credential_id: credential.id,
            owner_id: "connector_worker_after_revoke".to_string(),
            lease_ms: 60_000,
            state: Some("connecting".to_string()),
            metadata: None,
            idempotency_key: Some("session-after-revoke".to_string()),
        })
        .unwrap_err();
    assert!(matches!(revoked_start, SystemServiceError::Invariant(_)));

    let disabled = service
        .update_connector_registration_state(&UpdateConnectorRegistrationState {
            connector_id: "connector.session_test".to_string(),
            state: "disabled".to_string(),
        })
        .unwrap();
    assert_eq!(disabled.state, "disabled");
    let disabled_credential = service
        .put_connector_credential(&PutConnectorCredential {
            id: None,
            connector_id: "connector.session_test".to_string(),
            kind: "bot-token".to_string(),
            secret_ref: "keychain://wanex/session-test/disabled".to_string(),
            metadata: None,
            idempotency_key: Some("credential-disabled-test".to_string()),
        })
        .unwrap_err();
    assert!(matches!(
        disabled_credential,
        SystemServiceError::Invariant(_)
    ));

    let events = service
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
        .unwrap();
    assert!(events
        .iter()
        .any(|event| event.event_type == "connector.credential.put"));
    assert!(events
        .iter()
        .any(|event| event.event_type == "connector.session.started"));
    assert!(events.iter().all(|event| !event
        .payload
        .to_string()
        .contains("keychain://wanex/session-test/bot")));
}
