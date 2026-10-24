use super::support::{
    begin_test_provider_invocation, claim_session_turn_job, refresh_execution_binding_digest,
    sha256_json, start_test_turn, test_execution_binding, test_turn_request, TestTurn,
};
use serde_json::json;
use wanex_system_service::{
    BeginToolExecution, ClaimJob, SchedulerJobKind, SchedulerJobRecord, SubmitSessionTurnReceipt,
    SystemService,
};

pub(super) fn submit_media_generation(
    service: &SystemService,
    label: &str,
) -> wanex_system_service::MediaGenerationOperationSubmission {
    service
        .submit_media_generation(&wanex_system_service::SubmitMediaGenerationOperation {
            id: Some(format!("media-operation-{label}")),
            job_id: Some(format!("media-job-{label}")),
            principal_id: "media-user".to_string(),
            idempotency_key: format!("media-key-{label}"),
            binding: media_generation_binding(label),
            priority: None,
        })
        .unwrap()
}

#[derive(Clone)]
pub(super) struct DeferredMediaToolFixture {
    pub(super) submitted: SubmitSessionTurnReceipt,
    pub(super) source_message_id: String,
    pub(super) request: wanex_system_service::DeferToolExecution,
    pub(super) receipt: wanex_system_service::DeferToolExecutionReceipt,
    pub(super) media_operation: wanex_system_service::MediaGenerationOperationRecord,
    pub(super) media_job: wanex_system_service::SchedulerJobRecord,
}

pub(super) fn prepare_deferred_media_tool(
    service: &SystemService,
    label: &str,
) -> DeferredMediaToolFixture {
    let (submitted, source_message_id, request) =
        deferred_media_tool_request(service, label, &DeferredMediaVariant::Generate);
    let receipt = service.defer_tool_execution(&request).unwrap();
    let (media_operation, media_job) = match &receipt.operation {
        wanex_system_service::DeferredToolOperationReceipt::MediaGeneration { record, job } => {
            (record.as_ref().clone(), job.as_ref().clone())
        }
        _ => panic!("expected deferred media operation"),
    };
    DeferredMediaToolFixture {
        submitted,
        source_message_id,
        request,
        receipt,
        media_operation,
        media_job,
    }
}

pub(super) enum DeferredMediaVariant {
    Generate,
    /// The user turn attaches `attached`; the generation request references `referenced`.
    Reference {
        attached: serde_json::Value,
        referenced: serde_json::Value,
    },
}

pub(super) fn deferred_media_tool_request(
    service: &SystemService,
    label: &str,
    variant: &DeferredMediaVariant,
) -> (
    SubmitSessionTurnReceipt,
    String,
    wanex_system_service::DeferToolExecution,
) {
    let session_id = format!("ses_deferred_media_{label}");
    let input_id = format!("inp_deferred_media_{label}");
    let turn_id = format!("turn_deferred_media_{label}");
    let job_id = format!("job_deferred_media_{label}");
    let worker_id = format!("worker_deferred_media_{label}");
    let tool_call_id = format!("call_deferred_media_{label}");
    service
        .create_session(Some(&session_id), None, Some("agent"), None)
        .unwrap();
    let mut submit = test_turn_request(TestTurn {
        session_id: &session_id,
        input_id: &input_id,
        turn_id: &turn_id,
        job_id: &job_id,
        principal_id: "deferred-media-user",
        idempotency_key: &format!("deferred-media-{label}"),
        text: "generate an image",
    });
    let (tool_name, requirement, media_binding) = match variant {
        DeferredMediaVariant::Generate => (
            "image_generate",
            image_generation_requirement(),
            media_generation_binding(label),
        ),
        DeferredMediaVariant::Reference {
            attached,
            referenced,
        } => {
            let mut content = submit.content.as_array().unwrap().clone();
            let mut part = attached.clone();
            part["type"] = json!("resource");
            part["id"] = json!(format!("part_attached_{label}"));
            content.push(part);
            submit.content = json!(content);
            (
                "image_generate",
                image_generation_requirement(),
                media_reference_binding(label, referenced),
            )
        }
    };
    submit.execution_binding =
        deferred_media_execution_binding_for(label, &requirement, &media_binding);
    if let DeferredMediaVariant::Reference { attached, .. } = variant {
        submit.execution_binding["resources"] = json!([attached]);
        submit.execution_binding["modelEndpoint"]["model"]["inputModalities"] =
            json!(["text", "image"]);
        let endpoint = json!({
            "id": submit.execution_binding["modelEndpoint"]["endpointId"],
            "connection": submit.execution_binding["modelEndpoint"]["connection"],
            "protocol": submit.execution_binding["modelEndpoint"]["protocol"],
            "model": submit.execution_binding["modelEndpoint"]["model"]
        });
        submit.execution_binding["modelEndpoint"]["endpointDigest"] = json!(sha256_json(&endpoint));
        refresh_execution_binding_digest(&mut submit.execution_binding);
    }
    let submitted = service.submit_session_turn(&submit).unwrap();
    let session_job = claim_session_turn_job(service, &worker_id, 60_000).unwrap();
    let started = start_test_turn(service, &submitted, &session_job, &worker_id);
    let provider =
        begin_test_provider_invocation(service, &submitted, &started, &session_job, &worker_id);
    let source_message = service
        .finish_provider_invocation(&wanex_system_service::FinishProviderInvocation {
            session_id: session_id.clone(),
            turn_id: turn_id.clone(),
            attempt_id: started.attempt.id.clone(),
            input_id: input_id.clone(),
            job_id: job_id.clone(),
            worker_id: worker_id.clone(),
            lease_token: session_job.lease_token.clone().unwrap(),
            invocation_id: provider.id,
            outcome: "succeeded".to_string(),
            assistant_message: Some(json!([{
                "type": "tool_call",
                "id": format!("part_{tool_call_id}"),
                "toolCallId": tool_call_id,
                "toolName": tool_name,
                "input": {"prompt": format!("deferred image {label}")}
            }])),
            provider_state: None,
            provider_request_id: None,
            error: None,
        })
        .unwrap()
        .unwrap()
        .assistant_message
        .unwrap();
    let begun_tool = service
        .begin_tool_execution(&BeginToolExecution {
            session_id: session_id.clone(),
            turn_id: turn_id.clone(),
            attempt_id: started.attempt.id.clone(),
            input_id: input_id.clone(),
            source_message_id: source_message.id.clone(),
            job_id: job_id.clone(),
            worker_id: worker_id.clone(),
            lease_token: session_job.lease_token.clone().unwrap(),
            principal_id: "deferred-media-user".to_string(),
            tool_call_id: tool_call_id.clone(),
            tool_name: tool_name.to_string(),
            input: json!({"prompt": format!("deferred image {label}")}),
            descriptor: json!({
                "name": tool_name,
                "description": "Generate an image from a text prompt.",
                "inputSchema": {"type": "object"},
                "risk": "external",
                "idempotent": true,
                "concurrency": "exclusive",
                "resultMode": "deferred",
                "requiredCapabilities": [requirement],
                "runtimeBinding": {
                    "implementationId": "wanex.test.image-generate",
                    "implementationRevision": "1"
                }
            }),
            permission: json!({"status": "allow", "reason": "test"}),
            call_presentation: None,
            state: "running".to_string(),
            idempotency_key: format!(
                "tool:{source_message_id}:{tool_call_id}",
                source_message_id = source_message.id
            ),
        })
        .unwrap();
    let tool_attempt = begun_tool.invocation_attempt.unwrap();
    let request = wanex_system_service::DeferToolExecution {
        session_id,
        turn_id,
        session_attempt_id: started.attempt.id,
        input_id,
        source_message_id: source_message.id.clone(),
        session_job_id: job_id,
        worker_id,
        lease_token: session_job.lease_token.unwrap(),
        tool_execution_id: begun_tool.execution.id,
        tool_invocation_attempt_id: tool_attempt.id,
        tool_call_id,
        operation: wanex_system_service::DeferredToolOperation::MediaGeneration {
            binding: media_binding,
            priority: None,
        },
    };
    (submitted, source_message.id, request)
}

fn deferred_media_execution_binding_for(
    label: &str,
    requirement: &serde_json::Value,
    media: &serde_json::Value,
) -> serde_json::Value {
    let mut binding = test_execution_binding(label);
    binding["capabilityRoutes"] = json!([{
        "requirement": requirement,
        "source": "single_candidate",
        "modelEndpoint": {
            "endpointId": media["endpointId"],
            "endpointDigest": media["endpointDigest"],
            "connection": media["connection"],
            "protocol": media["protocol"],
            "model": media["model"]
        }
    }]);
    refresh_execution_binding_digest(&mut binding);
    binding
}

fn image_generation_requirement() -> serde_json::Value {
    json!({
        "operation": "image.generate",
        "inputModalities": ["text"],
        "outputModalities": ["image"],
        "features": []
    })
}

fn media_reference_binding(label: &str, input: &serde_json::Value) -> serde_json::Value {
    let mut binding = media_generation_binding(label);
    binding["model"]["operations"] = json!(["image.generate"]);
    binding["model"]["inputModalities"] = json!(["text", "image"]);
    binding["request"]["operation"] = json!("image.generate");
    binding["request"]["inputResources"] = json!([input]);
    binding["requestDigest"] = json!(sha256_json(&binding["request"]));
    let endpoint = json!({
        "id": binding["endpointId"],
        "connection": binding["connection"],
        "protocol": binding["protocol"],
        "model": binding["model"]
    });
    binding["endpointDigest"] = json!(sha256_json(&endpoint));
    binding
}

pub(super) fn media_generation_binding(label: &str) -> serde_json::Value {
    let endpoint = json!({
        "id": format!("media-endpoint-{label}"),
        "connection": {
            "id": format!("media-connection-{label}"),
            "providerId": "fake-media-provider"
        },
        "protocol": { "id": "fake-media-protocol" },
        "model": {
            "id": format!("fake-media-model-{label}"),
            "operations": ["image.generate"],
            "inputModalities": ["text"],
            "outputModalities": ["image"],
            "features": [],
            "catalog": {
                "source": "custom",
                "catalogId": format!("test.fake-media-model-{label}"),
                "revision": "1"
            }
        }
    });
    let request = json!({
        "operation": "image.generate",
        "prompt": format!("media prompt {label}"),
        "outputModality": "image",
        "inputResources": [],
        "options": null
    });
    let request_digest = sha256_json(&request);
    json!({
        "endpointId": endpoint["id"],
        "endpointDigest": sha256_json(&endpoint),
        "connection": endpoint["connection"],
        "protocol": endpoint["protocol"],
        "model": endpoint["model"],
        "request": request,
        "requestDigest": request_digest
    })
}

pub(super) fn media_generation_binding_with_secret(
    label: &str,
    secret_ref: &str,
) -> serde_json::Value {
    let mut binding = media_generation_binding(label);
    binding["connection"]["secretRef"] = json!(secret_ref);
    let endpoint = json!({
        "id": binding["endpointId"],
        "connection": binding["connection"],
        "protocol": binding["protocol"],
        "model": binding["model"]
    });
    binding["endpointDigest"] = json!(sha256_json(&endpoint));
    binding
}

pub(super) fn claim_media_generation(
    service: &SystemService,
    worker_id: &str,
    lease_ms: i64,
) -> SchedulerJobRecord {
    service
        .claim_job(&ClaimJob {
            worker_id: worker_id.to_string(),
            lease_ms,
            kinds: Some(vec![SchedulerJobKind::MediaGenerate]),
            queues: None,
        })
        .unwrap()
        .expect("media generation job should be claimable")
}
