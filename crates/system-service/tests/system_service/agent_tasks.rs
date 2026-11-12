use super::support::*;
use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::*;

#[test]
fn agent_tasks_inherit_automatic_output_without_escaping_explicit_parent_limits() {
    for (index, (parent, child, allowed)) in [
        (json!({}), json!({}), true),
        (json!({}), json!({"maxOutputTokens": 32768}), true),
        (
            json!({"maxOutputTokens": 32768}),
            json!({"maxOutputTokens": 16384}),
            true,
        ),
        (json!({"maxOutputTokens": 32768}), json!({}), false),
        (
            json!({"maxOutputTokens": 4096}),
            json!({"maxOutputTokens": 8192}),
            false,
        ),
    ]
    .into_iter()
    .enumerate()
    {
        let directory = tempdir().unwrap();
        let service = SystemService::open(directory.path()).unwrap();
        let label = format!("output_{index}");
        let session = format!("session_{label}");
        service
            .create_session(Some(&session), None, Some("agent"), None)
            .unwrap();
        let mut submit = test_turn_request(TestTurn {
            session_id: &session,
            input_id: &format!("input_{label}"),
            turn_id: &format!("turn_{label}"),
            job_id: &format!("job_{label}"),
            principal_id: "tester",
            idempotency_key: &label,
            text: "delegate",
        });
        submit.execution_binding["completion"] = parent;
        submit.execution_binding["toolSnapshot"] = json!({"tools": []});
        refresh_execution_binding_digest(&mut submit.execution_binding);
        let submitted = service.submit_session_turn(&submit).unwrap();
        let mut request = begin_agent_tasks(&service, &label, &submitted);
        if let DeferredToolOperation::AgentTasks { tasks, .. } = &mut request.operation {
            for task in tasks {
                task.execution_binding["completion"] = child.clone();
                refresh_execution_binding_digest(&mut task.execution_binding);
            }
        }
        let result = service.defer_tool_execution(&request);
        assert_eq!(
            result.is_ok(),
            allowed,
            "output policy case {index}: {result:?}"
        );
    }
}

fn fixture(
    service: &SystemService,
    label: &str,
    grant: Option<String>,
) -> (SubmitSessionTurnReceipt, DeferToolExecution) {
    fixture_with_tools(service, label, grant, json!([]))
}
fn fixture_with_tools(
    service: &SystemService,
    label: &str,
    grant: Option<String>,
    tools: serde_json::Value,
) -> (SubmitSessionTurnReceipt, DeferToolExecution) {
    fixture_with_workspace_roots(service, label, grant, tools, None)
}
fn fixture_with_workspace_roots(
    service: &SystemService,
    label: &str,
    grant: Option<String>,
    tools: serde_json::Value,
    roots: Option<serde_json::Value>,
) -> (SubmitSessionTurnReceipt, DeferToolExecution) {
    let session = format!("ses_parent_{label}");
    service
        .create_session(Some(&session), None, Some("agent"), None)
        .unwrap();
    let mut submit = test_turn_request(TestTurn {
        session_id: &session,
        input_id: &format!("inp_{label}"),
        turn_id: &format!("turn_{label}"),
        job_id: &format!("job_{label}"),
        principal_id: "tester",
        idempotency_key: label,
        text: "review two things",
    });
    submit.budget_grant_id = grant;
    if let Some(roots) = roots {
        submit.execution_binding["workspaceRoots"] = roots;
    }
    submit.execution_binding["toolSnapshot"] = json!({"tools":tools});
    refresh_execution_binding_digest(&mut submit.execution_binding);
    let submitted = service.submit_session_turn(&submit).unwrap();
    let request = begin_agent_tasks(service, label, &submitted);
    (submitted, request)
}
fn begin_agent_tasks(
    service: &SystemService,
    label: &str,
    submitted: &SubmitSessionTurnReceipt,
) -> DeferToolExecution {
    let job = claim_session_turn_job(service, "parent_worker", 60_000).unwrap();
    begin_agent_tasks_with_job(service, label, submitted, job)
}
pub(super) fn begin_agent_tasks_with_job(
    service: &SystemService,
    label: &str,
    submitted: &SubmitSessionTurnReceipt,
    job: SchedulerJobRecord,
) -> DeferToolExecution {
    let session = submitted.turn.session_id.clone();
    let started = start_test_turn(service, submitted, &job, "parent_worker");
    let invocation =
        begin_test_provider_invocation(service, submitted, &started, &job, "parent_worker");
    let message = service.finish_provider_invocation(&FinishProviderInvocation {
        session_id: session.clone(), turn_id: submitted.turn.id.clone(), attempt_id: started.attempt.id.clone(), input_id: submitted.admission.input_id.clone(), job_id: job.id.clone(), worker_id: "parent_worker".into(), lease_token: job.lease_token.clone().unwrap(), invocation_id: invocation.id, outcome: "succeeded".into(), assistant_message: Some(json!([{"type":"tool_call","id":"call_part","toolCallId":"delegate_call","toolName":"agent_delegate","input":{"tasks":[]}}])), provider_state: None, provider_request_id: None, error: None,
    }).unwrap().unwrap().assistant_message.unwrap();
    let tool = service.begin_tool_execution(&BeginToolExecution {
        session_id: session.clone(), turn_id: submitted.turn.id.clone(), attempt_id: started.attempt.id.clone(), input_id: submitted.admission.input_id.clone(), source_message_id: message.id.clone(), job_id: job.id.clone(), worker_id: "parent_worker".into(), lease_token: job.lease_token.clone().unwrap(), principal_id: job.principal_id.clone(), tool_call_id: "delegate_call".into(), tool_name: "agent_delegate".into(), input: json!({"tasks":[]}), descriptor: json!({"name":"agent_delegate","description":"Delegate read-only tasks","inputSchema":{"type":"object"},"risk":"external","idempotent":true,"concurrency":"exclusive","resultMode":"deferred","runtimeBinding":{"implementationId":"test.delegate","implementationRevision":"1"}}), permission: json!({"status":"allow","reason":"test"}), call_presentation: None, state: "running".into(), idempotency_key: format!("delegate_{label}"),
    }).unwrap();
    let tasks = (0..2)
        .map(|i| DeferredAgentTask {
            workspace: None,
            access: "read_only".into(),
            id: format!("task_{label}_{i}"),
            name: format!("Review {i}"),
            prompt: format!("Explicit handoff {i}"),
            session_id: format!("ses_child_{label}_{i}"),
            input_id: format!("inp_child_{label}_{i}"),
            turn_id: format!("turn_child_{label}_{i}"),
            job_id: format!("job_child_{label}_{i}"),
            execution_binding: submitted.turn.execution_binding.clone(),
        })
        .collect();
    let request = DeferToolExecution {
        session_id: session,
        turn_id: submitted.turn.id.clone(),
        session_attempt_id: started.attempt.id,
        input_id: submitted.admission.input_id.clone(),
        source_message_id: message.id,
        session_job_id: job.id,
        worker_id: "parent_worker".into(),
        lease_token: job.lease_token.unwrap(),
        tool_execution_id: tool.execution.id,
        tool_invocation_attempt_id: tool.invocation_attempt.unwrap().id,
        tool_call_id: "delegate_call".into(),
        operation: DeferredToolOperation::AgentTasks {
            graph_id: format!("dgraph_agent_{label}"),
            tasks,
        },
    };
    request
}
fn tasks(request: &DeferToolExecution) -> &[DeferredAgentTask] {
    match &request.operation {
        DeferredToolOperation::AgentTasks { tasks, .. } => tasks,
        _ => unreachable!(),
    }
}
fn cancel(
    service: &SystemService,
    parent: &SubmitSessionTurnReceipt,
) -> RequestSessionTurnCancelReceipt {
    service
        .request_session_turn_cancel(&RequestSessionTurnCancel {
            session_id: parent.turn.session_id.clone(),
            turn_id: parent.turn.id.clone(),
            input_id: parent.admission.input_id.clone(),
            job_id: parent.job.id.clone(),
            reason: "user stop".into(),
        })
        .unwrap()
}
fn settle(service: &SystemService, task: &DeferredAgentTask, outcome: &str, text: &str) {
    let job = claim_session_turn_job(service, "child_worker", 60_000).unwrap();
    assert_eq!(job.id, task.job_id);
    let start = service
        .start_session_turn_attempt(&StartSessionTurnAttempt {
            session_id: task.session_id.clone(),
            turn_id: task.turn_id.clone(),
            input_id: task.input_id.clone(),
            job_id: task.job_id.clone(),
            worker_id: "child_worker".into(),
            lease_token: job.lease_token.clone().unwrap(),
        })
        .unwrap();
    let invocation = (outcome == "succeeded").then(|| {
        service
            .begin_provider_invocation(&BeginProviderInvocation {
                input_resources: vec![],
                id: None,
                session_id: task.session_id.clone(),
                turn_id: task.turn_id.clone(),
                attempt_id: start.attempt.id.clone(),
                input_id: task.input_id.clone(),
                job_id: task.job_id.clone(),
                worker_id: "child_worker".into(),
                lease_token: job.lease_token.clone().unwrap(),
                step: 1,
                invocation_number: 1,
                request_digest: sha256_json(&json!({"task":task.id})),
            })
            .unwrap()
            .id
    });
    service
        .settle_session_turn(&SettleSessionTurn {
            session_id: task.session_id.clone(),
            turn_id: task.turn_id.clone(),
            attempt_id: start.attempt.id,
            input_id: task.input_id.clone(),
            job_id: task.job_id.clone(),
            worker_id: "child_worker".into(),
            lease_token: job.lease_token.unwrap(),
            outcome: outcome.into(),
            provider_invocation_id: invocation,
            assistant_message: (outcome == "succeeded")
                .then(|| json!([{"type":"text","id":format!("part_{}",task.id),"text":text}])),
            provider_state: None,
            result: None,
            error: (outcome != "succeeded")
                .then(|| json!({"reason":"fixture_failure","secret":"must-not-be-returned"})),
            reason: (outcome != "succeeded").then(|| "child did not finish".into()),
        })
        .unwrap();
}
#[test]
fn agent_tasks_atomic_admission_replay_and_reserved_lifecycle() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let (_, request) = fixture(&service, "atomic", None);
    let mut invalid = request.clone();
    invalid.lease_token = "stale".into();
    assert!(service.defer_tool_execution(&invalid).is_err());
    let mut invalid = request.clone();
    if let DeferredToolOperation::AgentTasks { tasks, .. } = &mut invalid.operation {
        tasks[1].execution_binding["completion"]["maxOutputTokens"] = json!(4097);
        refresh_execution_binding_digest(&mut tasks[1].execution_binding);
    }
    assert!(service.defer_tool_execution(&invalid).is_err());
    assert!(service
        .get_session(&tasks(&request)[0].session_id)
        .unwrap()
        .is_none());
    assert!(service
        .get_delegation_graph("dgraph_agent_atomic")
        .unwrap()
        .is_none());
    let receipt = service.defer_tool_execution(&request).unwrap();
    let replay = service.defer_tool_execution(&request).unwrap();
    assert_eq!(
        serde_json::to_value(&receipt).unwrap(),
        serde_json::to_value(&replay).unwrap()
    );
    assert_eq!(receipt.turn.state, "waiting");
    assert!(service
        .update_delegation_graph_state(&UpdateDelegationGraphState {
            graph_id: "dgraph_agent_atomic".into(),
            state: "cancelled".into()
        })
        .is_err());
    assert!(service
        .update_delegation_graph_node_state(&UpdateDelegationGraphNodeState {
            node_id: tasks(&request)[0].id.clone(),
            state: "succeeded".into(),
            scheduler_job_id: None,
            metadata: None
        })
        .is_err());
    assert!(service
        .put_delegation_graph(&PutDelegationGraph {
            id: Some("forged".into()),
            principal_id: "tester".into(),
            title: None,
            metadata: Some(json!({"kind":"agent_tasks"})),
            idempotency_key: None
        })
        .is_err());
}
#[test]
fn agent_tasks_collect_all_settled_bounded_results_and_resume_after_restart() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let (_, request) = fixture(&service, "results", None);
    service.defer_tool_execution(&request).unwrap();
    settle(
        &service,
        &tasks(&request)[0],
        "succeeded",
        &"中文结果".repeat(2000),
    );
    assert_eq!(
        service
            .get_session_turn(&request.turn_id)
            .unwrap()
            .unwrap()
            .state,
        "waiting"
    );
    drop(service);
    let service = SystemService::open(dir.path()).unwrap();
    settle(&service, &tasks(&request)[1], "failed", "");
    let execution = service
        .get_tool_execution(&request.tool_execution_id)
        .unwrap()
        .unwrap();
    assert_eq!(execution.state, "succeeded");
    let value = serde_json::to_value(execution.content).unwrap();
    assert_eq!(value[0]["value"]["state"], "failed");
    assert_eq!(value[0]["value"]["tasks"][0]["truncated"], true);
    assert!(
        value[0]["value"]["tasks"][0]["text"]
            .as_str()
            .unwrap()
            .len()
            <= 8192
    );
    assert!(!value.to_string().contains("must-not-be-returned"));
    assert_eq!(
        service
            .get_session_turn(&request.turn_id)
            .unwrap()
            .unwrap()
            .state,
        "queued"
    );
    assert_eq!(
        service.defer_tool_execution(&request).unwrap().turn.state,
        "queued"
    );
}
#[test]
fn agent_tasks_queued_cancellation_waits_for_children_and_wakes_parent_once() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let (parent, request) = fixture(&service, "cancel", None);
    service.defer_tool_execution(&request).unwrap();
    let receipt = cancel(&service, &parent);
    assert_eq!(receipt.status, "cancel_requested");
    for task in tasks(&request) {
        assert_eq!(
            service
                .get_session_turn(&task.turn_id)
                .unwrap()
                .unwrap()
                .state,
            "cancelled"
        );
    }
    assert_eq!(
        service
            .get_session_turn(&request.turn_id)
            .unwrap()
            .unwrap()
            .state,
        "cancel_requested"
    );
    assert_eq!(
        service
            .get_job(&GetJob {
                job_id: parent.job.id.clone()
            })
            .unwrap()
            .unwrap()
            .state,
        "ready"
    );
    assert_eq!(
        service
            .get_tool_execution(&request.tool_execution_id)
            .unwrap()
            .unwrap()
            .state,
        "failed"
    );
    assert_eq!(cancel(&service, &parent).status, "cancel_requested");
}
#[test]
fn agent_tasks_shared_budget_remains_reserved_until_parent_settles() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let amount = BudgetAmount {
        tokens: Some(1000),
        ..BudgetAmount::default()
    };
    let scope = BudgetScopeRef {
        kind: BudgetScopeKind::Session,
        owner_id: "budget_parent".into(),
        window_kind: None,
    };
    let grant = service
        .reserve_budget(&ReserveBudget {
            scope,
            limit: amount.clone(),
            requested: amount,
            principal_id: "tester".into(),
            reason: "test".into(),
            idempotency_key: "shared".into(),
            expires_at: None,
        })
        .unwrap();
    let (parent, request) = fixture(&service, "budget", Some(grant.id.clone()));
    service.defer_tool_execution(&request).unwrap();
    for (i, task) in tasks(&request).iter().enumerate() {
        service
            .record_budget_usage(&RecordBudgetUsage {
                grant_id: grant.id.clone(),
                usage: BudgetAmount {
                    tokens: Some(100),
                    ..BudgetAmount::default()
                },
                source: "test".into(),
                source_id: task.id.clone(),
                idempotency_key: format!("usage_{i}"),
            })
            .unwrap();
        settle(&service, task, "succeeded", "child result");
        assert_eq!(
            service.list_budget_grants(&grant.scope_id).unwrap()[0].state,
            "reserved"
        );
    }
    service
        .record_budget_usage(&RecordBudgetUsage {
            grant_id: grant.id.clone(),
            usage: BudgetAmount {
                tokens: Some(50),
                ..BudgetAmount::default()
            },
            source: "test".into(),
            source_id: "parent_final".into(),
            idempotency_key: "parent_final".into(),
        })
        .unwrap();
    let job = claim_session_turn_job(&service, "final_worker", 60_000).unwrap();
    let started = start_test_turn(&service, &parent, &job, "final_worker");
    let invocation = service
        .begin_provider_invocation(&BeginProviderInvocation {
            input_resources: vec![],
            id: None,
            session_id: parent.turn.session_id.clone(),
            turn_id: parent.turn.id.clone(),
            attempt_id: started.attempt.id.clone(),
            input_id: parent.admission.input_id.clone(),
            job_id: job.id.clone(),
            worker_id: "final_worker".into(),
            lease_token: job.lease_token.clone().unwrap(),
            step: 2,
            invocation_number: 1,
            request_digest: sha256_json(&json!({"final":true})),
        })
        .unwrap();
    service
        .settle_session_turn(&SettleSessionTurn {
            session_id: parent.turn.session_id.clone(),
            turn_id: parent.turn.id.clone(),
            attempt_id: started.attempt.id,
            input_id: parent.admission.input_id.clone(),
            job_id: job.id,
            worker_id: "final_worker".into(),
            lease_token: job.lease_token.unwrap(),
            outcome: "succeeded".into(),
            provider_invocation_id: Some(invocation.id),
            assistant_message: Some(
                json!([{"type":"text","id":"parent_final","text":"final answer"}]),
            ),
            provider_state: None,
            result: None,
            error: None,
            reason: None,
        })
        .unwrap();
    let committed = &service.list_budget_grants(&grant.scope_id).unwrap()[0];
    assert_eq!(committed.state, "committed");
    assert_eq!(committed.committed.as_ref().unwrap().tokens, Some(250));
    assert_eq!(
        service
            .get_budget_scope(&grant.scope_id)
            .unwrap()
            .unwrap()
            .usage
            .tokens,
        Some(250)
    );
}

#[test]
fn agent_tasks_running_cancel_does_not_claim_completion_until_worker_settles() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let (parent, request) = fixture(&service, "running_cancel", None);
    service.defer_tool_execution(&request).unwrap();
    let child = &tasks(&request)[0];
    let job = claim_session_turn_job(&service, "running_worker", 60_000).unwrap();
    assert_eq!(job.id, child.job_id);
    let started = service
        .start_session_turn_attempt(&StartSessionTurnAttempt {
            session_id: child.session_id.clone(),
            turn_id: child.turn_id.clone(),
            input_id: child.input_id.clone(),
            job_id: child.job_id.clone(),
            worker_id: "running_worker".into(),
            lease_token: job.lease_token.clone().unwrap(),
        })
        .unwrap();
    let receipt = cancel(&service, &parent);
    assert_eq!(receipt.cascade_job_ids, vec![child.job_id.clone()]);
    assert_eq!(
        service
            .get_tool_execution(&request.tool_execution_id)
            .unwrap()
            .unwrap()
            .state,
        "waiting"
    );
    assert_eq!(
        service
            .get_session_turn(&child.turn_id)
            .unwrap()
            .unwrap()
            .state,
        "cancel_requested"
    );
    assert_eq!(
        service
            .get_job(&GetJob {
                job_id: parent.job.id.clone()
            })
            .unwrap()
            .unwrap()
            .state,
        "waiting"
    );
    service
        .settle_session_turn(&SettleSessionTurn {
            session_id: child.session_id.clone(),
            turn_id: child.turn_id.clone(),
            attempt_id: started.attempt.id,
            input_id: child.input_id.clone(),
            job_id: child.job_id.clone(),
            worker_id: "running_worker".into(),
            lease_token: job.lease_token.unwrap(),
            outcome: "cancelled".into(),
            provider_invocation_id: None,
            assistant_message: None,
            provider_state: None,
            result: None,
            error: None,
            reason: Some("user stop".into()),
        })
        .unwrap();
    assert_eq!(
        service
            .get_tool_execution(&request.tool_execution_id)
            .unwrap()
            .unwrap()
            .state,
        "failed"
    );
    assert_eq!(
        service
            .get_job(&GetJob {
                job_id: parent.job.id.clone()
            })
            .unwrap()
            .unwrap()
            .state,
        "ready"
    );
}

#[test]
fn agent_tasks_reject_recursion_authority_expansion_and_turn_limit_without_children() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let (_, request) = fixture(&service, "limits", None);
    for key in [
        "modelEndpoint",
        "permissionSnapshot",
        "executionEnvironment",
    ] {
        let mut invalid = request.clone();
        if let DeferredToolOperation::AgentTasks { tasks, .. } = &mut invalid.operation {
            tasks[0].execution_binding[key] = json!({"forged":true});
            refresh_execution_binding_digest(&mut tasks[0].execution_binding);
        }
        assert!(service.defer_tool_execution(&invalid).is_err());
    }
    let mut invalid = request.clone();
    if let DeferredToolOperation::AgentTasks { tasks, .. } = &mut invalid.operation {
        tasks[0].execution_binding["toolSnapshot"]["tools"] =
            json!([{"descriptor":{"name":"write","risk":"mutating","resultMode":"immediate"}}]);
        refresh_execution_binding_digest(&mut tasks[0].execution_binding);
    }
    assert!(service.defer_tool_execution(&invalid).is_err());
    let connection = rusqlite::Connection::open(service.db_path()).unwrap();
    connection
        .execute(
            "UPDATE session SET scope_kind='agent_task',scope_id='another' WHERE id=?",
            [&request.session_id],
        )
        .unwrap();
    assert!(service.defer_tool_execution(&request).is_err());
    connection
        .execute(
            "UPDATE session SET scope_kind=NULL,scope_id=NULL WHERE id=?",
            [&request.session_id],
        )
        .unwrap();
    connection.execute("INSERT INTO delegation_graph(id,principal_id,state,metadata_json,created_at,updated_at) VALUES('prior_graph','tester','succeeded',?,1,1)",[json!({"kind":"agent_tasks","parentTurnId":request.turn_id}).to_string()]).unwrap();
    for i in 0..5 {
        connection.execute("INSERT INTO delegation_graph_node(id,graph_id,kind,principal_id,state,payload_json,created_at,updated_at) VALUES(?,'prior_graph','agent_task','tester','succeeded','{}',1,1)",[format!("prior_node_{i}")]).unwrap();
    }
    assert!(service.defer_tool_execution(&request).is_err());
    for task in tasks(&request) {
        assert!(service.get_session(&task.session_id).unwrap().is_none());
    }
    assert_eq!(
        service
            .get_tool_execution(&request.tool_execution_id)
            .unwrap()
            .unwrap()
            .state,
        "running"
    );
}

#[test]
fn agent_tasks_restart_collects_unknown_child_without_replaying_its_provider() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let (_, request) = fixture(&service, "restart_unknown", None);
    service.defer_tool_execution(&request).unwrap();
    let child = &tasks(&request)[0];
    let job = claim_session_turn_job(&service, "lost_worker", 60_000).unwrap();
    let start = service
        .start_session_turn_attempt(&StartSessionTurnAttempt {
            session_id: child.session_id.clone(),
            turn_id: child.turn_id.clone(),
            input_id: child.input_id.clone(),
            job_id: child.job_id.clone(),
            worker_id: "lost_worker".into(),
            lease_token: job.lease_token.clone().unwrap(),
        })
        .unwrap();
    service
        .begin_provider_invocation(&BeginProviderInvocation {
            input_resources: vec![],
            id: None,
            session_id: child.session_id.clone(),
            turn_id: child.turn_id.clone(),
            attempt_id: start.attempt.id,
            input_id: child.input_id.clone(),
            job_id: child.job_id.clone(),
            worker_id: "lost_worker".into(),
            lease_token: job.lease_token.unwrap(),
            step: 1,
            invocation_number: 1,
            request_digest: sha256_json(&json!({"lost":true})),
        })
        .unwrap();
    rusqlite::Connection::open(service.db_path())
        .unwrap()
        .execute(
            "UPDATE scheduler_job SET lease_expires_at=0 WHERE id=?",
            [&child.job_id],
        )
        .unwrap();
    drop(service);
    let service = SystemService::open(dir.path()).unwrap();
    settle(
        &service,
        &tasks(&request)[1],
        "succeeded",
        "surviving sibling",
    );
    let recovered = service.get_session_turn(&child.turn_id).unwrap().unwrap();
    assert_eq!(recovered.state, "recovery_required");
    assert_eq!(
        service
            .list_session_attempts(&ListSessionAttempts {
                turn_id: child.turn_id.clone()
            })
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        service
            .list_provider_invocations(&ListProviderInvocations {
                turn_id: Some(child.turn_id.clone()),
                session_id: None,
            })
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        service
            .get_session_turn(&request.turn_id)
            .unwrap()
            .unwrap()
            .state,
        "queued"
    );
    let execution = service
        .get_tool_execution(&request.tool_execution_id)
        .unwrap()
        .unwrap();
    let content = serde_json::to_value(execution.content).unwrap();
    assert_eq!(content[0]["value"]["tasks"][0]["reason"], "interrupted");
    assert_eq!(content[0]["value"]["tasks"][1]["text"], "surviving sibling");
}

#[test]
fn agent_tasks_consumed_interruption_cannot_resume_or_close_shared_budget() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let amount = BudgetAmount {
        tokens: Some(1000),
        ..BudgetAmount::default()
    };
    let grant = service
        .reserve_budget(&ReserveBudget {
            scope: BudgetScopeRef {
                kind: BudgetScopeKind::Session,
                owner_id: "consumed_parent".into(),
                window_kind: None,
            },
            limit: amount.clone(),
            requested: amount,
            principal_id: "tester".into(),
            reason: "test".into(),
            idempotency_key: "consumed_grant".into(),
            expires_at: None,
        })
        .unwrap();
    let (_, request) = fixture(&service, "consumed", Some(grant.id.clone()));
    service.defer_tool_execution(&request).unwrap();
    let child = &tasks(&request)[0];
    let job = claim_session_turn_job(&service, "child_worker", 60_000).unwrap();
    assert_eq!(job.id, child.job_id);
    let started = service
        .start_session_turn_attempt(&StartSessionTurnAttempt {
            session_id: child.session_id.clone(),
            turn_id: child.turn_id.clone(),
            input_id: child.input_id.clone(),
            job_id: job.id.clone(),
            worker_id: "child_worker".into(),
            lease_token: job.lease_token.clone().unwrap(),
        })
        .unwrap();
    let invocation = service
        .begin_provider_invocation(&BeginProviderInvocation {
            input_resources: vec![],
            id: None,
            session_id: child.session_id.clone(),
            turn_id: child.turn_id.clone(),
            attempt_id: started.attempt.id.clone(),
            input_id: child.input_id.clone(),
            job_id: job.id.clone(),
            worker_id: "child_worker".into(),
            lease_token: job.lease_token.clone().unwrap(),
            step: 1,
            invocation_number: 1,
            request_digest: sha256_json(&json!({"read":true})),
        })
        .unwrap();
    let source = service.finish_provider_invocation(&FinishProviderInvocation {
        session_id: child.session_id.clone(), turn_id: child.turn_id.clone(), attempt_id: started.attempt.id.clone(),
        input_id: child.input_id.clone(), job_id: job.id.clone(), worker_id: "child_worker".into(),
        lease_token: job.lease_token.clone().unwrap(), invocation_id: invocation.id, outcome: "succeeded".into(),
        assistant_message: Some(json!([{"type":"tool_call","id":"read_part","toolCallId":"read_call","toolName":"read_source","input":{}}])),
        provider_state: None, provider_request_id: None, error: None,
    }).unwrap().unwrap().assistant_message.unwrap();
    let execution = service
        .begin_tool_execution(&BeginToolExecution {
            session_id: child.session_id.clone(),
            turn_id: child.turn_id.clone(),
            attempt_id: started.attempt.id.clone(),
            input_id: child.input_id.clone(),
            source_message_id: source.id,
            job_id: job.id.clone(),
            worker_id: "child_worker".into(),
            lease_token: job.lease_token.clone().unwrap(),
            principal_id: "tester".into(),
            tool_call_id: "read_call".into(),
            tool_name: "read_source".into(),
            input: json!({}),
            descriptor: json!({"name":"read_source","risk":"read_only","idempotent":true}),
            permission: json!({"status":"allow","reason":"test"}),
            call_presentation: None,
            state: "running".into(),
            idempotency_key: "consumed_read".into(),
        })
        .unwrap();
    service
        .require_tool_execution_recovery(&RequireToolExecutionRecovery {
            session_id: child.session_id.clone(),
            turn_id: child.turn_id.clone(),
            session_attempt_id: started.attempt.id,
            input_id: child.input_id.clone(),
            job_id: job.id,
            worker_id: "child_worker".into(),
            lease_token: job.lease_token.unwrap(),
            execution_id: execution.execution.id.clone(),
            invocation_attempt_id: execution.invocation_attempt.unwrap().id,
            evidence: json!({"type":"ambiguous_tool_outcome","message":"read response was lost"}),
        })
        .unwrap()
        .unwrap();
    let interrupted_node = service
        .list_delegation_graph_nodes(&ListDelegationGraphNodes {
            graph_id: "dgraph_agent_consumed".into(),
            state: None,
        })
        .unwrap()[0]
        .clone();
    assert_eq!(
        interrupted_node.metadata.as_ref().unwrap()["result"]["reason"],
        "interrupted"
    );
    for decision in ["retry", "confirm_failed"] {
        let (content, digest) = tool_json_content(json!({"read":"failed"}));
        let result = service.resolve_tool_execution_recovery(&ResolveToolExecutionRecovery {
            execution_id: execution.execution.id.clone(),
            expected_recovery_revision: 1,
            decision: decision.into(),
            principal_id: "tester".into(),
            reason: "reconcile child".into(),
            idempotency_key: format!("consumed_{decision}"),
            content: (decision == "confirm_failed").then_some(content),
            content_digest: (decision == "confirm_failed").then_some(digest),
            error: None,
        });
        assert!(matches!(result, Err(SystemServiceError::Conflict(_))));
        assert_eq!(
            service
                .get_tool_execution(&execution.execution.id)
                .unwrap()
                .unwrap()
                .state,
            "recovery_required"
        );
    }
    let abandoned = service
        .resolve_tool_execution_recovery(&ResolveToolExecutionRecovery {
            execution_id: execution.execution.id,
            expected_recovery_revision: 1,
            decision: "abandon_turn".into(),
            principal_id: "tester".into(),
            reason: "close evidence".into(),
            idempotency_key: "consumed_abandon".into(),
            content: None,
            content_digest: None,
            error: None,
        })
        .unwrap();
    assert_eq!(abandoned.recovery_decision.action, "turn_abandoned");
    assert_eq!(
        service.list_budget_grants(&grant.scope_id).unwrap()[0].state,
        "reserved"
    );
    settle(&service, &tasks(&request)[1], "succeeded", "sibling result");
    assert_eq!(
        service.list_budget_grants(&grant.scope_id).unwrap()[0].state,
        "reserved"
    );
    assert_eq!(
        service
            .list_delegation_graph_nodes(&ListDelegationGraphNodes {
                graph_id: "dgraph_agent_consumed".into(),
                state: None
            })
            .unwrap()[0],
        interrupted_node
    );
    let result = service
        .get_tool_execution(&request.tool_execution_id)
        .unwrap()
        .unwrap()
        .content
        .unwrap();
    let result = serde_json::to_value(result).unwrap();
    assert_eq!(result[0]["value"]["tasks"][0]["reason"], "interrupted");
}

#[test]
fn agent_tasks_isolated_access_rejects_original_mutations_and_unavailable_capabilities() {
    for (label, risk, effect, access, allowed) in [
        ("isolated", "mutating", "isolated", "isolated", true),
        ("readonly", "mutating", "isolated", "read_only", false),
        ("direct", "mutating", "original", "isolated", false),
        (
            "authorization",
            "mutating",
            "authorization",
            "isolated",
            false,
        ),
        ("external", "external", "isolated", "isolated", false),
        ("unknown", "mutating", "isolated", "writable", false),
    ] {
        let dir = tempdir().unwrap();
        let service = SystemService::open(dir.path()).unwrap();
        let tools = json!([{"descriptor":{"name":"isolated_tool","description":"Create an isolated proposal","inputSchema":{"type":"object"},"risk":risk,"effectScope":effect,"idempotent":false,"concurrency":"exclusive","resultMode":"immediate"},"runtimeBinding":{"implementationId":"test.isolated","implementationRevision":"1"}}]);
        let (_, mut request) = fixture_with_tools(&service, label, None, tools);
        if let DeferredToolOperation::AgentTasks { tasks, .. } = &mut request.operation {
            for task in tasks {
                task.access = access.into();
            }
        }
        let receipt = service.defer_tool_execution(&request);
        assert_eq!(receipt.is_ok(), allowed, "{label}: {receipt:?}");
        assert_eq!(
            service
                .get_session(&tasks(&request)[0].session_id)
                .unwrap()
                .is_some(),
            allowed
        );
    }
}

fn persistent_fixture(
    service: &SystemService,
    label: &str,
) -> (SubmitSessionTurnReceipt, DeferToolExecution) {
    persistent_fixture_with_grant(service, label, None)
}

fn persistent_fixture_with_grant(
    service: &SystemService,
    label: &str,
    grant: Option<String>,
) -> (SubmitSessionTurnReceipt, DeferToolExecution) {
    let roots = json!([{"workspaceId":"selected-workspace","rootIdentity":{"hostId":"host","generationKey":"generation","rootId":"project","device":"1","inode":"2"}}]);
    let tools = json!([{"descriptor":{"name":"workspace_read_text","description":"Read the bound workspace","inputSchema":{"type":"object"},"risk":"read_only","idempotent":true,"concurrency":"parallel_safe","resultMode":"immediate","executionTarget":"workspace"},"runtimeBinding":{"implementationId":"test.workspace","implementationRevision":"1"}}]);
    let (parent, mut request) =
        fixture_with_workspace_roots(service, label, grant, tools, Some(roots));
    if let DeferredToolOperation::AgentTasks { tasks, .. } = &mut request.operation {
        for (index, task) in tasks.iter_mut().enumerate() {
            task.id = format!("agenttask_{label}_{index}");
            task.access = "isolated_workspace".into();
            task.workspace = Some(DeferredAgentWorkspace {
                task_id: format!("wtsk_child_{label}_{index}"),
                workspace_id: "selected-workspace".into(),
                root_identity: WorkspaceTaskRootIdentity {
                    host_id: "host".into(),
                    generation_key: "generation".into(),
                    root_id: "project".into(),
                    device: "1".into(),
                    inode: "2".into(),
                },
            });
        }
    }
    (parent, request)
}

#[test]
fn agent_tasks_persistent_roots_and_task_identity_cannot_expand_authority() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let (_, request) = persistent_fixture(&service, "persistent_limits");
    for variant in ["root", "task", "child_roots", "missing", "tool"] {
        let mut invalid = request.clone();
        if let DeferredToolOperation::AgentTasks { tasks, .. } = &mut invalid.operation {
            let task = &mut tasks[0];
            match variant {
                "root" => task.workspace.as_mut().unwrap().root_identity.inode = "foreign".into(),
                "task" => task.workspace.as_mut().unwrap().task_id = "wtsk_foreign".into(),
                "child_roots" => {
                    task.execution_binding["workspaceRoots"][0]["workspaceId"] = json!("foreign");
                    refresh_execution_binding_digest(&mut task.execution_binding);
                }
                "missing" => task.workspace = None,
                "tool" => {
                    task.execution_binding["toolSnapshot"]["tools"][0]["descriptor"]
                        ["executionTarget"] = json!("original");
                    refresh_execution_binding_digest(&mut task.execution_binding);
                }
                _ => unreachable!(),
            }
        }
        assert!(service.defer_tool_execution(&invalid).is_err(), "{variant}");
        assert!(service
            .get_session(&tasks(&request)[0].session_id)
            .unwrap()
            .is_none());
    }
    service.defer_tool_execution(&request).unwrap();
    // A queued child cancelled before allocating a workspace has no effects to join.
    let parent = service.get_session_turn(&request.turn_id).unwrap().unwrap();
    service
        .request_session_turn_cancel(&RequestSessionTurnCancel {
            session_id: parent.session_id,
            turn_id: parent.id,
            input_id: parent.primary_input_id,
            job_id: parent.job_id,
            reason: "stop before allocation".into(),
        })
        .unwrap();
    assert_eq!(
        service
            .get_tool_execution(&request.tool_execution_id)
            .unwrap()
            .unwrap()
            .state,
        "failed"
    );
}

#[test]
fn agent_tasks_persistent_terminal_failure_waits_for_workspace_attention() {
    for mode in [
        "attention",
        "expired",
        "lost_worker",
        "tool_recovery",
        "budget_cancel",
    ] {
        let dir = tempdir().unwrap();
        let service = SystemService::open(dir.path()).unwrap();
        let grant = service
            .reserve_budget(&ReserveBudget {
                scope: BudgetScopeRef {
                    kind: BudgetScopeKind::Session,
                    owner_id: "persistent-parent".into(),
                    window_kind: None,
                },
                limit: BudgetAmount {
                    tokens: Some(1000),
                    ..BudgetAmount::default()
                },
                requested: BudgetAmount {
                    tokens: Some(1000),
                    ..BudgetAmount::default()
                },
                principal_id: "tester".into(),
                reason: "persistent execution".into(),
                idempotency_key: "persistent-grant".into(),
                expires_at: None,
            })
            .unwrap();
        let (parent, request) =
            persistent_fixture_with_grant(&service, "persistent_join", Some(grant.id.clone()));
        service.defer_tool_execution(&request).unwrap();
        let child = &tasks(&request)[0];
        let job = claim_session_turn_job(&service, "child_worker", 60_000).unwrap();
        let started = service
            .start_session_turn_attempt(&StartSessionTurnAttempt {
                session_id: child.session_id.clone(),
                turn_id: child.turn_id.clone(),
                input_id: child.input_id.clone(),
                job_id: job.id.clone(),
                worker_id: "child_worker".into(),
                lease_token: job.lease_token.clone().unwrap(),
            })
            .unwrap();
        let binding = child.workspace.as_ref().unwrap();
        let task_request = BeginWorkspaceTaskRun {
            id: binding.task_id.clone(),
            workspace_id: binding.workspace_id.clone(),
            principal_id: "tester".into(),
            strategy: "git_worktree".into(),
            access: "writable".into(),
            root_identity: binding.root_identity.clone(),
            isolation_identity: WorkspaceTaskIsolationIdentity {
                id: "isolation_child_join".into(),
                kind: "git_worktree".into(),
                repository_id: Some("repository".into()),
                base_revision: None,
                runtime_ref: None,
            },
            execution_environment: test_execution_environment_binding("persistent_join"),
            job_id: Some(job.id.clone()),
            agent_id: Some(child.session_id.clone()),
            attempt_id: "attempt_child_workspace".into(),
            owner_id: "tester".into(),
            claim_token: "c".repeat(64),
            lease_ms: 60_000,
        };
        let mut foreign = task_request.clone();
        foreign.agent_id = Some("other".into());
        assert!(service.begin_workspace_task_run(&foreign).is_err());
        let mut foreign = task_request.clone();
        foreign.root_identity.inode = "foreign".into();
        assert!(service.begin_workspace_task_run(&foreign).is_err());
        service.begin_workspace_task_run(&task_request).unwrap();
        if mode == "lost_worker" {
            let conn = rusqlite::Connection::open(service.db_path()).unwrap();
            conn.execute(
                "UPDATE scheduler_job SET lease_expires_at=0 WHERE id=?",
                [&child.job_id],
            )
            .unwrap();
            conn.execute(
                "UPDATE workspace_task_attempt SET lease_expires_at=0 WHERE run_id=?",
                [&binding.task_id],
            )
            .unwrap();
            service
                .claim_job(&ClaimJob {
                    worker_id: "maintenance".into(),
                    lease_ms: 60_000,
                    kinds: Some(vec![SchedulerJobKind::ResourceCleanup]),
                    queues: None,
                })
                .unwrap();
            assert_eq!(
                service
                    .get_session_turn(&child.turn_id)
                    .unwrap()
                    .unwrap()
                    .state,
                "recovery_required"
            );
            assert_eq!(
                service
                    .get_workspace_task_run(&binding.task_id)
                    .unwrap()
                    .unwrap()
                    .run
                    .state,
                "attention"
            );
        } else if mode == "tool_recovery" {
            let invocation = service
                .begin_provider_invocation(&BeginProviderInvocation {
                    session_id: child.session_id.clone(),
                    turn_id: child.turn_id.clone(),
                    attempt_id: started.attempt.id.clone(),
                    input_id: child.input_id.clone(),
                    job_id: job.id.clone(),
                    worker_id: "child_worker".into(),
                    lease_token: job.lease_token.clone().unwrap(),
                    id: None,
                    step: 1,
                    invocation_number: 1,
                    request_digest: "persistent-request".into(),
                    input_resources: vec![],
                })
                .unwrap();
            let source = service.finish_provider_invocation(&FinishProviderInvocation {
            session_id: child.session_id.clone(), turn_id: child.turn_id.clone(), attempt_id: started.attempt.id.clone(),
            input_id: child.input_id.clone(), job_id: job.id.clone(), worker_id: "child_worker".into(),
            lease_token: job.lease_token.clone().unwrap(), invocation_id: invocation.id, outcome: "succeeded".into(),
            assistant_message: Some(json!([{"type":"tool_call","id":"read_part","toolCallId":"read_call","toolName":"workspace_read_text","input":{}}])),
            provider_state: None, provider_request_id: None, error: None,
        }).unwrap().unwrap().assistant_message.unwrap();
            let execution = service
                .begin_tool_execution(&BeginToolExecution {
                    session_id: child.session_id.clone(),
                    turn_id: child.turn_id.clone(),
                    attempt_id: started.attempt.id.clone(),
                    input_id: child.input_id.clone(),
                    source_message_id: source.id,
                    job_id: job.id.clone(),
                    worker_id: "child_worker".into(),
                    lease_token: job.lease_token.clone().unwrap(),
                    principal_id: "tester".into(),
                    tool_call_id: "read_call".into(),
                    tool_name: "workspace_read_text".into(),
                    input: json!({}),
                    descriptor: child.execution_binding["toolSnapshot"]["tools"][0]["descriptor"]
                        .clone(),
                    permission: json!({"status":"allow","reason":"test"}),
                    call_presentation: None,
                    state: "running".into(),
                    idempotency_key: "persistent-read".into(),
                })
                .unwrap();
            service
                .require_tool_execution_recovery(&RequireToolExecutionRecovery {
                    session_id: child.session_id.clone(),
                    turn_id: child.turn_id.clone(),
                    session_attempt_id: started.attempt.id,
                    input_id: child.input_id.clone(),
                    job_id: job.id,
                    worker_id: "child_worker".into(),
                    lease_token: job.lease_token.unwrap(),
                    execution_id: execution.execution.id,
                    invocation_attempt_id: execution.invocation_attempt.unwrap().id,
                    evidence: json!({"type":"ambiguous_tool_outcome","message":"lost response"}),
                })
                .unwrap()
                .unwrap();
        } else {
            service
                .settle_session_turn(&SettleSessionTurn {
                    session_id: child.session_id.clone(),
                    turn_id: child.turn_id.clone(),
                    attempt_id: started.attempt.id,
                    input_id: child.input_id.clone(),
                    job_id: job.id,
                    worker_id: "child_worker".into(),
                    lease_token: job.lease_token.unwrap(),
                    outcome: "failed".into(),
                    provider_invocation_id: None,
                    assistant_message: None,
                    provider_state: None,
                    result: None,
                    error: None,
                    reason: Some("failed during owned work".into()),
                })
                .unwrap();
        }
        settle(&service, &tasks(&request)[1], "failed", "");
        if mode == "budget_cancel" {
            service
                .request_session_turn_cancel(&RequestSessionTurnCancel {
                    session_id: parent.turn.session_id.clone(),
                    turn_id: parent.turn.id.clone(),
                    input_id: parent.turn.primary_input_id.clone(),
                    job_id: parent.job.id.clone(),
                    reason: "cancel while workspace is owned".into(),
                })
                .unwrap();
            assert_eq!(
                service.list_budget_grants(&grant.scope_id).unwrap()[0].state,
                "reserved"
            );
        }
        if mode == "lost_worker" {
            assert_eq!(
                service
                    .get_tool_execution(&request.tool_execution_id)
                    .unwrap()
                    .unwrap()
                    .state,
                "succeeded"
            );
            assert_eq!(
                service
                    .list_session_attempts(&ListSessionAttempts {
                        turn_id: child.turn_id.clone()
                    })
                    .unwrap()
                    .len(),
                1
            );
            continue;
        }
        assert_eq!(
            service
                .get_tool_execution(&request.tool_execution_id)
                .unwrap()
                .unwrap()
                .state,
            "waiting"
        );
        assert_eq!(
            service
                .list_delegation_graph_nodes(&ListDelegationGraphNodes {
                    graph_id: "dgraph_agent_persistent_join".into(),
                    state: None
                })
                .unwrap()[0]
                .state,
            "running"
        );
        drop(service);
        let service = SystemService::open(dir.path()).unwrap();
        assert_eq!(
            service
                .get_tool_execution(&request.tool_execution_id)
                .unwrap()
                .unwrap()
                .state,
            "waiting"
        );
        if mode == "expired" {
            rusqlite::Connection::open(service.db_path())
                .unwrap()
                .execute(
                    "UPDATE workspace_task_attempt SET lease_expires_at=0 WHERE run_id=?",
                    [&binding.task_id],
                )
                .unwrap();
            service
                .claim_job(&ClaimJob {
                    worker_id: "maintenance".into(),
                    lease_ms: 60_000,
                    kinds: Some(vec![SchedulerJobKind::ResourceCleanup]),
                    queues: None,
                })
                .unwrap();
        } else {
            service
                .mark_workspace_task_attention(&MarkWorkspaceTaskAttention {
                    run_id: binding.task_id.clone(),
                    attempt_id: task_request.attempt_id,
                    claim_token: task_request.claim_token,
                    failure: json!({"code":"cleanup_required"}),
                })
                .unwrap();
        }
        assert_eq!(
            service
                .get_tool_execution(&request.tool_execution_id)
                .unwrap()
                .unwrap()
                .state,
            if mode == "budget_cancel" {
                "failed"
            } else {
                "succeeded"
            }
        );
        if mode == "budget_cancel" {
            // Deferred completion wakes the parent; its cancellation owner then
            // settles without inference. The shared grant stays held until that.
            assert_eq!(
                service
                    .get_session_turn(&request.turn_id)
                    .unwrap()
                    .unwrap()
                    .state,
                "cancel_requested"
            );
            assert_eq!(
                service.list_budget_grants(&grant.scope_id).unwrap()[0].state,
                "reserved"
            );
            let job = claim_session_turn_job(&service, "cancel_owner", 60_000).unwrap();
            let started = start_test_turn(&service, &parent, &job, "cancel_owner");
            service
                .settle_session_turn(&SettleSessionTurn {
                    session_id: parent.turn.session_id.clone(),
                    turn_id: parent.turn.id.clone(),
                    attempt_id: started.attempt.id,
                    input_id: parent.admission.input_id.clone(),
                    job_id: job.id,
                    worker_id: "cancel_owner".into(),
                    lease_token: job.lease_token.unwrap(),
                    outcome: "cancelled".into(),
                    provider_invocation_id: None,
                    assistant_message: None,
                    provider_state: None,
                    result: None,
                    error: None,
                    reason: Some("cancelled".into()),
                })
                .unwrap();
            assert_eq!(
                service
                    .get_session_turn(&request.turn_id)
                    .unwrap()
                    .unwrap()
                    .state,
                "cancelled"
            );
            assert_eq!(
                service.list_budget_grants(&grant.scope_id).unwrap()[0].state,
                "committed"
            );
        } else {
            assert_eq!(
                service
                    .get_session_turn(&request.turn_id)
                    .unwrap()
                    .unwrap()
                    .state,
                "queued"
            );
        }
    }
}

#[test]
fn agent_tasks_require_exact_active_team_delivery_parent() {
    use super::team_support::{
        create_team_delivery_fixture, materialize_team_delivery_fixture_with_binding,
    };
    for invalid_case in [
        "valid",
        "foreign_scope",
        "origin",
        "muted",
        "closed_round",
        "stale_delivery",
    ] {
        let dir = tempdir().unwrap();
        let service = SystemService::open(dir.path()).unwrap();
        let fixture = create_team_delivery_fixture(&service, invalid_case);
        let conn = rusqlite::Connection::open(dir.path().join("state.db")).unwrap();
        conn.execute(
            "UPDATE session SET scope_kind='team',scope_id=? WHERE id=?",
            rusqlite::params![fixture.conversation_id, fixture.session_id],
        )
        .unwrap();
        let mut binding = test_execution_binding(invalid_case);
        binding["toolSnapshot"] = json!({"tools":[]});
        refresh_execution_binding_digest(&mut binding);
        let materialized = materialize_team_delivery_fixture_with_binding(
            &service,
            &fixture,
            invalid_case,
            binding,
        );
        let request = begin_agent_tasks(&service, invalid_case, &materialized.submission);
        match invalid_case {
            "foreign_scope" => {
                conn.execute(
                    "UPDATE session SET scope_id='foreign_team' WHERE id=?",
                    rusqlite::params![fixture.session_id],
                )
                .unwrap();
            }
            "origin" => {
                conn.execute(
                    "UPDATE session_input SET origin_json='{}' WHERE id=?",
                    rusqlite::params![request.input_id],
                )
                .unwrap();
            }
            "muted" => {
                conn.execute(
                    "UPDATE team_participant SET state='muted' WHERE id=?",
                    rusqlite::params![fixture.participant_id],
                )
                .unwrap();
            }
            "closed_round" => {
                conn.execute(
                    "UPDATE team_discussion_round SET state='closed' WHERE id=?",
                    rusqlite::params![fixture.round_id],
                )
                .unwrap();
            }
            "stale_delivery" => {
                conn.execute(
                    "UPDATE team_delivery SET child_turn_job_id=dispatch_job_id WHERE id=?",
                    rusqlite::params![fixture.delivery_id],
                )
                .unwrap();
            }
            _ => {}
        }
        let result = service.defer_tool_execution(&request);
        if invalid_case == "valid" {
            assert!(
                result.is_ok(),
                "real Team delivery must admit private children: {result:?}"
            );
            for task in tasks(&request) {
                assert_eq!(
                    service
                        .get_session(&task.session_id)
                        .unwrap()
                        .unwrap()
                        .scope
                        .unwrap()
                        .kind,
                    "agent_task"
                );
            }
            let count: i64 = conn
                .query_row(
                    "SELECT count(*) FROM team_participant WHERE conversation_id=?",
                    rusqlite::params![fixture.conversation_id],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(count, 2);
        } else {
            assert!(
                result.is_err(),
                "invalid Team parent accepted: {invalid_case}"
            );
            assert!(service
                .get_session(&tasks(&request)[0].session_id)
                .unwrap()
                .is_none());
        }
    }
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let (_, request) = fixture(&service, "scope_only", None);
    let conn = rusqlite::Connection::open(dir.path().join("state.db")).unwrap();
    conn.execute(
        "UPDATE session SET scope_kind='team',scope_id='scope_only' WHERE id=?",
        rusqlite::params![request.session_id],
    )
    .unwrap();
    assert!(service.defer_tool_execution(&request).is_err());
}
