use super::support::{
    begin_test_provider_invocation, claim_session_turn_job, refresh_execution_binding_digest,
    sha256_json, start_test_turn, test_execution_binding, tool_json_content,
};
use serde_json::json;
use wanex_system_service::{
    AdmitTeamMessage, BeginProviderInvocation, BeginToolExecution, ClaimJob,
    MaterializeTeamDelivery, ProjectTeamDeliveryOutcome, PutTeamConversation, PutTeamParticipant,
    RouteTeamDelivery, RouteTeamMessage, SchedulerJobKind, SettleSessionTurn, SystemService,
    TeamTarget,
};

pub(super) struct TeamDeliveryTestFixture {
    pub(super) conversation_id: String,
    pub(super) participant_id: String,
    pub(super) participant_principal_id: String,
    pub(super) session_id: String,
    pub(super) message_id: String,
    pub(super) delivery_id: String,
    pub(super) dispatch_job_id: String,
    pub(super) round_id: String,
}

pub(super) fn create_team_delivery_fixture(
    service: &SystemService,
    suffix: &str,
) -> TeamDeliveryTestFixture {
    let conversation_id = format!("team_materialization_{suffix}");
    let user_id = format!("team_materialization_user_{suffix}");
    let participant_id = format!("team_materialization_agent_{suffix}");
    let participant_principal_id = format!("team_agent_principal_{suffix}");
    let session_id = format!("ses_team_materialization_{suffix}");
    let message_id = format!("team_materialization_message_{suffix}");
    let delivery_id = format!("team_delivery_{suffix}");
    let conversation = service
        .put_team_conversation(&PutTeamConversation {
            id: Some(conversation_id.clone()),
            principal_id: format!("team_owner_{suffix}"),
            title: None,
            mode: Some("hybrid".to_string()),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    let user = service
        .put_team_participant(&PutTeamParticipant {
            id: Some(user_id),
            conversation_id: conversation.id.clone(),
            principal_id: format!("team_user_principal_{suffix}"),
            kind: "user".to_string(),
            display_name: None,
            role: None,
            agent_session_id: None,
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    service
        .create_session(Some(&session_id), None, Some("agent"), None)
        .unwrap();
    let agent = service
        .put_team_participant(&PutTeamParticipant {
            id: Some(participant_id.clone()),
            conversation_id: conversation.id.clone(),
            principal_id: participant_principal_id.clone(),
            kind: "agent".to_string(),
            display_name: None,
            role: None,
            agent_session_id: Some(session_id.clone()),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    let message = service
        .admit_team_message(&AdmitTeamMessage {
            id: Some(message_id.clone()),
            conversation_id: conversation.id,
            author_participant_id: user.id,
            parent_message_id: None,
            kind: Some("message".to_string()),
            targets: vec![TeamTarget {
                kind: "participant".to_string(),
                participant_id: Some(agent.id.clone()),
            }],
            content: json!([{
                "type": "text",
                "id": format!("part_team_materialization_{suffix}"),
                "text": format!("Materialize delivery {suffix}")
            }]),
            metadata: None,
            idempotency_key: format!("team-materialization-message-{suffix}"),
        })
        .unwrap();
    let routed = service
        .route_team_message(&RouteTeamMessage {
            id: Some(format!("team_materialization_route_{suffix}")),
            message_id: message.id.clone(),
            expected_revision: 1,
            expected_lead_participant_id: None,
            mode: "hybrid".to_string(),
            outcome: "deliver".to_string(),
            actor_principal_id: format!("team_owner_{suffix}"),
            reason: "Materialization test".to_string(),
            metadata: None,
            idempotency_key: format!("team-materialization-route-{suffix}"),
            deliveries: vec![RouteTeamDelivery {
                id: Some(delivery_id.clone()),
                target_participant_id: agent.id,
                role: "speaker".to_string(),
                trigger: "direct".to_string(),
                budget_grant_id: None,
            }],
        })
        .unwrap();
    TeamDeliveryTestFixture {
        conversation_id,
        participant_id,
        participant_principal_id,
        session_id,
        message_id,
        delivery_id,
        dispatch_job_id: routed.dispatch_jobs[0].id.clone(),
        round_id: routed.round.unwrap().id,
    }
}

pub(super) fn create_multi_delivery_round_fixture(
    service: &SystemService,
    suffix: &str,
    participant_count: usize,
) -> Vec<TeamDeliveryTestFixture> {
    let conversation_id = format!("team_multi_{suffix}");
    let conversation = service
        .put_team_conversation(&PutTeamConversation {
            id: Some(conversation_id.clone()),
            principal_id: format!("team_multi_owner_{suffix}"),
            title: None,
            mode: Some("peer".to_string()),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    let user = service
        .put_team_participant(&PutTeamParticipant {
            id: Some(format!("team_multi_user_{suffix}")),
            conversation_id: conversation.id.clone(),
            principal_id: format!("team_multi_user_principal_{suffix}"),
            kind: "user".to_string(),
            display_name: None,
            role: None,
            agent_session_id: None,
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    let mut agents = Vec::new();
    for index in 0..participant_count {
        let session_id = format!("ses_team_multi_{suffix}_{index}");
        service
            .create_session(Some(&session_id), None, Some("agent"), None)
            .unwrap();
        let participant_id = format!("team_multi_agent_{suffix}_{index}");
        let principal_id = format!("team_multi_agent_principal_{suffix}_{index}");
        let participant = service
            .put_team_participant(&PutTeamParticipant {
                id: Some(participant_id),
                conversation_id: conversation.id.clone(),
                principal_id: principal_id.clone(),
                kind: "agent".to_string(),
                display_name: None,
                role: None,
                agent_session_id: Some(session_id.clone()),
                metadata: None,
                idempotency_key: None,
            })
            .unwrap();
        agents.push((participant, principal_id, session_id));
    }
    let message = service
        .admit_team_message(&AdmitTeamMessage {
            id: Some(format!("team_multi_message_{suffix}")),
            conversation_id: conversation.id.clone(),
            author_participant_id: user.id,
            parent_message_id: None,
            kind: None,
            targets: vec![TeamTarget {
                kind: "all".to_string(),
                participant_id: None,
            }],
            content: json!([{
                "type": "text",
                "id": format!("part_team_multi_{suffix}"),
                "text": "Give every selected participant one opportunity."
            }]),
            metadata: None,
            idempotency_key: format!("team-multi-message-{suffix}"),
        })
        .unwrap();
    let routed = service
        .route_team_message(&RouteTeamMessage {
            id: Some(format!("team_multi_route_{suffix}")),
            message_id: message.id.clone(),
            expected_revision: 1,
            expected_lead_participant_id: None,
            mode: "peer".to_string(),
            outcome: "deliver".to_string(),
            actor_principal_id: format!("team_multi_owner_{suffix}"),
            reason: "Finite peer fan-out".to_string(),
            metadata: None,
            idempotency_key: format!("team-multi-route-{suffix}"),
            deliveries: agents
                .iter()
                .enumerate()
                .map(|(index, (participant, _, _))| RouteTeamDelivery {
                    id: Some(format!("team_multi_delivery_{suffix}_{index}")),
                    target_participant_id: participant.id.clone(),
                    role: "speaker".to_string(),
                    trigger: "round".to_string(),
                    budget_grant_id: None,
                })
                .collect(),
        })
        .unwrap();
    let round_id = routed.round.unwrap().id;
    routed
        .deliveries
        .into_iter()
        .map(|delivery| {
            let (_, principal_id, session_id) = agents
                .iter()
                .find(|(participant, _, _)| participant.id == delivery.target_participant_id)
                .unwrap();
            TeamDeliveryTestFixture {
                conversation_id: conversation_id.clone(),
                participant_id: delivery.target_participant_id,
                participant_principal_id: principal_id.clone(),
                session_id: session_id.clone(),
                message_id: message.id.clone(),
                delivery_id: delivery.id,
                dispatch_job_id: delivery.dispatch_job_id,
                round_id: round_id.clone(),
            }
        })
        .collect()
}

pub(super) fn materialize_team_delivery_fixture(
    service: &SystemService,
    fixture: &TeamDeliveryTestFixture,
    suffix: &str,
) -> wanex_system_service::MaterializeTeamDeliveryReceipt {
    materialize_team_delivery_fixture_with_binding(
        service,
        fixture,
        suffix,
        test_execution_binding(suffix),
    )
}

pub(super) fn materialize_team_delivery_fixture_with_pass(
    service: &SystemService,
    fixture: &TeamDeliveryTestFixture,
    suffix: &str,
) -> wanex_system_service::MaterializeTeamDeliveryReceipt {
    let mut binding = test_execution_binding(suffix);
    binding["toolSnapshot"] = json!({
        "tools": [{
            "descriptor": team_pass_tool_descriptor(&fixture.delivery_id),
            "runtimeBinding": team_pass_runtime_binding(&fixture.delivery_id)
        }]
    });
    refresh_execution_binding_digest(&mut binding);
    materialize_team_delivery_fixture_with_binding(service, fixture, suffix, binding)
}

pub(super) fn materialize_team_delivery_fixture_with_binding(
    service: &SystemService,
    fixture: &TeamDeliveryTestFixture,
    suffix: &str,
    execution_binding: serde_json::Value,
) -> wanex_system_service::MaterializeTeamDeliveryReceipt {
    let worker_id = format!("team_materializer_{suffix}");
    let claimed = service
        .claim_job(&ClaimJob {
            worker_id: worker_id.clone(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::TeamDelivery]),
            queues: None,
        })
        .unwrap()
        .expect("Team delivery materialization job must be claimable");
    assert_eq!(claimed.id, fixture.dispatch_job_id);
    service
        .materialize_team_delivery(&MaterializeTeamDelivery {
            delivery_id: fixture.delivery_id.clone(),
            dispatch_job_id: fixture.dispatch_job_id.clone(),
            worker_id,
            lease_token: claimed.lease_token.unwrap(),
            execution_binding,
            max_steps: Some(8),
            child_priority: Some(2),
        })
        .unwrap()
}

pub(super) fn settle_and_project_team_delivery_success(
    service: &SystemService,
    fixture: &TeamDeliveryTestFixture,
    materialized: &wanex_system_service::MaterializeTeamDeliveryReceipt,
    suffix: &str,
) {
    let child_worker = format!("team_round_child_{suffix}");
    let child_job = claim_session_turn_job(service, &child_worker, 60_000).unwrap();
    let started = start_test_turn(service, &materialized.submission, &child_job, &child_worker);
    let invocation = begin_test_provider_invocation(
        service,
        &materialized.submission,
        &started,
        &child_job,
        &child_worker,
    );
    service
        .settle_session_turn(&SettleSessionTurn {
            session_id: fixture.session_id.clone(),
            turn_id: materialized.submission.turn.id.clone(),
            attempt_id: started.attempt.id,
            input_id: materialized.submission.admission.input_id.clone(),
            job_id: child_job.id,
            worker_id: child_worker,
            lease_token: child_job.lease_token.unwrap(),
            outcome: "succeeded".to_string(),
            provider_invocation_id: Some(invocation.id),
            assistant_message: Some(json!([{
                "type": "text",
                "id": format!("part_team_round_reply_{suffix}"),
                "text": "Participant response."
            }])),
            provider_state: None,
            result: Some(json!({ "steps": 1 })),
            error: None,
            reason: None,
        })
        .unwrap();
    let outcome_worker = format!("team_round_outcome_{suffix}");
    let outcome_job = service
        .claim_job(&ClaimJob {
            worker_id: outcome_worker.clone(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::TeamDeliveryOutcome]),
            queues: None,
        })
        .unwrap()
        .unwrap();
    service
        .project_team_delivery_outcome(&ProjectTeamDeliveryOutcome {
            delivery_id: fixture.delivery_id.clone(),
            outcome_job_id: outcome_job.id,
            worker_id: outcome_worker,
            lease_token: outcome_job.lease_token.unwrap(),
        })
        .unwrap();
}

pub(super) fn assert_team_round_result(
    service: &SystemService,
    fixture: &TeamDeliveryTestFixture,
    outcome: &str,
    responded: i64,
    passed: i64,
    failed: i64,
    cancelled: i64,
) {
    let round = service
        .get_team_discussion_round(&fixture.round_id)
        .unwrap()
        .unwrap();
    assert_eq!(round.state, "closed");
    assert_eq!(round.outcome.as_deref(), Some(outcome));
    assert_eq!(
        round.result,
        Some(wanex_system_service::TeamDiscussionRoundResult {
            expected: responded + passed + failed + cancelled,
            responded,
            passed,
            failed,
            cancelled,
        })
    );
}

fn team_pass_tool_descriptor(delivery_id: &str) -> serde_json::Value {
    json!({
        "name": "team_pass",
        "description": "Decline this Team delivery when no useful reply should be added.",
        "inputSchema": {
            "type": "object",
            "additionalProperties": false,
            "required": ["deliveryId"],
            "properties": {
                "deliveryId": { "type": "string", "const": delivery_id },
                "reason": { "type": "string", "minLength": 1, "maxLength": 1024 }
            }
        },
        "risk": "read_only",
        "idempotent": true,
        "concurrency": "parallel_safe",
        "resultMode": "immediate",
        "annotations": {
            "readOnlyHint": true,
            "idempotentHint": true,
            "openWorldHint": false
        }
    })
}

fn team_pass_runtime_binding(delivery_id: &str) -> serde_json::Value {
    json!({
        "implementationId": "wanex.team.tool.pass",
        "implementationRevision": "1",
        "configurationDigest": sha256_json(&json!({ "deliveryId": delivery_id }))
    })
}

fn team_pass_execution_descriptor(delivery_id: &str) -> serde_json::Value {
    let mut descriptor = team_pass_tool_descriptor(delivery_id);
    descriptor["runtimeBinding"] = team_pass_runtime_binding(delivery_id);
    descriptor
}

pub(super) fn settle_team_child_with_pass_tools(
    service: &SystemService,
    fixture: &TeamDeliveryTestFixture,
    materialized: &wanex_system_service::MaterializeTeamDeliveryReceipt,
    suffix: &str,
    pass_count: usize,
    forge_first_result: bool,
) -> Vec<wanex_system_service::ToolExecutionRecord> {
    let worker_id = format!("team_pass_worker_{suffix}");
    let child_job = claim_session_turn_job(service, &worker_id, 60_000).unwrap();
    let started = start_test_turn(service, &materialized.submission, &child_job, &worker_id);
    let first_provider = begin_test_provider_invocation(
        service,
        &materialized.submission,
        &started,
        &child_job,
        &worker_id,
    );
    let calls = (0..pass_count)
        .map(|index| {
            json!({
                "type": "tool_call",
                "id": format!("part_team_pass_{suffix}_{index}"),
                "toolCallId": format!("call_team_pass_{suffix}_{index}"),
                "toolName": "team_pass",
                "input": {
                    "deliveryId": fixture.delivery_id,
                    "reason": format!("No contribution {index}")
                }
            })
        })
        .collect::<Vec<_>>();
    let source = service
        .finish_provider_invocation(&wanex_system_service::FinishProviderInvocation {
            session_id: fixture.session_id.clone(),
            turn_id: materialized.submission.turn.id.clone(),
            attempt_id: started.attempt.id.clone(),
            input_id: materialized.submission.admission.input_id.clone(),
            job_id: child_job.id.clone(),
            worker_id: worker_id.clone(),
            lease_token: child_job.lease_token.clone().unwrap(),
            invocation_id: first_provider.id,
            outcome: "succeeded".to_string(),
            assistant_message: Some(serde_json::Value::Array(calls)),
            provider_state: None,
            provider_request_id: None,
            error: None,
        })
        .unwrap()
        .unwrap()
        .assistant_message
        .unwrap();
    let mut executions = Vec::new();
    for index in 0..pass_count {
        let tool_call_id = format!("call_team_pass_{suffix}_{index}");
        let input = json!({
            "deliveryId": fixture.delivery_id,
            "reason": format!("No contribution {index}")
        });
        let begun = service
            .begin_tool_execution(&BeginToolExecution {
                session_id: fixture.session_id.clone(),
                turn_id: materialized.submission.turn.id.clone(),
                attempt_id: started.attempt.id.clone(),
                input_id: materialized.submission.admission.input_id.clone(),
                source_message_id: source.id.clone(),
                job_id: child_job.id.clone(),
                worker_id: worker_id.clone(),
                lease_token: child_job.lease_token.clone().unwrap(),
                principal_id: fixture.participant_principal_id.clone(),
                tool_call_id,
                tool_name: "team_pass".to_string(),
                input: input.clone(),
                descriptor: team_pass_execution_descriptor(&fixture.delivery_id),
                permission: json!({ "status": "allow", "reason": "Team pass test" }),
                call_presentation: None,
                state: "running".to_string(),
                idempotency_key: format!("team-pass:{suffix}:{index}"),
            })
            .unwrap();
        let attempt = begun.invocation_attempt.unwrap();
        let result = if forge_first_result && index == 0 {
            json!({
                "kind": "team.pass",
                "deliveryId": "team_delivery_forged",
                "reason": format!("No contribution {index}")
            })
        } else {
            json!({
                "kind": "team.pass",
                "deliveryId": fixture.delivery_id,
                "reason": format!("No contribution {index}")
            })
        };
        let (content, content_digest) = tool_json_content(result);
        let execution = service
            .finish_tool_execution(&wanex_system_service::FinishToolExecution {
                session_id: fixture.session_id.clone(),
                turn_id: materialized.submission.turn.id.clone(),
                session_attempt_id: started.attempt.id.clone(),
                input_id: materialized.submission.admission.input_id.clone(),
                job_id: child_job.id.clone(),
                worker_id: worker_id.clone(),
                lease_token: child_job.lease_token.clone().unwrap(),
                execution_id: begun.execution.id,
                invocation_attempt_id: attempt.id,
                state: "succeeded".to_string(),
                content: Some(content),
                content_digest: Some(content_digest),
                is_error: Some(false),
                result_presentation: None,
                error: None,
            })
            .unwrap()
            .unwrap();
        executions.push(execution);
    }
    let final_provider = service
        .begin_provider_invocation(&BeginProviderInvocation {
            input_resources: vec![],
            id: None,
            session_id: fixture.session_id.clone(),
            turn_id: materialized.submission.turn.id.clone(),
            attempt_id: started.attempt.id.clone(),
            input_id: materialized.submission.admission.input_id.clone(),
            job_id: child_job.id.clone(),
            worker_id: worker_id.clone(),
            lease_token: child_job.lease_token.clone().unwrap(),
            step: 2,
            invocation_number: 1,
            request_digest: sha256_json(&json!({ "step": 2, "suffix": suffix })),
        })
        .unwrap();
    service
        .settle_session_turn(&SettleSessionTurn {
            session_id: fixture.session_id.clone(),
            turn_id: materialized.submission.turn.id.clone(),
            attempt_id: started.attempt.id,
            input_id: materialized.submission.admission.input_id.clone(),
            job_id: child_job.id,
            worker_id,
            lease_token: child_job.lease_token.unwrap(),
            outcome: "succeeded".to_string(),
            provider_invocation_id: Some(final_provider.id),
            assistant_message: Some(json!([{
                "type": "text",
                "id": format!("part_team_pass_final_{suffix}"),
                "text": "Pass recorded."
            }])),
            provider_state: None,
            result: Some(json!({ "steps": 2 })),
            error: None,
            reason: None,
        })
        .unwrap();
    executions
}
