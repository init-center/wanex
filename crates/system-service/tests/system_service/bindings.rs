use super::{
    media_support::media_generation_binding,
    support::{
        refresh_execution_binding_digest, sha256_json, test_execution_binding, test_turn_request,
        TestTurn,
    },
};
use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::{SystemService, SystemServiceError};

#[test]
fn validates_complete_capability_routes_and_rejects_duplicate_requirements() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_capability_valid"), None, Some("agent"), None)
        .unwrap();
    service
        .create_session(Some("ses_capability_duplicate"), None, Some("agent"), None)
        .unwrap();
    let media = media_generation_binding("turn-route");
    let route = json!({
        "requirement": {
            "operation": "image.generate",
            "inputModalities": ["text"],
            "outputModalities": ["image"],
            "features": []
        },
        "source": "configured",
        "modelEndpoint": {
            "endpointId": media["endpointId"],
            "endpointDigest": media["endpointDigest"],
            "connection": media["connection"],
            "protocol": media["protocol"],
            "model": media["model"]
        }
    });
    let mut binding = test_execution_binding("capability_valid");
    binding["capabilityRoutes"] = json!([route.clone()]);
    refresh_execution_binding_digest(&mut binding);
    let mut valid = test_turn_request(TestTurn {
        session_id: "ses_capability_valid",
        input_id: "inp_capability_valid",
        turn_id: "turn_capability_valid",
        job_id: "job_capability_valid",
        principal_id: "capability_user",
        idempotency_key: "capability_valid",
        text: "use one exact route",
    });
    valid.execution_binding = binding.clone();
    let receipt = service.submit_session_turn(&valid).unwrap();
    assert_eq!(
        receipt.turn.execution_binding["capabilityRoutes"][0]["modelEndpoint"]["endpointId"],
        "media-endpoint-turn-route"
    );

    binding["capabilityRoutes"] = json!([route.clone(), route]);
    refresh_execution_binding_digest(&mut binding);
    let mut duplicate = test_turn_request(TestTurn {
        session_id: "ses_capability_duplicate",
        input_id: "inp_capability_duplicate",
        turn_id: "turn_capability_duplicate",
        job_id: "job_capability_duplicate",
        principal_id: "capability_user",
        idempotency_key: "capability_duplicate",
        text: "reject duplicate routes",
    });
    duplicate.execution_binding = binding;
    assert!(matches!(
        service.submit_session_turn(&duplicate),
        Err(SystemServiceError::InvalidJobRequest(_))
    ));
}

#[test]
fn validates_private_free_context_evidence_and_rejects_snapshot_shape_drift() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("ses_context_evidence"), None, Some("agent"), None)
        .unwrap();

    let mut valid = test_turn_request(TestTurn {
        session_id: "ses_context_evidence",
        input_id: "inp_context_evidence_valid",
        turn_id: "turn_context_evidence_valid",
        job_id: "job_context_evidence_valid",
        principal_id: "context_evidence_user",
        idempotency_key: "context_evidence_valid",
        text: "submit private-free context evidence",
    });
    valid.execution_binding["contextEvidence"] = json!({
        "revision": 1,
        "instructions": {
            "state": "available",
            "sourceCount": 2,
            "digest": "1".repeat(64)
        },
        "skills": {
            "state": "available",
            "sourceCount": 1,
            "digest": "2".repeat(64)
        }
    });
    refresh_execution_binding_digest(&mut valid.execution_binding);
    service.submit_session_turn(&valid).unwrap();

    let mut nested_extra = test_turn_request(TestTurn {
        session_id: "ses_context_evidence",
        input_id: "inp_context_evidence_nested_extra",
        turn_id: "turn_context_evidence_nested_extra",
        job_id: "job_context_evidence_nested_extra",
        principal_id: "context_evidence_user",
        idempotency_key: "context_evidence_nested_extra",
        text: "reject context evidence nested extra",
    });
    nested_extra.execution_binding["contextEvidence"] =
        valid.execution_binding["contextEvidence"].clone();
    nested_extra.execution_binding["contextEvidence"]["instructions"]["extra"] = json!(true);
    refresh_execution_binding_digest(&mut nested_extra.execution_binding);
    assert!(matches!(
        service.submit_session_turn(&nested_extra),
        Err(SystemServiceError::InvalidJobRequest(_))
    ));

    let mut old_snapshot = test_turn_request(TestTurn {
        session_id: "ses_context_evidence",
        input_id: "inp_context_evidence_old_snapshot",
        turn_id: "turn_context_evidence_old_snapshot",
        job_id: "job_context_evidence_old_snapshot",
        principal_id: "context_evidence_user",
        idempotency_key: "context_evidence_old_snapshot",
        text: "reject old context snapshot",
    });
    old_snapshot.execution_binding["contextSnapshot"] = json!({
        "instructions": "must not be accepted"
    });
    refresh_execution_binding_digest(&mut old_snapshot.execution_binding);
    assert!(matches!(
        service.submit_session_turn(&old_snapshot),
        Err(SystemServiceError::InvalidJobRequest(_))
    ));
}

#[test]
fn turn_binding_accepts_only_the_image_understanding_conversation_route() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let submit = |label: &str, requirement: serde_json::Value| {
        let session_id = format!("ses_vision_route_{label}");
        service
            .create_session(Some(&session_id), None, Some("agent"), None)
            .unwrap();
        let input_id = format!("inp_vision_route_{label}");
        let turn_id = format!("turn_vision_route_{label}");
        let job_id = format!("job_vision_route_{label}");
        let mut request = test_turn_request(TestTurn {
            session_id: &session_id,
            input_id: &input_id,
            turn_id: &turn_id,
            job_id: &job_id,
            principal_id: "vision-route-user",
            idempotency_key: &format!("vision-route-{label}"),
            text: "describe",
        });
        let endpoint = json!({
            "id": format!("vision-endpoint-{label}"),
            "connection": { "id": format!("vision-connection-{label}"), "providerId": "fake" },
            "protocol": { "id": "fake" },
            "model": {
                "id": format!("vision-model-{label}"),
                "operations": ["conversation"],
                "inputModalities": ["text", "image"],
                "outputModalities": ["text"],
                "features": [],
                "catalog": { "source": "custom", "catalogId": format!("test.vision-{label}"), "revision": "1" }
            }
        });
        request.execution_binding["capabilityRoutes"] = json!([{
            "requirement": requirement,
            "source": "configured",
            "modelEndpoint": {
                "endpointId": endpoint["id"],
                "endpointDigest": sha256_json(&endpoint),
                "connection": endpoint["connection"],
                "protocol": endpoint["protocol"],
                "model": endpoint["model"]
            }
        }]);
        refresh_execution_binding_digest(&mut request.execution_binding);
        service.submit_session_turn(&request)
    };

    submit(
        "accepted",
        json!({
            "operation": "conversation",
            "inputModalities": ["text", "image"],
            "outputModalities": ["text"],
            "features": []
        }),
    )
    .unwrap();
    let rejected = submit(
        "rejected",
        json!({
            "operation": "conversation",
            "inputModalities": ["text"],
            "outputModalities": ["text"],
            "features": []
        }),
    )
    .unwrap_err();
    assert!(
        rejected
            .to_string()
            .contains("capability route operation is invalid"),
        "{rejected}"
    );
}
