use super::support::{
    begin_test_provider_invocation, claim_session_turn_job, refresh_execution_binding_digest,
    start_test_turn, test_turn_request, tool_json_content, TestTurn,
};
use serde_json::json;
use std::sync::{Arc, Barrier};
use tempfile::tempdir;
use wanex_system_service::{
    BeginToolExecution, ListSessionAttempts, ListSessionTurnControls, ListSessionTurns,
    MutateSessionTurnQueue, ReadSessionTurnQueue, RequestSessionTurnCancel, SchedulerJobRecord,
    SettleSessionTurn, SubmitSessionTurn, SubmitSessionTurnReceipt, SystemService,
    SystemServiceError,
};

fn retry_request(label: &str) -> SubmitSessionTurn {
    let mut request = test_turn_request(TestTurn {
        session_id: "queue",
        input_id: label,
        turn_id: label,
        job_id: label,
        principal_id: "user",
        idempotency_key: label,
        text: "parent",
    });
    request.regenerates_turn_id = Some("parent".into());
    request
}

#[test]
fn response_retry_is_idempotent_and_fences_competing_clients() {
    for same_request in [true, false] {
        let (dir, service, parent, started, job) = setup();
        cancel_parent(&service, &parent, &started, &job);
        let barrier = Arc::new(Barrier::new(3));
        let handles: Vec<_> = (0..2)
            .map(|index| {
                let root = dir.path().to_path_buf();
                let barrier = barrier.clone();
                std::thread::spawn(move || {
                    let service = SystemService::open(root).unwrap();
                    let request = retry_request(if same_request || index == 0 {
                        "retry_a"
                    } else {
                        "retry_b"
                    });
                    barrier.wait();
                    service.submit_session_turn(&request)
                })
            })
            .collect();
        barrier.wait();
        let results: Vec<_> = handles
            .into_iter()
            .map(|handle| handle.join().unwrap())
            .collect();
        assert_eq!(
            results.iter().filter(|result| result.is_ok()).count(),
            if same_request { 2 } else { 1 }
        );
        assert_eq!(
            service
                .list_session_turns(&ListSessionTurns {
                    session_id: "queue".into(),
                    state: None,
                    limit: None,
                    before: None
                })
                .unwrap()
                .len(),
            2
        );
        assert!(service
            .submit_session_turn(&retry_request("stale_retry"))
            .is_err());
    }
}

#[test]
fn response_retry_cannot_bypass_a_queued_successor() {
    let (_dir, service, parent, started, job) = setup();
    enqueue(&service, 0);
    cancel_parent(&service, &parent, &started, &job);
    assert!(service
        .submit_session_turn(&retry_request("retry"))
        .is_err());
    assert!(service.get_session_turn("retry").unwrap().is_none());
}

#[test]
fn response_retry_blocks_started_side_effects_even_when_idempotent_or_failed() {
    for risk in [
        "read_only",
        "mutating",
        "external",
        "authorization",
        "legacy",
        "missing_snapshot",
        "changed_revision",
        "changed_configuration",
        "wrong_name",
        "non_idempotent",
        "deferred",
        "parallel",
        "unknown_scope",
        "unknown_risk",
        "missing_binding",
        "empty_binding",
        "remote_hint",
        "remote_read",
        "observation",
        "metered",
        "unchanged",
        "changed",
        "before_dispatch",
        "during_dispatch",
        "missing_children",
        "historical_web_fetch",
        "historical_weather",
    ] {
        for failed in [false, true] {
            let mut descriptor = json!({"name":"operation","risk":"mutating","idempotent":true,
                "effectScope":"authorization","concurrency":"exclusive","resultMode":"immediate"});
            let runtime_binding = json!({"implementationId":"test.authorization","implementationRevision":"2",
                "configurationDigest":"original"});
            let mut snapshot = json!({"tools":[{"descriptor":descriptor.clone(),"runtimeBinding":runtime_binding.clone()}]});
            descriptor["runtimeBinding"] = runtime_binding;
            match risk {
                "read_only"
                | "observation"
                | "metered"
                | "remote_read"
                | "historical_web_fetch"
                | "historical_weather" => {
                    let (name, owner) = match risk {
                        "historical_web_fetch" => ("web_fetch", "wanex.assistant-host.web-fetch"),
                        "historical_weather" => {
                            ("weather_forecast", "wanex.assistant-host.weather-forecast")
                        }
                        "remote_read" => ("operation", "wanex.mcp.client:remote:operation"),
                        _ => ("operation", "test.observer"),
                    };
                    let mut declared = json!({"name":name,"risk":if matches!(risk,"read_only" | "remote_read") {"read_only"} else {"external"},
                        "resultMode":"immediate","concurrency":"parallel_safe","idempotent":true});
                    if matches!(risk, "observation" | "metered") {
                        declared["userEffect"] = json!(risk);
                    }
                    let binding = json!({"implementationId":owner,"implementationRevision":"1"});
                    snapshot = json!({"tools":[{"descriptor":declared,"runtimeBinding":binding}]});
                    descriptor = declared;
                    descriptor["runtimeBinding"] = binding;
                }
                "mutating" | "external" => {
                    descriptor = json!({"name":"operation","risk":risk,"idempotent":true})
                }
                "unchanged" | "changed" => {
                    let receipt = json!({"ok":risk == "unchanged"});
                    descriptor["unchangedResult"] = receipt;
                    descriptor.as_object_mut().unwrap().remove("effectScope");
                    let mut declared = descriptor.clone();
                    let binding = declared
                        .as_object_mut()
                        .unwrap()
                        .remove("runtimeBinding")
                        .unwrap();
                    snapshot = json!({"tools":[{"descriptor":declared,"runtimeBinding":binding}]});
                }
                "missing_children" => {
                    descriptor = json!({"name":"agent_delegate","risk":"external","resultMode":"deferred","idempotent":true,"concurrency":"exclusive"});
                    let binding = json!({"implementationId":"wanex.runtime.agent-delegate","implementationRevision":"4"});
                    snapshot =
                        json!({"tools":[{"descriptor":descriptor,"runtimeBinding":binding}]});
                    descriptor["runtimeBinding"] = binding;
                }
                "legacy" => {
                    descriptor.as_object_mut().unwrap().remove("effectScope");
                }
                "changed_revision" => {
                    descriptor["runtimeBinding"]["implementationRevision"] = json!("3")
                }
                "changed_configuration" => {
                    descriptor["runtimeBinding"]["configurationDigest"] = json!("other")
                }
                "wrong_name" => descriptor["name"] = json!("different"),
                "non_idempotent" => descriptor["idempotent"] = json!(false),
                "deferred" => descriptor["resultMode"] = json!("deferred"),
                "parallel" => descriptor["concurrency"] = json!("parallel_safe"),
                "unknown_scope" => descriptor["effectScope"] = json!("other"),
                "unknown_risk" => descriptor["risk"] = json!(null),
                "missing_binding" => {
                    descriptor.as_object_mut().unwrap().remove("runtimeBinding");
                }
                "empty_binding" => descriptor["runtimeBinding"]["implementationId"] = json!(" "),
                "remote_hint" => {
                    descriptor.as_object_mut().unwrap().remove("effectScope");
                    descriptor["annotations"] = json!({"readOnlyHint":true});
                }
                _ => {}
            }
            let (_dir, service, parent, started, job) =
                setup_with_snapshot(if risk == "missing_snapshot" {
                    None
                } else {
                    Some(snapshot)
                });
            let name = if risk == "missing_children" {
                "agent_delegate"
            } else if risk == "historical_web_fetch" {
                "web_fetch"
            } else if risk == "historical_weather" {
                "weather_forecast"
            } else {
                "operation"
            };
            let invocation =
                begin_test_provider_invocation(&service, &parent, &started, &job, "worker");
            let source = service.finish_provider_invocation(&wanex_system_service::FinishProviderInvocation {
                session_id:"queue".into(),turn_id:"parent".into(),attempt_id:started.attempt.id.clone(),
                input_id:parent.admission.input_id.clone(),job_id:job.id.clone(),worker_id:"worker".into(),
                lease_token:job.lease_token.clone().unwrap(),invocation_id:invocation.id,outcome:"succeeded".into(),
                assistant_message:Some(json!([{"type":"tool_call","id":"part","toolCallId":"call","toolName":name,"input":{}}])),
                provider_state:None,provider_request_id:None,error:None,
            }).unwrap().unwrap().assistant_message.unwrap();
            let execution = service
                .begin_tool_execution(&BeginToolExecution {
                    session_id: "queue".into(),
                    turn_id: "parent".into(),
                    attempt_id: started.attempt.id.clone(),
                    input_id: parent.admission.input_id.clone(),
                    source_message_id: source.id,
                    job_id: job.id.clone(),
                    worker_id: "worker".into(),
                    lease_token: job.lease_token.clone().unwrap(),
                    principal_id: "user".into(),
                    tool_call_id: "call".into(),
                    tool_name: name.into(),
                    input: json!({}),
                    descriptor,
                    permission: json!({"status":"allow","reason":"test"}),
                    call_presentation: None,
                    state: "running".into(),
                    idempotency_key: "tool".into(),
                })
                .unwrap();
            let cancelled = matches!(risk, "before_dispatch" | "during_dispatch");
            let (content, digest) = tool_json_content(json!({"ok":!failed}));
            service
                .finish_tool_execution(&wanex_system_service::FinishToolExecution {
                    session_id: "queue".into(),
                    turn_id: "parent".into(),
                    session_attempt_id: started.attempt.id.clone(),
                    input_id: parent.admission.input_id.clone(),
                    job_id: job.id.clone(),
                    worker_id: "worker".into(),
                    lease_token: job.lease_token.clone().unwrap(),
                    execution_id: execution.execution.id,
                    invocation_attempt_id: execution.invocation_attempt.unwrap().id,
                    state: if cancelled {
                        "cancelled"
                    } else if failed {
                        "failed"
                    } else {
                        "succeeded"
                    }
                    .into(),
                    content: (!cancelled).then_some(content),
                    content_digest: (!cancelled).then_some(digest),
                    is_error: (!cancelled).then_some(failed),
                    result_presentation: None,
                    error: cancelled.then(|| json!({"reason":"aborted","phase":risk})),
                })
                .unwrap()
                .unwrap();
            cancel_parent(&service, &parent, &started, &job);
            // Reopening must use admitted evidence, not today's tool registry.
            let service = SystemService::open(_dir.path()).unwrap();
            let visible = service
                .read_session_turn_queue(&ReadSessionTurnQueue {
                    session_id: "queue".into(),
                    lookup_turn_id: Some("parent".into()),
                    request_id: None,
                })
                .unwrap()
                .lookup_regeneratable;
            let result = service.submit_session_turn(&retry_request("retry"));
            let allowed = matches!(
                risk,
                "read_only"
                    | "observation"
                    | "historical_web_fetch"
                    | "historical_weather"
                    | "before_dispatch"
            ) || (matches!(risk, "authorization" | "unchanged") && !failed);
            assert_eq!(visible, Some(allowed), "{risk} projection, failed={failed}");
            assert_eq!(result.is_ok(), allowed, "{risk}, failed={failed}");
            assert_eq!(
                service.get_session_turn("retry").unwrap().is_some(),
                allowed
            );
        }
    }
}

#[test]
fn queue_guidance_cancelled_before_a_safe_point_retains_the_question() {
    let (_dir, service, parent, started, job) = setup();
    let first = enqueue(&service, 0);
    let mut steer = action(&first, "steer", "guide_then_stop");
    steer.expected_turn_id = Some("parent".into());
    steer.expected_attempt_id = Some(started.attempt.id.clone());
    assert_eq!(
        service.mutate_session_turn_queue(&steer).unwrap().status,
        "applied"
    );
    cancel_parent(&service, &parent, &started, &job);
    let inputs = service
        .list_session_input_window("queue", None, Some(10), true)
        .unwrap();
    let question = inputs
        .iter()
        .find(|input| Some(&input.id) == first.id.as_ref())
        .expect("cancelled guidance must remain visible");
    assert_eq!(question.status, "cancelled");
    assert_eq!(question.content[0]["text"], "child_000");
    assert!(service
        .list_session_attempts(&ListSessionAttempts {
            turn_id: first.turn_id.unwrap()
        })
        .unwrap()
        .is_empty());
}

#[test]
fn queue_claim_after_target_settlement_cannot_consume_as_steering() {
    for _ in 0..12 {
        let (dir, service, parent, started, job) = setup();
        let first = enqueue(&service, 0);
        cancel_parent(&service, &parent, &started, &job);
        let barrier = Arc::new(Barrier::new(3));
        let root = dir.path().to_path_buf();
        let a = barrier.clone();
        let claim = std::thread::spawn(move || {
            let s = SystemService::open(root).unwrap();
            a.wait();
            claim_session_turn_job(&s, "claim_worker", 60_000).unwrap()
        });
        let root = dir.path().to_path_buf();
        let a = barrier.clone();
        let mut mutation = action(&first, "steer", "stale_steer");
        mutation.expected_turn_id = Some("parent".into());
        mutation.expected_attempt_id = Some(started.attempt.id);
        let steer = std::thread::spawn(move || {
            let s = SystemService::open(root).unwrap();
            a.wait();
            s.mutate_session_turn_queue(&mutation).unwrap()
        });
        barrier.wait();
        let _claimed = claim.join().unwrap();
        let receipt = steer.join().unwrap();
        assert!(matches!(
            receipt.status.as_str(),
            "target_changed" | "not_queued"
        ));
        assert!(service
            .list_session_turn_controls(&ListSessionTurnControls {
                session_id: "queue".into(),
                turn_id: None,
                attempt_id: None,
                kind: Some("steer".into()),
                status: None,
                limit: None
            })
            .unwrap()
            .is_empty());
        assert_eq!(
            service
                .get_session_turn(first.turn_id.as_ref().unwrap())
                .unwrap()
                .unwrap()
                .state,
            "queued"
        );
    }
}

#[test]
fn queue_recovery_blocks_dispatch_and_new_admissions_but_allows_removal() {
    let (_dir, service, parent, started, job) = setup();
    let first = enqueue(&service, 0);
    service
        .settle_session_turn(&SettleSessionTurn {
            session_id: "queue".into(),
            turn_id: "parent".into(),
            attempt_id: started.attempt.id,
            input_id: parent.admission.input_id,
            job_id: job.id,
            worker_id: "worker".into(),
            lease_token: job.lease_token.unwrap(),
            outcome: "recovery_required".into(),
            provider_invocation_id: None,
            assistant_message: None,
            provider_state: None,
            result: None,
            error: Some(json!({"type":"owner_lost"})),
            reason: Some("uncertain side effect".into()),
        })
        .unwrap();
    assert!(claim_session_turn_job(&service, "other", 60_000).is_none());
    let mut extra = enqueue_request_for_limit();
    extra.expected_turn_id = first.turn_id.clone();
    assert!(matches!(
        service.submit_session_turn(&extra),
        Err(SystemServiceError::Conflict(_))
    ));
    let snapshot = service
        .read_session_turn_queue(&ReadSessionTurnQueue {
            session_id: "queue".into(),
            lookup_turn_id: None,
            request_id: None,
        })
        .unwrap();
    assert_eq!(snapshot.current.unwrap().state, "recovery_required");
    assert_eq!(
        service
            .mutate_session_turn_queue(&action(&first, "remove", "recovery_remove"))
            .unwrap()
            .status,
        "applied"
    );
}

fn setup() -> (
    tempfile::TempDir,
    SystemService,
    SubmitSessionTurnReceipt,
    wanex_system_service::StartSessionTurnAttemptReceipt,
    SchedulerJobRecord,
) {
    setup_with_snapshot(None)
}

fn setup_with_snapshot(
    snapshot: Option<serde_json::Value>,
) -> (
    tempfile::TempDir,
    SystemService,
    SubmitSessionTurnReceipt,
    wanex_system_service::StartSessionTurnAttemptReceipt,
    SchedulerJobRecord,
) {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session(Some("queue"), None, None, None)
        .unwrap();
    let mut request = test_turn_request(TestTurn {
        session_id: "queue",
        input_id: "parent_input",
        turn_id: "parent",
        job_id: "parent_job",
        principal_id: "user",
        idempotency_key: "parent",
        text: "parent",
    });
    if let Some(snapshot) = snapshot {
        request.execution_binding["toolSnapshot"] = snapshot;
        refresh_execution_binding_digest(&mut request.execution_binding);
    }
    let parent = service.submit_session_turn(&request).unwrap();
    let job = claim_session_turn_job(&service, "worker", 60_000).unwrap();
    let started = start_test_turn(&service, &parent, &job, "worker");
    (dir, service, parent, started, job)
}
fn enqueue(service: &SystemService, index: usize) -> SubmitSessionTurn {
    let label = format!("child_{index:03}");
    let mut request = test_turn_request(TestTurn {
        session_id: "queue",
        input_id: &format!("input_{label}"),
        turn_id: &label,
        job_id: &format!("job_{label}"),
        principal_id: "user",
        idempotency_key: &label,
        text: &label,
    });
    request.intent = Some("follow_up".into());
    request.run_control_policy = Some("queue_after_current".into());
    request.expected_turn_id = Some("parent".into());
    service.submit_session_turn(&request).unwrap();
    request
}
fn action(request: &SubmitSessionTurn, kind: &str, id: &str) -> MutateSessionTurnQueue {
    MutateSessionTurnQueue {
        session_id: "queue".into(),
        turn_id: request.turn_id.clone().unwrap(),
        input_id: request.id.clone().unwrap(),
        job_id: request.job_id.clone().unwrap(),
        expected_revision: 1,
        request_id: id.into(),
        request_fingerprint: id.into(),
        action: kind.into(),
        text: None,
        expected_turn_id: None,
        expected_attempt_id: None,
    }
}
fn cancel_parent(
    service: &SystemService,
    parent: &SubmitSessionTurnReceipt,
    started: &wanex_system_service::StartSessionTurnAttemptReceipt,
    job: &SchedulerJobRecord,
) {
    service
        .request_session_turn_cancel(&RequestSessionTurnCancel {
            session_id: "queue".into(),
            turn_id: "parent".into(),
            input_id: parent.admission.input_id.clone(),
            job_id: job.id.clone(),
            reason: "stop current only".into(),
        })
        .unwrap();
    service
        .settle_session_turn(&SettleSessionTurn {
            session_id: "queue".into(),
            turn_id: "parent".into(),
            attempt_id: started.attempt.id.clone(),
            input_id: parent.admission.input_id.clone(),
            job_id: job.id.clone(),
            worker_id: "worker".into(),
            lease_token: job.lease_token.clone().unwrap(),
            outcome: "cancelled".into(),
            provider_invocation_id: None,
            assistant_message: None,
            provider_state: None,
            result: None,
            error: None,
            reason: Some("stop current only".into()),
        })
        .unwrap();
}

#[test]
fn queue_edit_is_versioned_idempotent_preserves_order_and_original_admission() {
    let (_dir, service, _parent, _started, _job) = setup();
    let first = enqueue(&service, 0);
    enqueue(&service, 1);
    let before = service
        .read_session_turn_queue(&ReadSessionTurnQueue {
            session_id: "queue".into(),
            lookup_turn_id: None,
            request_id: None,
        })
        .unwrap()
        .items;
    let mut edit = action(&first, "edit", "edit_1");
    edit.text = Some("revised".into());
    let receipt = service.mutate_session_turn_queue(&edit).unwrap();
    assert_eq!(receipt.status, "applied");
    assert_eq!(receipt.item.as_ref().unwrap().revision, 2);
    assert_eq!(
        serde_json::to_value(&receipt).unwrap(),
        serde_json::to_value(service.mutate_session_turn_queue(&edit).unwrap()).unwrap()
    );
    let after = service
        .read_session_turn_queue(&ReadSessionTurnQueue {
            session_id: "queue".into(),
            lookup_turn_id: None,
            request_id: None,
        })
        .unwrap()
        .items;
    assert_eq!(
        before.iter().map(|item| &item.turn.id).collect::<Vec<_>>(),
        after.iter().map(|item| &item.turn.id).collect::<Vec<_>>()
    );
    assert_eq!(
        before[0].turn.execution_binding,
        after[0].turn.execution_binding
    );
    assert_eq!(after[0].input.content[0]["text"], "revised");
    let replay = service.submit_session_turn(&first).unwrap();
    assert_eq!(replay.turn.id, after[0].turn.id);
    edit.request_id = "edit_stale".into();
    assert_eq!(
        service.mutate_session_turn_queue(&edit).unwrap().status,
        "revision_conflict"
    );
    edit.request_id = "edit_1".into();
    edit.text = Some("different".into());
    assert!(service.mutate_session_turn_queue(&edit).is_err());
}

#[test]
fn queue_steering_reuses_input_and_never_executes_the_queued_turn() {
    let (_dir, service, _parent, started, _job) = setup();
    let first = enqueue(&service, 0);
    enqueue(&service, 1);
    let mut steer = action(&first, "steer", "steer_1");
    steer.expected_turn_id = Some("parent".into());
    steer.expected_attempt_id = Some("wrong_attempt".into());
    assert_eq!(
        service.mutate_session_turn_queue(&steer).unwrap().status,
        "target_changed"
    );
    assert_eq!(
        service
            .read_session_turn_queue(&ReadSessionTurnQueue {
                session_id: "queue".into(),
                lookup_turn_id: None,
                request_id: None
            })
            .unwrap()
            .items
            .len(),
        2
    );
    steer.request_id = "steer_2".into();
    steer.expected_attempt_id = Some(started.attempt.id);
    assert_eq!(
        service.mutate_session_turn_queue(&steer).unwrap().status,
        "applied"
    );
    assert_eq!(
        service
            .get_session_turn(first.turn_id.as_ref().unwrap())
            .unwrap()
            .unwrap()
            .state,
        "cancelled"
    );
    let controls = service
        .list_session_turn_controls(&ListSessionTurnControls {
            session_id: "queue".into(),
            turn_id: Some("parent".into()),
            attempt_id: None,
            kind: Some("steer".into()),
            status: None,
            limit: None,
        })
        .unwrap();
    assert_eq!(controls.len(), 1);
    assert_eq!(controls[0].input_id, first.id);
    assert_eq!(
        service.mutate_session_turn_queue(&steer).unwrap().status,
        "applied"
    );
    assert_eq!(
        service
            .read_session_turn_queue(&ReadSessionTurnQueue {
                session_id: "queue".into(),
                lookup_turn_id: None,
                request_id: None
            })
            .unwrap()
            .items
            .len(),
        1
    );
}

#[test]
fn queue_capacity_is_atomic_and_stop_releases_fifo_only_after_settlement() {
    let (_dir, service, parent, started, job) = setup();
    for index in 0..32 {
        enqueue(&service, index);
    }
    assert!(claim_session_turn_job(&service, "other", 60_000).is_none());
    let mut excess = enqueue_request_for_limit();
    excess.expected_turn_id = Some("parent".into());
    assert!(matches!(
        service.submit_session_turn(&excess),
        Err(SystemServiceError::Conflict(_))
    ));
    service
        .request_session_turn_cancel(&RequestSessionTurnCancel {
            session_id: "queue".into(),
            turn_id: "parent".into(),
            input_id: parent.admission.input_id.clone(),
            job_id: job.id.clone(),
            reason: "stop".into(),
        })
        .unwrap();
    assert!(claim_session_turn_job(&service, "other", 60_000).is_none());
    cancel_parent(&service, &parent, &started, &job);
    assert_eq!(
        claim_session_turn_job(&service, "other", 60_000)
            .unwrap()
            .id,
        "job_child_000"
    );
}
fn enqueue_request_for_limit() -> SubmitSessionTurn {
    let mut value = test_turn_request(TestTurn {
        session_id: "queue",
        input_id: "excess",
        turn_id: "excess",
        job_id: "excess",
        principal_id: "user",
        idempotency_key: "excess",
        text: "excess",
    });
    value.intent = Some("follow_up".into());
    value.run_control_policy = Some("queue_after_current".into());
    value
}

#[test]
fn queue_remove_and_claim_race_have_exactly_one_winner() {
    for _ in 0..12 {
        let (dir, service, parent, started, job) = setup();
        let first = enqueue(&service, 0);
        cancel_parent(&service, &parent, &started, &job);
        let barrier = Arc::new(Barrier::new(3));
        let root = dir.path().to_path_buf();
        let a = barrier.clone();
        let claim = std::thread::spawn(move || {
            let s = SystemService::open(root).unwrap();
            a.wait();
            claim_session_turn_job(&s, "race_worker", 60_000)
        });
        let root = dir.path().to_path_buf();
        let a = barrier.clone();
        let request = action(&first, "remove", "race_remove");
        let remove = std::thread::spawn(move || {
            let s = SystemService::open(root).unwrap();
            a.wait();
            s.mutate_session_turn_queue(&request).unwrap()
        });
        barrier.wait();
        let claimed = claim.join().unwrap();
        let removed = remove.join().unwrap();
        assert_eq!(removed.status == "applied", claimed.is_none());
        if claimed.is_some() {
            assert_eq!(removed.status, "not_queued");
        }
    }
}

#[test]
fn queue_edit_preserves_attachments_and_cannot_steer_them() {
    let (_dir, service, _parent, started, _job) = setup();
    let mut input = enqueue_request_for_limit();
    input.expected_turn_id = Some("parent".into());
    input.content = json!([{"id":"prompt","type":"text","text":"before"},
        {"id":"image","type":"resource","resourceId":"image_fixture","kind":"image","sha256":"a".repeat(64),"sizeBytes":1}]);
    service.submit_session_turn(&input).unwrap();
    let mut edit = action(&input, "edit", "with_attachment");
    edit.text = Some("after".into());
    let edited = service
        .mutate_session_turn_queue(&edit)
        .unwrap()
        .item
        .unwrap();
    assert_eq!(edited.input.content[1], input.content[1]);
    assert_eq!(edited.input.content[0]["id"], "prompt");
    let mut steer = action(&input, "steer", "no_attachment_steering");
    steer.expected_revision = 2;
    steer.expected_turn_id = Some("parent".into());
    steer.expected_attempt_id = Some(started.attempt.id);
    assert_eq!(
        service.mutate_session_turn_queue(&steer).unwrap().status,
        "unsupported_content"
    );
    assert_eq!(
        service
            .get_session_turn(input.turn_id.as_ref().unwrap())
            .unwrap()
            .unwrap()
            .state,
        "queued"
    );
}

#[test]
fn queue_receipts_survive_restart_and_are_session_scoped() {
    let (dir, service, _parent, _started, _job) = setup();
    let first = enqueue(&service, 0);
    let remove = action(&first, "remove", "remove_once");
    assert_eq!(
        service.mutate_session_turn_queue(&remove).unwrap().status,
        "applied"
    );
    drop(service);
    let service = SystemService::open(dir.path()).unwrap();
    let read = service
        .read_session_turn_queue(&ReadSessionTurnQueue {
            session_id: "queue".into(),
            lookup_turn_id: first.turn_id.clone(),
            request_id: Some("remove_once".into()),
        })
        .unwrap();
    assert_eq!(read.receipt.unwrap()["value"]["status"], "applied");
    assert_eq!(read.lookup.unwrap().turn.state, "cancelled");
    assert_eq!(
        service.mutate_session_turn_queue(&remove).unwrap().status,
        "applied"
    );
    service
        .create_session(Some("other"), None, None, None)
        .unwrap();
    let other = service
        .read_session_turn_queue(&ReadSessionTurnQueue {
            session_id: "other".into(),
            lookup_turn_id: first.turn_id,
            request_id: Some("remove_once".into()),
        })
        .unwrap();
    assert!(other.lookup.is_none() && other.receipt.is_none());
}

#[test]
fn queue_edit_and_claim_race_preserves_the_winning_content() {
    for _ in 0..12 {
        let (dir, service, parent, started, job) = setup();
        let first = enqueue(&service, 0);
        cancel_parent(&service, &parent, &started, &job);
        let barrier = Arc::new(Barrier::new(3));
        let root = dir.path().to_path_buf();
        let a = barrier.clone();
        let claim = std::thread::spawn(move || {
            let s = SystemService::open(root).unwrap();
            a.wait();
            claim_session_turn_job(&s, "race_worker", 60_000).unwrap()
        });
        let root = dir.path().to_path_buf();
        let a = barrier.clone();
        let mut request = action(&first, "edit", "race_edit");
        request.text = Some("edited before claim".into());
        let edit = std::thread::spawn(move || {
            let s = SystemService::open(root).unwrap();
            a.wait();
            s.mutate_session_turn_queue(&request).unwrap()
        });
        barrier.wait();
        let _claimed = claim.join().unwrap();
        let edited = edit.join().unwrap();
        assert!(matches!(edited.status.as_str(), "applied" | "not_queued"));
        let read = service
            .read_session_turn_queue(&ReadSessionTurnQueue {
                session_id: "queue".into(),
                lookup_turn_id: first.turn_id,
                request_id: None,
            })
            .unwrap();
        let item = read.lookup.unwrap();
        assert!(!item.mutable);
        assert_eq!(
            item.input.content[0]["text"],
            if edited.status == "applied" {
                "edited before claim"
            } else {
                "child_000"
            }
        );
    }
}

#[test]
fn queue_capacity_contenders_admit_exactly_one_and_validate_action_payloads() {
    let (dir, service, _parent, _started, _job) = setup();
    for i in 0..31 {
        enqueue(&service, i);
    }
    let barrier = Arc::new(Barrier::new(3));
    let mut threads = Vec::new();
    for index in 0..2 {
        let root = dir.path().to_path_buf();
        let a = barrier.clone();
        threads.push(std::thread::spawn(move || {
            let service = SystemService::open(root).unwrap();
            let mut input = enqueue_request_for_limit();
            input.id = Some(format!("last_input_{index}"));
            input.turn_id = Some(format!("last_turn_{index}"));
            input.job_id = Some(format!("last_job_{index}"));
            input.idempotency_key = format!("last_key_{index}");
            input.expected_turn_id = Some("parent".into());
            a.wait();
            service.submit_session_turn(&input)
        }));
    }
    barrier.wait();
    let results = threads
        .into_iter()
        .map(|thread| thread.join().unwrap())
        .collect::<Vec<_>>();
    assert_eq!(results.iter().filter(|result| result.is_ok()).count(), 1);
    assert!(results
        .iter()
        .any(|result| matches!(result, Err(SystemServiceError::Conflict(_)))));
    let item = enqueue_request_for_limit();
    let mut invalid = action(&item, "remove", "invalid");
    invalid.expected_turn_id = Some("parent".into());
    assert!(matches!(
        service.mutate_session_turn_queue(&invalid),
        Err(SystemServiceError::InvalidInput(_))
    ));
}
