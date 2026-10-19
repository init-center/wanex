use super::support::{assert_no_atomic_temp_files, sha256_hex};
use serde_json::json;
use std::sync::{Arc, Barrier};
use tempfile::tempdir;
use wanex_system_service::{
    CleanupExpiredResourceTickets, IngestResource, ListResources, QueryEvents, ResourceCapability,
    ResourceSource, SystemService, SystemServiceError,
};

#[test]
fn writes_files_atomically_and_rejects_path_traversal() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();

    let record = service
        .write_atomic_file("sessions/ses_1/output.txt", b"hello", None)
        .unwrap();

    assert_eq!(record.logical_path, "sessions/ses_1/output.txt");
    assert_eq!(record.size_bytes, 5);
    assert_eq!(
        std::fs::read_to_string(record.absolute_path).unwrap(),
        "hello"
    );

    let error = service
        .write_atomic_file("../escape.txt", b"bad", None)
        .unwrap_err();
    assert!(matches!(error, SystemServiceError::InvalidLogicalPath(_)));
}

#[test]
fn atomically_replaces_existing_files_with_non_ascii_paths() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let logical_path = "资料 空格/output.txt";

    service
        .write_atomic_file(logical_path, b"first", None)
        .unwrap();
    let record = service
        .write_atomic_file(logical_path, b"second complete value", None)
        .unwrap();

    assert_eq!(
        std::fs::read(&record.absolute_path).unwrap(),
        b"second complete value"
    );
    assert_eq!(record.sha256, sha256_hex(b"second complete value"));
    assert_eq!(
        service
            .get_resource(&record.resource_id)
            .unwrap()
            .unwrap()
            .sha256,
        record.sha256
    );
    assert_no_atomic_temp_files(record.absolute_path.parent().unwrap());
}

#[test]
fn concurrent_atomic_replacement_never_exposes_partial_content() {
    const WRITERS: usize = 8;
    let dir = tempdir().unwrap();
    SystemService::open(dir.path()).unwrap();
    let root = dir.path().to_path_buf();
    let barrier = Arc::new(Barrier::new(WRITERS));
    let payloads = (0..WRITERS)
        .map(|index| format!("writer-{index}:{}", "x".repeat(64 * 1024)).into_bytes())
        .collect::<Vec<_>>();
    let threads = payloads
        .iter()
        .cloned()
        .map(|payload| {
            let root = root.clone();
            let barrier = Arc::clone(&barrier);
            std::thread::spawn(move || {
                let service = SystemService::open(root).unwrap();
                barrier.wait();
                service
                    .write_atomic_file("concurrent/共享 output.txt", &payload, None)
                    .unwrap()
            })
        })
        .collect::<Vec<_>>();
    let records = threads
        .into_iter()
        .map(|thread| thread.join().unwrap())
        .collect::<Vec<_>>();

    let final_content = std::fs::read(&records[0].absolute_path).unwrap();
    assert!(payloads.iter().any(|payload| payload == &final_content));
    let service = SystemService::open(dir.path()).unwrap();
    let stored = service
        .get_resource(&records[0].resource_id)
        .unwrap()
        .unwrap();
    assert_eq!(stored.sha256, sha256_hex(&final_content));
    assert_eq!(stored.size_bytes, final_content.len() as i64);
    assert_no_atomic_temp_files(records[0].absolute_path.parent().unwrap());
}

#[test]
fn rejects_sha256_mismatch_before_writing() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();

    let error = service
        .write_atomic_file("bad.txt", b"hello", Some("not-the-hash"))
        .unwrap_err();

    assert!(matches!(error, SystemServiceError::Sha256Mismatch { .. }));
    assert!(!dir.path().join("files/bad.txt").exists());
}

#[test]
fn creates_resource_tickets_for_written_resources() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();

    let record = service
        .write_atomic_file("artifact.txt", b"artifact", None)
        .unwrap();
    let resource_id = format!("res_{}", sha256_hex(record.logical_path.as_bytes()));

    let ticket = service
        .create_resource_ticket("user_1", &resource_id, ResourceCapability::Read, 12345)
        .unwrap();

    assert_eq!(ticket.principal_id, "user_1");
    assert_eq!(ticket.resource_id, resource_id);
    assert_eq!(ticket.capability, ResourceCapability::Read);
    assert_eq!(ticket.expires_at, 12345);
}

#[test]
fn cleanup_expired_resource_tickets_revokes_only_expired_active_tickets() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let record = service
        .write_atomic_file("cleanup/artifact.txt", b"artifact", None)
        .unwrap();

    let expired = service
        .create_resource_ticket("user_1", &record.resource_id, ResourceCapability::Read, 100)
        .unwrap();
    let also_expired = service
        .create_resource_ticket(
            "user_2",
            &record.resource_id,
            ResourceCapability::Write,
            200,
        )
        .unwrap();
    let future = service
        .create_resource_ticket(
            "user_3",
            &record.resource_id,
            ResourceCapability::Read,
            1_000,
        )
        .unwrap();

    let receipt = service
        .cleanup_expired_resource_tickets(&CleanupExpiredResourceTickets {
            now_ms: Some(500),
            limit: Some(10),
        })
        .unwrap();

    assert_eq!(receipt.revoked_count, 2);
    assert_eq!(
        receipt.revoked_ticket_ids,
        vec![expired.id, also_expired.id]
    );
    assert_eq!(receipt.now_ms, 500);

    let conn = rusqlite::Connection::open(service.db_path()).unwrap();
    let expired_revoked_at: i64 = conn
        .query_row(
            "SELECT revoked_at FROM resource_ticket WHERE id = ?",
            [&receipt.revoked_ticket_ids[0]],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(expired_revoked_at, 500);
    let future_revoked_at: Option<i64> = conn
        .query_row(
            "SELECT revoked_at FROM resource_ticket WHERE id = ?",
            [&future.id],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(future_revoked_at, None);

    let second = service
        .cleanup_expired_resource_tickets(&CleanupExpiredResourceTickets {
            now_ms: Some(500),
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(second.revoked_count, 0);

    let events = service
        .query_events(QueryEvents {
            source_message_ids: None,
            event_type: None,
            session_id: None,
            plan_proposal_id: None,
            objective_id: None,
            after_occurred_at: None,
            after_event_id: None,
            limit: Some(10),
        })
        .unwrap();
    assert!(events
        .iter()
        .any(|event| event.event_type == "resource.ticket.cleanup"));
}

#[test]
fn ingests_lists_and_emits_resource_metadata() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let content = b"fake-png-bytes".to_vec();
    let expected_sha256 = sha256_hex(&content);

    let record = service
        .ingest_resource(&IngestResource {
            id: Some("res_image_test".to_string()),
            logical_path: Some("resources/image/test.png".to_string()),
            content: content.clone(),
            media_type: Some("image/png".to_string()),
            kind: Some("image".to_string()),
            origin: Some("model_output".to_string()),
            label: Some("preview".to_string()),
            source: Some(ResourceSource {
                provider: Some("openai".to_string()),
                provider_file_id: Some("file_123".to_string()),
                provider_operation_id: None,
                source_url: None,
                source_expires_at: None,
            }),
            metadata: Some(json!({ "prompt": "draw a square" })),
            width: Some(2),
            height: Some(3),
            duration_ms: None,
            expected_sha256: Some(expected_sha256.clone()),
        })
        .unwrap();

    assert_eq!(record.id, "res_image_test");
    assert_eq!(record.kind, "image");
    assert_eq!(record.origin, "model_output");
    assert_eq!(record.state, "available");
    assert_eq!(record.media_type, Some("image/png".to_string()));
    assert_eq!(record.label, Some("preview".to_string()));
    assert_eq!(record.sha256, expected_sha256);
    assert_eq!(record.width, Some(2));
    assert_eq!(record.height, Some(3));
    assert_eq!(record.metadata, Some(json!({ "prompt": "draw a square" })));
    assert_eq!(
        record
            .source
            .as_ref()
            .and_then(|source| source.provider.as_deref()),
        Some("openai")
    );
    assert_eq!(
        record
            .source
            .as_ref()
            .and_then(|source| source.provider_file_id.as_deref()),
        Some("file_123")
    );
    assert_eq!(
        std::fs::read(dir.path().join("files/resources/image/test.png")).unwrap(),
        content
    );

    let fetched = service.get_resource("res_image_test").unwrap().unwrap();
    assert_eq!(fetched.logical_path, "resources/image/test.png");

    let listed = service
        .list_resources(&ListResources {
            kind: Some("image".to_string()),
            origin: Some("model_output".to_string()),
            state: Some("available".to_string()),
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].id, "res_image_test");

    let events = service
        .query_events(QueryEvents {
            source_message_ids: None,
            event_type: None,
            session_id: None,
            plan_proposal_id: None,
            objective_id: None,
            after_occurred_at: None,
            after_event_id: None,
            limit: Some(10),
        })
        .unwrap();
    let event = events
        .iter()
        .find(|event| event.event_type == "resource.ingested")
        .expect("resource.ingested event should be emitted");
    assert_eq!(event.scope.resource_id.as_deref(), Some("res_image_test"));
    assert_eq!(event.payload["resourceId"], "res_image_test");
    assert_eq!(event.payload["logicalPath"], "resources/image/test.png");
    assert_eq!(event.payload["sizeBytes"], content.len() as i64);
    assert!(
        !event.payload.to_string().contains("fake-png-bytes"),
        "events must not carry raw resource bytes"
    );

    let first = service
        .read_resource_content("res_image_test", &expected_sha256, 0, 5)
        .unwrap()
        .unwrap();
    assert_eq!(first.content, b"fake-".to_vec());
    assert_eq!(first.offset, 0);
    assert_eq!(first.total_size_bytes, content.len() as u64);
    assert!(!first.eof);

    let second = service
        .read_resource_content("res_image_test", &expected_sha256, 5, 1024)
        .unwrap()
        .unwrap();
    assert_eq!(second.content, b"png-bytes".to_vec());
    assert_eq!(second.offset, 5);
    assert!(second.eof);
}

#[test]
fn resource_snapshots_are_idempotent_and_immutable() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let request = IngestResource {
        id: Some("res_immutable".to_string()),
        logical_path: Some("resources/document/immutable.txt".to_string()),
        content: b"original".to_vec(),
        media_type: Some("text/plain".to_string()),
        kind: Some("document".to_string()),
        origin: Some("user_upload".to_string()),
        label: Some("immutable".to_string()),
        source: None,
        metadata: None,
        width: None,
        height: None,
        duration_ms: None,
        expected_sha256: None,
    };

    let original = service.ingest_resource(&request).unwrap();
    let repeated = service.ingest_resource(&request).unwrap();
    assert_eq!(repeated, original);

    let mut default_user_snapshot = request.clone();
    default_user_snapshot.logical_path = None;
    default_user_snapshot.id = None;
    let default_user = service.ingest_resource(&default_user_snapshot).unwrap();
    assert_eq!(
        service.ingest_resource(&default_user_snapshot).unwrap(),
        default_user
    );

    let mut same_bytes_different_snapshot = default_user_snapshot.clone();
    same_bytes_different_snapshot.origin = Some("model_output".to_string());
    let distinct = service
        .ingest_resource(&same_bytes_different_snapshot)
        .unwrap();
    assert_ne!(distinct.id, default_user.id);
    assert_ne!(distinct.logical_path, default_user.logical_path);
    assert_eq!(distinct.sha256, default_user.sha256);
    assert_eq!(distinct.size_bytes, default_user.size_bytes);

    let mut metadata_replacement = request.clone();
    metadata_replacement.label = Some("changed label".to_string());
    assert!(matches!(
        service.ingest_resource(&metadata_replacement).unwrap_err(),
        SystemServiceError::Invariant(message)
            if message.contains("resource snapshots are immutable")
    ));

    let mut replacement = request.clone();
    replacement.content = b"replacement".to_vec();
    let error = service.ingest_resource(&replacement).unwrap_err();
    assert!(matches!(
        error,
        SystemServiceError::Invariant(message)
            if message.contains("resource snapshots are immutable")
    ));
    assert_eq!(
        std::fs::read(dir.path().join("files/resources/document/immutable.txt")).unwrap(),
        b"original"
    );
}

#[test]
fn rejects_resource_sha256_mismatch_before_writing_bytes() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();

    let error = service
        .ingest_resource(&IngestResource {
            id: Some("res_bad_hash".to_string()),
            logical_path: Some("resources/image/bad.png".to_string()),
            content: b"real bytes".to_vec(),
            media_type: Some("image/png".to_string()),
            kind: Some("image".to_string()),
            origin: Some("model_output".to_string()),
            label: None,
            source: None,
            metadata: None,
            width: None,
            height: None,
            duration_ms: None,
            expected_sha256: Some("not-the-real-hash".to_string()),
        })
        .unwrap_err();

    assert!(matches!(error, SystemServiceError::Sha256Mismatch { .. }));
    assert!(!dir.path().join("files/resources/image/bad.png").exists());
}
