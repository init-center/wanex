use serde_json::json;
use sha2::{Digest, Sha256};
use std::time::{SystemTime, UNIX_EPOCH};
use wanex_system_service::{
    BeginProviderInvocation, BeginToolExecution, BudgetAmount, BudgetScopeKind, BudgetScopeRef,
    ClaimJob, CreatePlanProposal, HeartbeatJob, PlanProposalContentRecord,
    PlanProposalGenerationRecord, PlanProposalSourceRecord, PutConnectorRegistration,
    PutPluginManifest, RequireToolExecutionRecovery, ReserveBudget, SchedulerJobKind,
    SchedulerJobRecord, SettleSessionTurn, StartSessionTurnAttempt, SubmitSessionTurn,
    SubmitSessionTurnReceipt, SystemService, ToolResultContentPart,
};

pub(super) fn test_execution_binding(label: &str) -> serde_json::Value {
    let endpoint = json!({
        "id": format!("endpoint_{label}"),
        "connection": {
            "id": format!("connection_{label}"),
            "providerId": "fake"
        },
        "protocol": { "id": "fake" },
        "model": {
            "id": format!("model_{label}"),
            "operations": ["conversation"],
            "inputModalities": ["text"],
            "outputModalities": ["text"],
            "features": [],
            "catalog": {
                "source": "custom",
                "catalogId": format!("test.model_{label}"),
                "revision": "1"
            }
        }
    });
    let endpoint_digest = sha256_json(&endpoint);
    let mut binding = json!({
        "createdAt": 1,
        "modelEndpoint": {
            "endpointId": format!("endpoint_{label}"),
            "endpointDigest": endpoint_digest,
            "connection": endpoint["connection"].clone(),
            "protocol": endpoint["protocol"].clone(),
            "model": endpoint["model"].clone()
        },
        "completion": { "maxOutputTokens": 4096 },
        "capabilityRoutes": [],
        "resources": [],
        "recovery": {
            "providerMaxAttempts": 2,
            "idempotentToolMaxAttempts": 2
        }
    });
    let digest = sha256_json(&binding);
    binding
        .as_object_mut()
        .unwrap()
        .insert("digest".to_string(), json!(digest));
    binding
}

pub(super) fn test_execution_environment_binding(label: &str) -> serde_json::Value {
    let capabilities = json!({
        "revision": 1,
        "isolation": { "enforcement": "none" },
        "filesystem": {
            "enforcement": "library_guard",
            "effects": ["create", "read", "remove", "write"]
        },
        "process": {
            "oneShot": true,
            "managed": false,
            "cleanup": "runtime_process_tree"
        },
        "pty": { "supported": false },
        "network": { "enforcement": "none" },
        "secretProjection": { "supported": false },
        "artifactExport": { "supported": false }
    });
    let policy = json!({
        "revision": 1,
        "filesystem": {
            "roots": [{
                "id": "workspace",
                "effects": ["create", "read", "remove", "write"]
            }],
            "maxReadBytes": 52_428_800,
            "maxDirectoryEntries": 100_000
        },
        "process": {
            "oneShot": true,
            "managed": false,
            "cleanup": "runtime_process_tree",
            "environmentVariables": []
        },
        "network": "unrestricted",
        "isolation": "none",
        "pty": false
    });
    json!({
        "revision": 1,
        "environmentId": format!("environment_{label}"),
        "providerId": "wanex.execution.native",
        "providerRevision": "1",
        "capabilityDigest": sha256_json(&capabilities),
        "capabilities": capabilities,
        "policyDigest": sha256_json(&policy),
        "policy": policy
    })
}

pub(super) fn test_execution_binding_with_secret(
    label: &str,
    secret_ref: &str,
) -> serde_json::Value {
    let mut binding = test_execution_binding(label);
    binding["modelEndpoint"]["connection"]["secretRef"] = json!(secret_ref);
    let endpoint = json!({
        "id": binding["modelEndpoint"]["endpointId"].clone(),
        "connection": binding["modelEndpoint"]["connection"].clone(),
        "protocol": binding["modelEndpoint"]["protocol"].clone(),
        "model": binding["modelEndpoint"]["model"].clone()
    });
    binding["modelEndpoint"]["endpointDigest"] = json!(sha256_json(&endpoint));
    refresh_execution_binding_digest(&mut binding);
    binding
}

pub(super) fn sha256_json(value: &serde_json::Value) -> String {
    Sha256::digest(serde_json::to_string(value).unwrap().as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

pub(super) fn tool_json_content(value: serde_json::Value) -> (Vec<ToolResultContentPart>, String) {
    let digest = sha256_json(&json!([{ "type": "json", "value": value }]));
    (vec![ToolResultContentPart::Json { value }], digest)
}

pub(super) fn refresh_execution_binding_digest(binding: &mut serde_json::Value) {
    binding.as_object_mut().unwrap().remove("digest");
    let digest = sha256_json(binding);
    binding
        .as_object_mut()
        .unwrap()
        .insert("digest".to_string(), json!(digest));
}

pub(super) fn empty_source_plan_request(id: &str, session_id: &str) -> CreatePlanProposal {
    let output = json!([{
        "type": "text",
        "id": format!("part_{id}_output"),
        "text": "{\"title\":\"Test plan\"}"
    }]);
    CreatePlanProposal {
        id: Some(id.to_string()),
        principal_id: "agent_plan_test".to_string(),
        source: PlanProposalSourceRecord {
            session_id: session_id.to_string(),
            head_sequence: 0,
            head_message_id: None,
            head_turn_id: None,
            analysis_input_digest: "a".repeat(64),
            planning_request: json!([{
                "type": "text",
                "id": format!("part_{id}_request"),
                "text": "Plan the test"
            }]),
        },
        generation: PlanProposalGenerationRecord {
            endpoint_id: "endpoint_plan_test".to_string(),
            endpoint_digest: "b".repeat(64),
            protocol_id: "fake".to_string(),
            provider_id: "fake".to_string(),
            model_id: "model_plan_test".to_string(),
            generated_at: 1,
            output_digest: sha256_json(&output),
            output,
        },
        content: PlanProposalContentRecord {
            title: "Test plan".to_string(),
            summary: "Test the durable Plan contract".to_string(),
            steps: json!([{ "id": "step_1", "title": "Run the test" }]),
            references: vec![],
        },
        idempotency_key: format!("create:{id}"),
    }
}

pub(super) struct TestTurn<'a> {
    pub(super) session_id: &'a str,
    pub(super) input_id: &'a str,
    pub(super) turn_id: &'a str,
    pub(super) job_id: &'a str,
    pub(super) principal_id: &'a str,
    pub(super) idempotency_key: &'a str,
    pub(super) text: &'a str,
}

pub(super) fn test_turn_request(request: TestTurn<'_>) -> SubmitSessionTurn {
    SubmitSessionTurn {
        id: Some(request.input_id.to_string()),
        turn_id: Some(request.turn_id.to_string()),
        session_id: request.session_id.to_string(),
        principal_id: request.principal_id.to_string(),
        queue: None,
        idempotency_key: request.idempotency_key.to_string(),
        input_type: Some("user".to_string()),
        content: json!([{
            "type": "text",
            "id": format!("part_{}", request.input_id),
            "text": request.text
        }]),
        origin: None,
        intent: None,
        run_control_policy: None,
        expected_turn_id: None,
        job_id: Some(request.job_id.to_string()),
        job_idempotency_key: Some(format!("job:{}", request.idempotency_key)),
        execution_binding: test_execution_binding(request.turn_id),
        max_steps: Some(4),
        history_revision: None,
        regenerates_turn_id: None,
        scheduled_at: None,
        not_before: None,
        priority: None,
        budget_grant_id: None,
    }
}

pub(super) fn submit_test_turn(
    service: &SystemService,
    request: TestTurn<'_>,
) -> SubmitSessionTurnReceipt {
    service
        .submit_session_turn(&test_turn_request(request))
        .unwrap()
}

pub(super) fn claim_session_turn_job(
    service: &SystemService,
    worker_id: &str,
    lease_ms: i64,
) -> Option<SchedulerJobRecord> {
    service
        .claim_job(&ClaimJob {
            worker_id: worker_id.to_string(),
            lease_ms,
            kinds: Some(vec![SchedulerJobKind::SessionTurn]),
            queues: None,
        })
        .unwrap()
}

pub(super) fn shorten_test_job_lease(
    service: &SystemService,
    job: &SchedulerJobRecord,
    worker_id: &str,
) {
    service
        .heartbeat_job(&HeartbeatJob {
            job_id: job.id.clone(),
            worker_id: worker_id.to_string(),
            lease_token: job.lease_token.clone().unwrap(),
            lease_ms: 10,
        })
        .unwrap()
        .expect("test job still owns its lease");
}

pub(super) fn start_test_turn(
    service: &SystemService,
    submitted: &SubmitSessionTurnReceipt,
    job: &SchedulerJobRecord,
    worker_id: &str,
) -> wanex_system_service::StartSessionTurnAttemptReceipt {
    service
        .start_session_turn_attempt(&StartSessionTurnAttempt {
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id.clone(),
            input_id: submitted.turn.primary_input_id.clone(),
            job_id: job.id.clone(),
            worker_id: worker_id.to_string(),
            lease_token: job.lease_token.clone().unwrap(),
        })
        .unwrap()
}

pub(super) fn begin_test_provider_invocation(
    service: &SystemService,
    submitted: &SubmitSessionTurnReceipt,
    started: &wanex_system_service::StartSessionTurnAttemptReceipt,
    job: &SchedulerJobRecord,
    worker_id: &str,
) -> wanex_system_service::ProviderInvocationRecord {
    service
        .begin_provider_invocation(&BeginProviderInvocation {
            input_resources: vec![],
            id: None,
            session_id: submitted.turn.session_id.clone(),
            turn_id: submitted.turn.id.clone(),
            attempt_id: started.attempt.id.clone(),
            input_id: submitted.admission.input_id.clone(),
            job_id: job.id.clone(),
            worker_id: worker_id.to_string(),
            lease_token: job.lease_token.clone().unwrap(),
            step: 1,
            invocation_number: 1,
            request_digest: sha256_json(&json!({"turnId": submitted.turn.id})),
        })
        .unwrap()
}

pub(super) fn prepare_delegated_task_settlement(
    service: &SystemService,
    task: &wanex_system_service::TeamDelegationTaskRecord,
    job: &SchedulerJobRecord,
    worker_id: &str,
    outcome: &str,
    assistant_message: Option<serde_json::Value>,
    error: Option<serde_json::Value>,
) -> SettleSessionTurn {
    let started = service
        .start_session_turn_attempt(&StartSessionTurnAttempt {
            session_id: task.target_session_id.clone(),
            turn_id: task.child_turn_id.clone(),
            input_id: task.child_input_id.clone(),
            job_id: task.child_job_id.clone(),
            worker_id: worker_id.to_string(),
            lease_token: job.lease_token.clone().unwrap(),
        })
        .unwrap();
    let provider_invocation_id = if outcome == "succeeded" {
        Some(
            service
                .begin_provider_invocation(&BeginProviderInvocation {
                    input_resources: vec![],
                    id: None,
                    session_id: task.target_session_id.clone(),
                    turn_id: task.child_turn_id.clone(),
                    attempt_id: started.attempt.id.clone(),
                    input_id: task.child_input_id.clone(),
                    job_id: task.child_job_id.clone(),
                    worker_id: worker_id.to_string(),
                    lease_token: job.lease_token.clone().unwrap(),
                    step: 1,
                    invocation_number: 1,
                    request_digest: sha256_json(&json!({ "turnId": task.child_turn_id })),
                })
                .unwrap()
                .id,
        )
    } else {
        None
    };
    SettleSessionTurn {
        session_id: task.target_session_id.clone(),
        turn_id: task.child_turn_id.clone(),
        attempt_id: started.attempt.id,
        input_id: task.child_input_id.clone(),
        job_id: task.child_job_id.clone(),
        worker_id: worker_id.to_string(),
        lease_token: job.lease_token.clone().unwrap(),
        outcome: outcome.to_string(),
        provider_invocation_id,
        assistant_message,
        provider_state: None,
        result: Some(json!({ "delegated": true })),
        error,
        reason: (outcome != "succeeded").then(|| "delegated task did not succeed".to_string()),
    }
}

pub(super) struct AmbiguousToolFixture {
    pub(super) submitted: SubmitSessionTurnReceipt,
    pub(super) job: SchedulerJobRecord,
    pub(super) started: wanex_system_service::StartSessionTurnAttemptReceipt,
    pub(super) source_message_id: String,
    pub(super) execution: wanex_system_service::ToolExecutionRecord,
    pub(super) invocation_attempt: wanex_system_service::ToolExecutionAttemptRecord,
    pub(super) recovery: wanex_system_service::RequireToolExecutionRecoveryReceipt,
    pub(super) budget_scope_id: Option<String>,
}

pub(super) fn prepare_ambiguous_tool(
    service: &SystemService,
    suffix: &str,
    idempotent: bool,
    with_budget: bool,
) -> AmbiguousToolFixture {
    let session_id = format!("ses_tool_ambiguous_{suffix}");
    let input_id = format!("inp_tool_ambiguous_{suffix}");
    let turn_id = format!("turn_tool_ambiguous_{suffix}");
    let job_id = format!("job_tool_ambiguous_{suffix}");
    let principal_id = format!("user_tool_ambiguous_{suffix}");
    let worker_id = format!("worker_tool_ambiguous_{suffix}");
    let tool_call_id = format!("call_tool_ambiguous_{suffix}");
    service
        .create_session(Some(&session_id), None, Some("agent"), None)
        .unwrap();

    let budget = with_budget.then(|| {
        service
            .reserve_budget(&ReserveBudget {
                scope: BudgetScopeRef {
                    kind: BudgetScopeKind::Session,
                    owner_id: session_id.clone(),
                    window_kind: None,
                },
                limit: BudgetAmount {
                    tokens: Some(100),
                    cost_micros: None,
                    wall_time_ms: None,
                    tool_calls: Some(4),
                },
                requested: BudgetAmount {
                    tokens: Some(50),
                    cost_micros: None,
                    wall_time_ms: None,
                    tool_calls: Some(2),
                },
                principal_id: principal_id.clone(),
                reason: "agent.turn".to_string(),
                idempotency_key: format!("budget_tool_ambiguous_{suffix}"),
                expires_at: None,
            })
            .unwrap()
    });
    let mut submit = test_turn_request(TestTurn {
        session_id: &session_id,
        input_id: &input_id,
        turn_id: &turn_id,
        job_id: &job_id,
        principal_id: &principal_id,
        idempotency_key: &format!("idem_tool_ambiguous_{suffix}"),
        text: "perform remote work",
    });
    submit.budget_grant_id = budget.as_ref().map(|grant| grant.id.clone());
    let submitted = service.submit_session_turn(&submit).unwrap();
    let job = claim_session_turn_job(service, &worker_id, 60_000).unwrap();
    let started = start_test_turn(service, &submitted, &job, &worker_id);
    let provider = begin_test_provider_invocation(service, &submitted, &started, &job, &worker_id);
    let source = service
        .finish_provider_invocation(&wanex_system_service::FinishProviderInvocation {
            session_id: session_id.clone(),
            turn_id: turn_id.clone(),
            attempt_id: started.attempt.id.clone(),
            input_id: input_id.clone(),
            job_id: job.id.clone(),
            worker_id: worker_id.clone(),
            lease_token: job.lease_token.clone().unwrap(),
            invocation_id: provider.id,
            outcome: "succeeded".to_string(),
            assistant_message: Some(json!([{
                "type": "tool_call",
                "id": format!("part_{tool_call_id}"),
                "toolCallId": tool_call_id,
                "toolName": "remote_operation",
                "input": {"value": suffix}
            }])),
            provider_state: None,
            provider_request_id: None,
            error: None,
        })
        .unwrap()
        .unwrap()
        .assistant_message
        .unwrap();
    let begun = service
        .begin_tool_execution(&BeginToolExecution {
            session_id: session_id.clone(),
            turn_id: turn_id.clone(),
            attempt_id: started.attempt.id.clone(),
            input_id: input_id.clone(),
            source_message_id: source.id.clone(),
            job_id: job.id.clone(),
            worker_id: worker_id.clone(),
            lease_token: job.lease_token.clone().unwrap(),
            principal_id,
            tool_call_id,
            tool_name: "remote_operation".to_string(),
            input: json!({"value": suffix}),
            descriptor: json!({
                "name": "remote_operation",
                "risk": "external",
                "idempotent": idempotent
            }),
            permission: json!({"status": "allow", "reason": "test"}),
            call_presentation: None,
            state: "running".to_string(),
            idempotency_key: format!("tool:ambiguous:{suffix}"),
        })
        .unwrap();
    let invocation_attempt = begun.invocation_attempt.unwrap();
    let recovery = service
        .require_tool_execution_recovery(&RequireToolExecutionRecovery {
            session_id,
            turn_id,
            session_attempt_id: started.attempt.id.clone(),
            input_id,
            job_id: job.id.clone(),
            worker_id,
            lease_token: job.lease_token.clone().unwrap(),
            execution_id: begun.execution.id.clone(),
            invocation_attempt_id: invocation_attempt.id.clone(),
            evidence: json!({
                "type": "ambiguous_tool_outcome",
                "message": "remote effect may have succeeded",
                "reconciliationRef": format!("remote-{suffix}")
            }),
        })
        .unwrap()
        .unwrap();
    AmbiguousToolFixture {
        submitted,
        job,
        started,
        source_message_id: source.id,
        execution: begun.execution,
        invocation_attempt,
        recovery,
        budget_scope_id: budget.map(|grant| grant.scope_id),
    }
}

pub(super) fn settle_test_turn_success(
    service: &SystemService,
    submission: &SubmitSessionTurnReceipt,
    worker_id: &str,
) {
    let job = claim_session_turn_job(service, worker_id, 60_000).unwrap();
    assert_eq!(job.id, submission.job.id);
    let started = start_test_turn(service, submission, &job, worker_id);
    let invocation = begin_test_provider_invocation(service, submission, &started, &job, worker_id);
    service
        .settle_session_turn(&SettleSessionTurn {
            session_id: submission.turn.session_id.clone(),
            turn_id: submission.turn.id.clone(),
            attempt_id: started.attempt.id,
            input_id: submission.admission.input_id.clone(),
            job_id: job.id,
            worker_id: worker_id.to_string(),
            lease_token: job.lease_token.unwrap(),
            outcome: "succeeded".to_string(),
            provider_invocation_id: Some(invocation.id),
            assistant_message: Some(json!([{
                "type": "text",
                "id": format!("assistant_{}", submission.turn.id),
                "text": "Objective attempt completed"
            }])),
            provider_state: None,
            result: Some(json!({ "steps": 1 })),
            error: None,
            reason: None,
        })
        .unwrap();
}

pub(super) fn test_now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64
}

pub(super) fn assert_no_atomic_temp_files(directory: &std::path::Path) {
    let temp_files = std::fs::read_dir(directory)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|name| name.contains(".tmp-"))
        .collect::<Vec<_>>();
    assert!(
        temp_files.is_empty(),
        "orphan atomic temp files: {temp_files:?}"
    );
}

pub(super) fn sha256_hex(content: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(content);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub(super) fn register_test_connector(
    service: &SystemService,
    connector_id: &str,
    capabilities: &[&str],
) {
    let plugin_id = format!("plugin.{connector_id}");
    service
        .put_plugin_manifest(&PutPluginManifest {
            id: None,
            plugin_id: plugin_id.clone(),
            version: "1.0.0".to_string(),
            name: Some(format!("Test Connector {connector_id}")),
            entry: Some(json!({ "kind": "test" })),
            capabilities: capabilities
                .iter()
                .map(|capability| capability.to_string())
                .collect(),
            metadata: Some(json!({ "test": true })),
            idempotency_key: Some(format!("manifest:{connector_id}")),
        })
        .unwrap();
    service
        .put_connector_registration(&PutConnectorRegistration {
            id: None,
            connector_id: connector_id.to_string(),
            plugin_id,
            version: Some("1.0.0".to_string()),
            metadata: Some(json!({ "test": true })),
            idempotency_key: Some(format!("connector:{connector_id}")),
        })
        .unwrap();
}

pub(super) fn create_unsupported_store(root: &std::path::Path, with_marker: bool) {
    std::fs::create_dir_all(root.join("files")).unwrap();
    let conn = rusqlite::Connection::open(root.join("state.db")).unwrap();
    conn.execute("CREATE TABLE orphaned_state (id TEXT PRIMARY KEY)", [])
        .unwrap();
    if with_marker {
        conn.execute_batch(
            "CREATE TABLE schema_metadata (
               version INTEGER PRIMARY KEY,
               name TEXT NOT NULL,
               applied_at INTEGER NOT NULL
             );
             INSERT INTO schema_metadata (version, name, applied_at)
               VALUES (8, 'budget_usage_ledger', 1);",
        )
        .unwrap();
    }
}

pub(super) fn schema_markers(conn: &rusqlite::Connection) -> Vec<(i64, String)> {
    let mut stmt = conn
        .prepare("SELECT version, name FROM schema_metadata ORDER BY version")
        .unwrap();
    let rows = stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap();
    rows.map(|row| row.unwrap()).collect()
}
