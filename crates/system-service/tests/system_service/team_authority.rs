use super::{
    support::{
        begin_test_provider_invocation, claim_session_turn_job, prepare_delegated_task_settlement,
        sha256_json, start_test_turn, test_execution_binding,
    },
    team_support::{materialize_team_delivery_fixture_with_binding, TeamDeliveryTestFixture},
};
use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::{
    AdmitTeamMessage, BeginProviderInvocation, BeginToolExecution, ListSessionTurns,
    ListTeamDeliveries, ListTeamMessages, PutTeamConversation, PutTeamParticipant, QueryEvents,
    RequestSessionTurnCancel, RouteTeamDelivery, RouteTeamMessage, SetTeamConversationLead,
    SettleSessionTurn, StartSessionTurnAttempt, SystemService, SystemServiceError, TeamTarget,
    ToolResultContentPart, UpdateTeamConversationState, UpdateTeamParticipantState,
};

#[test]
fn enforces_durable_team_lead_authority_with_atomic_compare_and_set() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let conversation = service
        .put_team_conversation(&PutTeamConversation {
            id: Some("team_lead_authority".to_string()),
            principal_id: "team_lead_owner".to_string(),
            title: Some("Lead authority".to_string()),
            mode: Some("orchestrated".to_string()),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    assert!(conversation.lead_participant_id.is_none());

    let user = service
        .put_team_participant(&PutTeamParticipant {
            id: Some("team_lead_user".to_string()),
            conversation_id: conversation.id.clone(),
            principal_id: "team_lead_user_principal".to_string(),
            kind: "user".to_string(),
            display_name: None,
            role: None,
            agent_session_id: None,
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    service
        .create_session(Some("ses_team_lead_a"), None, Some("agent"), None)
        .unwrap();
    let agent_a = service
        .put_team_participant(&PutTeamParticipant {
            id: Some("team_lead_agent_a".to_string()),
            conversation_id: conversation.id.clone(),
            principal_id: "team_lead_agent_a_principal".to_string(),
            kind: "agent".to_string(),
            display_name: Some("Agent A".to_string()),
            role: Some("reviewer".to_string()),
            agent_session_id: Some("ses_team_lead_a".to_string()),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    service
        .create_session(Some("ses_team_lead_b"), None, Some("agent"), None)
        .unwrap();
    let agent_b = service
        .put_team_participant(&PutTeamParticipant {
            id: Some("team_lead_agent_b".to_string()),
            conversation_id: conversation.id.clone(),
            principal_id: "team_lead_agent_b_principal".to_string(),
            kind: "agent".to_string(),
            display_name: Some("Agent B".to_string()),
            role: Some("implementer".to_string()),
            agent_session_id: Some("ses_team_lead_b".to_string()),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();

    let assign_a = SetTeamConversationLead {
        conversation_id: conversation.id.clone(),
        expected_lead_participant_id: None,
        lead_participant_id: Some(agent_a.id.clone()),
    };
    let assigned_a = service.set_team_conversation_lead(&assign_a).unwrap();
    assert_eq!(
        assigned_a.lead_participant_id.as_deref(),
        Some(agent_a.id.as_str())
    );
    assert_eq!(
        service.set_team_conversation_lead(&assign_a).unwrap(),
        assigned_a
    );

    let stale_reassignment = service
        .set_team_conversation_lead(&SetTeamConversationLead {
            conversation_id: conversation.id.clone(),
            expected_lead_participant_id: None,
            lead_participant_id: Some(agent_b.id.clone()),
        })
        .unwrap_err();
    assert!(matches!(
        stale_reassignment,
        SystemServiceError::Conflict(_)
    ));

    let assigned_b = service
        .set_team_conversation_lead(&SetTeamConversationLead {
            conversation_id: conversation.id.clone(),
            expected_lead_participant_id: Some(agent_a.id.clone()),
            lead_participant_id: Some(agent_b.id.clone()),
        })
        .unwrap();
    assert_eq!(
        assigned_b.lead_participant_id.as_deref(),
        Some(agent_b.id.as_str())
    );
    for state in ["muted", "left"] {
        let error = service
            .update_team_participant_state(&UpdateTeamParticipantState {
                participant_id: agent_b.id.clone(),
                state: state.to_string(),
            })
            .unwrap_err();
        assert!(matches!(error, SystemServiceError::Conflict(_)));
    }

    let cleared = service
        .set_team_conversation_lead(&SetTeamConversationLead {
            conversation_id: conversation.id.clone(),
            expected_lead_participant_id: Some(agent_b.id.clone()),
            lead_participant_id: None,
        })
        .unwrap();
    assert!(cleared.lead_participant_id.is_none());
    assert_eq!(
        service
            .update_team_participant_state(&UpdateTeamParticipantState {
                participant_id: agent_b.id.clone(),
                state: "muted".to_string(),
            })
            .unwrap()
            .state,
        "muted"
    );

    let non_agent = service
        .set_team_conversation_lead(&SetTeamConversationLead {
            conversation_id: conversation.id.clone(),
            expected_lead_participant_id: None,
            lead_participant_id: Some(user.id),
        })
        .unwrap_err();
    assert!(matches!(non_agent, SystemServiceError::Invariant(_)));
    let inactive_agent = service
        .set_team_conversation_lead(&SetTeamConversationLead {
            conversation_id: conversation.id.clone(),
            expected_lead_participant_id: None,
            lead_participant_id: Some(agent_b.id.clone()),
        })
        .unwrap_err();
    assert!(matches!(inactive_agent, SystemServiceError::Invariant(_)));

    let foreign_conversation = service
        .put_team_conversation(&PutTeamConversation {
            id: Some("team_lead_foreign".to_string()),
            principal_id: "team_lead_owner".to_string(),
            title: None,
            mode: Some("orchestrated".to_string()),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    service
        .create_session(Some("ses_team_lead_foreign"), None, Some("agent"), None)
        .unwrap();
    let foreign_agent = service
        .put_team_participant(&PutTeamParticipant {
            id: Some("team_lead_foreign_agent".to_string()),
            conversation_id: foreign_conversation.id,
            principal_id: "team_lead_foreign_agent_principal".to_string(),
            kind: "agent".to_string(),
            display_name: None,
            role: None,
            agent_session_id: Some("ses_team_lead_foreign".to_string()),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    let foreign_lead = service
        .set_team_conversation_lead(&SetTeamConversationLead {
            conversation_id: conversation.id.clone(),
            expected_lead_participant_id: None,
            lead_participant_id: Some(foreign_agent.id.clone()),
        })
        .unwrap_err();
    assert!(matches!(foreign_lead, SystemServiceError::Invariant(_)));

    let peer = service
        .put_team_conversation(&PutTeamConversation {
            id: Some("team_lead_peer".to_string()),
            principal_id: "team_lead_owner".to_string(),
            title: None,
            mode: Some("peer".to_string()),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    let peer_lead = service
        .set_team_conversation_lead(&SetTeamConversationLead {
            conversation_id: peer.id,
            expected_lead_participant_id: None,
            lead_participant_id: Some(foreign_agent.id),
        })
        .unwrap_err();
    assert!(matches!(peer_lead, SystemServiceError::Invariant(_)));

    service
        .set_team_conversation_lead(&SetTeamConversationLead {
            conversation_id: conversation.id.clone(),
            expected_lead_participant_id: None,
            lead_participant_id: Some(agent_a.id.clone()),
        })
        .unwrap();
    let lead_events = service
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
        .unwrap()
        .into_iter()
        .filter(|event| {
            event.event_type == "team.conversation.lead_updated"
                && event.payload["conversationId"] == conversation.id
        })
        .collect::<Vec<_>>();
    assert_eq!(lead_events.len(), 4);
    assert_eq!(
        lead_events.last().unwrap().payload["toLeadParticipantId"],
        agent_a.id
    );

    drop(service);
    let reopened = SystemService::open(dir.path()).unwrap();
    assert_eq!(
        reopened
            .get_team_conversation(&conversation.id)
            .unwrap()
            .unwrap()
            .lead_participant_id
            .as_deref(),
        Some(agent_a.id.as_str())
    );
    reopened
        .update_team_conversation_state(&UpdateTeamConversationState {
            conversation_id: conversation.id.clone(),
            state: "closed".to_string(),
        })
        .unwrap();
    let terminal_mutation = reopened
        .set_team_conversation_lead(&SetTeamConversationLead {
            conversation_id: conversation.id,
            expected_lead_participant_id: Some(agent_a.id),
            lead_participant_id: None,
        })
        .unwrap_err();
    assert!(matches!(
        terminal_mutation,
        SystemServiceError::Invariant(_)
    ));
}

#[test]
fn enforces_fenced_orchestrated_direct_routing_policy() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let conversation = service
        .put_team_conversation(&PutTeamConversation {
            id: Some("team_orchestrated_route".to_string()),
            principal_id: "team_orchestrated_owner".to_string(),
            title: None,
            mode: Some("orchestrated".to_string()),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    let user = service
        .put_team_participant(&PutTeamParticipant {
            id: Some("team_orchestrated_user".to_string()),
            conversation_id: conversation.id.clone(),
            principal_id: "team_orchestrated_user_principal".to_string(),
            kind: "user".to_string(),
            display_name: None,
            role: None,
            agent_session_id: None,
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    service
        .create_session(
            Some("ses_team_orchestrated_lead"),
            None,
            Some("agent"),
            None,
        )
        .unwrap();
    let lead = service
        .put_team_participant(&PutTeamParticipant {
            id: Some("team_orchestrated_lead".to_string()),
            conversation_id: conversation.id.clone(),
            principal_id: "team_orchestrated_lead_principal".to_string(),
            kind: "agent".to_string(),
            display_name: None,
            role: None,
            agent_session_id: Some("ses_team_orchestrated_lead".to_string()),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    service
        .create_session(
            Some("ses_team_orchestrated_direct"),
            None,
            Some("agent"),
            None,
        )
        .unwrap();
    let direct = service
        .put_team_participant(&PutTeamParticipant {
            id: Some("team_orchestrated_direct".to_string()),
            conversation_id: conversation.id.clone(),
            principal_id: "team_orchestrated_direct_principal".to_string(),
            kind: "agent".to_string(),
            display_name: None,
            role: None,
            agent_session_id: Some("ses_team_orchestrated_direct".to_string()),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();

    let default_message = service
        .admit_team_message(&AdmitTeamMessage {
            id: Some("team_orchestrated_default_message".to_string()),
            conversation_id: conversation.id.clone(),
            author_participant_id: user.id.clone(),
            parent_message_id: None,
            kind: None,
            targets: vec![],
            content: json!([{ "type": "text", "id": "part_orchestrated_default", "text": "Plan this." }]),
            metadata: None,
            idempotency_key: "team-orchestrated-default-message".to_string(),
        })
        .unwrap();
    let missing_lead = service
        .route_team_message(&RouteTeamMessage {
            id: Some("team_orchestrated_missing_lead_route".to_string()),
            message_id: default_message.id.clone(),
            expected_revision: 1,
            expected_lead_participant_id: None,
            mode: "orchestrated".to_string(),
            outcome: "deliver".to_string(),
            actor_principal_id: user.principal_id.clone(),
            reason: "Orchestrated lead route".to_string(),
            metadata: None,
            idempotency_key: "team-orchestrated-missing-lead-route".to_string(),
            deliveries: vec![RouteTeamDelivery {
                id: None,
                target_participant_id: lead.id.clone(),
                role: "speaker".to_string(),
                trigger: "lead".to_string(),
                budget_grant_id: None,
            }],
        })
        .unwrap_err();
    assert!(matches!(missing_lead, SystemServiceError::Invariant(_)));

    service
        .set_team_conversation_lead(&SetTeamConversationLead {
            conversation_id: conversation.id.clone(),
            expected_lead_participant_id: None,
            lead_participant_id: Some(lead.id.clone()),
        })
        .unwrap();
    let default_route = service
        .route_team_message(&RouteTeamMessage {
            id: Some("team_orchestrated_default_route".to_string()),
            message_id: default_message.id,
            expected_revision: 1,
            expected_lead_participant_id: Some(lead.id.clone()),
            mode: "orchestrated".to_string(),
            outcome: "deliver".to_string(),
            actor_principal_id: user.principal_id.clone(),
            reason: "Orchestrated lead route".to_string(),
            metadata: None,
            idempotency_key: "team-orchestrated-default-route".to_string(),
            deliveries: vec![RouteTeamDelivery {
                id: Some("team_orchestrated_default_delivery".to_string()),
                target_participant_id: lead.id.clone(),
                role: "speaker".to_string(),
                trigger: "lead".to_string(),
                budget_grant_id: None,
            }],
        })
        .unwrap();
    assert_eq!(
        default_route.decision.lead_participant_id.as_deref(),
        Some(lead.id.as_str())
    );
    assert_eq!(default_route.deliveries.len(), 1);
    assert_eq!(default_route.deliveries[0].target_participant_id, lead.id);
    assert_eq!(default_route.deliveries[0].trigger, "lead");

    let direct_message = service
        .admit_team_message(&AdmitTeamMessage {
            id: Some("team_orchestrated_direct_message".to_string()),
            conversation_id: conversation.id.clone(),
            author_participant_id: user.id.clone(),
            parent_message_id: None,
            kind: None,
            targets: vec![TeamTarget {
                kind: "participant".to_string(),
                participant_id: Some(direct.id.clone()),
            }],
            content: json!([{ "type": "text", "id": "part_orchestrated_direct", "text": "Answer directly." }]),
            metadata: None,
            idempotency_key: "team-orchestrated-direct-message".to_string(),
        })
        .unwrap();
    for (key, mode, actor, target, role, trigger) in [
        (
            "wrong-mode",
            "peer",
            user.principal_id.as_str(),
            direct.id.as_str(),
            "speaker",
            "direct",
        ),
        (
            "wrong-actor",
            "orchestrated",
            "forged_actor",
            direct.id.as_str(),
            "speaker",
            "direct",
        ),
        (
            "wrong-target",
            "orchestrated",
            user.principal_id.as_str(),
            lead.id.as_str(),
            "speaker",
            "direct",
        ),
        (
            "wrong-role",
            "orchestrated",
            user.principal_id.as_str(),
            direct.id.as_str(),
            "observer",
            "direct",
        ),
        (
            "wrong-trigger",
            "orchestrated",
            user.principal_id.as_str(),
            direct.id.as_str(),
            "speaker",
            "lead",
        ),
    ] {
        let error = service
            .route_team_message(&RouteTeamMessage {
                id: None,
                message_id: direct_message.id.clone(),
                expected_revision: 1,
                expected_lead_participant_id: (mode == "orchestrated").then(|| lead.id.clone()),
                mode: mode.to_string(),
                outcome: "deliver".to_string(),
                actor_principal_id: actor.to_string(),
                reason: "Explicit participant target".to_string(),
                metadata: None,
                idempotency_key: format!("team-orchestrated-{key}"),
                deliveries: vec![RouteTeamDelivery {
                    id: None,
                    target_participant_id: target.to_string(),
                    role: role.to_string(),
                    trigger: trigger.to_string(),
                    budget_grant_id: None,
                }],
            })
            .unwrap_err();
        assert!(matches!(error, SystemServiceError::Invariant(_)));
    }

    let direct_route = service
        .route_team_message(&RouteTeamMessage {
            id: Some("team_orchestrated_direct_route".to_string()),
            message_id: direct_message.id,
            expected_revision: 1,
            expected_lead_participant_id: Some(lead.id.clone()),
            mode: "orchestrated".to_string(),
            outcome: "deliver".to_string(),
            actor_principal_id: user.principal_id.clone(),
            reason: "Explicit participant target".to_string(),
            metadata: None,
            idempotency_key: "team-orchestrated-direct-route".to_string(),
            deliveries: vec![RouteTeamDelivery {
                id: Some("team_orchestrated_direct_delivery".to_string()),
                target_participant_id: direct.id.clone(),
                role: "speaker".to_string(),
                trigger: "direct".to_string(),
                budget_grant_id: None,
            }],
        })
        .unwrap();
    assert_eq!(direct_route.deliveries.len(), 1);
    assert_eq!(direct_route.deliveries[0].target_participant_id, direct.id);
    assert_eq!(direct_route.deliveries[0].trigger, "direct");

    let stale_message = service
        .admit_team_message(&AdmitTeamMessage {
            id: Some("team_orchestrated_stale_message".to_string()),
            conversation_id: conversation.id.clone(),
            author_participant_id: user.id.clone(),
            parent_message_id: None,
            kind: None,
            targets: vec![],
            content: json!([{ "type": "text", "id": "part_orchestrated_stale", "text": "Use the current lead." }]),
            metadata: None,
            idempotency_key: "team-orchestrated-stale-message".to_string(),
        })
        .unwrap();
    service
        .set_team_conversation_lead(&SetTeamConversationLead {
            conversation_id: conversation.id.clone(),
            expected_lead_participant_id: Some(lead.id.clone()),
            lead_participant_id: Some(direct.id.clone()),
        })
        .unwrap();
    let stale_route = service
        .route_team_message(&RouteTeamMessage {
            id: None,
            message_id: stale_message.id.clone(),
            expected_revision: 1,
            expected_lead_participant_id: Some(lead.id.clone()),
            mode: "orchestrated".to_string(),
            outcome: "deliver".to_string(),
            actor_principal_id: user.principal_id.clone(),
            reason: "Orchestrated lead route".to_string(),
            metadata: None,
            idempotency_key: "team-orchestrated-stale-route".to_string(),
            deliveries: vec![RouteTeamDelivery {
                id: None,
                target_participant_id: lead.id,
                role: "speaker".to_string(),
                trigger: "lead".to_string(),
                budget_grant_id: None,
            }],
        })
        .unwrap_err();
    assert!(matches!(stale_route, SystemServiceError::Conflict(_)));

    for (id, targets) in [
        (
            "team_orchestrated_all_message",
            vec![TeamTarget {
                kind: "all".to_string(),
                participant_id: None,
            }],
        ),
        (
            "team_orchestrated_multi_message",
            vec![
                TeamTarget {
                    kind: "lead".to_string(),
                    participant_id: None,
                },
                TeamTarget {
                    kind: "participant".to_string(),
                    participant_id: Some(direct.id.clone()),
                },
            ],
        ),
    ] {
        let message = service
            .admit_team_message(&AdmitTeamMessage {
                id: Some(id.to_string()),
                conversation_id: conversation.id.clone(),
                author_participant_id: user.id.clone(),
                parent_message_id: None,
                kind: None,
                targets,
                content: json!([{ "type": "text", "id": format!("part_{id}"), "text": "Unsupported target." }]),
                metadata: None,
                idempotency_key: format!("{id}-admit"),
            })
            .unwrap();
        let error = service
            .route_team_message(&RouteTeamMessage {
                id: None,
                message_id: message.id,
                expected_revision: 1,
                expected_lead_participant_id: Some(direct.id.clone()),
                mode: "orchestrated".to_string(),
                outcome: "deliver".to_string(),
                actor_principal_id: user.principal_id.clone(),
                reason: "Orchestrated lead route".to_string(),
                metadata: None,
                idempotency_key: format!("{id}-route"),
                deliveries: vec![RouteTeamDelivery {
                    id: None,
                    target_participant_id: direct.id.clone(),
                    role: "speaker".to_string(),
                    trigger: "lead".to_string(),
                    budget_grant_id: None,
                }],
            })
            .unwrap_err();
        assert!(matches!(error, SystemServiceError::Invariant(_)));
    }
}

#[test]
fn atomically_admits_lead_delegation_without_expanding_public_team_delivery() {
    run_lead_delegation(None);
}
#[test]
fn private_children_require_exact_live_coordinator_task_authority() {
    for case in [
        "valid",
        "origin",
        "muted",
        "muted_lead",
        "closed_round",
        "operation",
        "node",
        "changed_lead",
    ] {
        run_lead_delegation(Some(case));
    }
}
fn run_lead_delegation(private_child_case: Option<&str>) {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let suffix = "atomic_lead_delegation";
    let conversation = service
        .put_team_conversation(&PutTeamConversation {
            id: Some(format!("team_{suffix}")),
            principal_id: format!("owner_{suffix}"),
            title: None,
            mode: Some("orchestrated".to_string()),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    let user = service
        .put_team_participant(&PutTeamParticipant {
            id: Some(format!("user_{suffix}")),
            conversation_id: conversation.id.clone(),
            principal_id: format!("user_principal_{suffix}"),
            kind: "user".to_string(),
            display_name: None,
            role: None,
            agent_session_id: None,
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    let mut agents = Vec::new();
    for role in ["lead", "research", "review", "synthesis"] {
        let session_id = format!("ses_{suffix}_{role}");
        service
            .create_session(Some(&session_id), None, Some("agent"), None)
            .unwrap();
        let participant = service
            .put_team_participant(&PutTeamParticipant {
                id: Some(format!("participant_{suffix}_{role}")),
                conversation_id: conversation.id.clone(),
                principal_id: format!("principal_{suffix}_{role}"),
                kind: "agent".to_string(),
                display_name: Some(role.to_string()),
                role: None,
                agent_session_id: Some(session_id.clone()),
                metadata: None,
                idempotency_key: None,
            })
            .unwrap();
        if private_child_case.is_some() {
            rusqlite::Connection::open(service.db_path())
                .unwrap()
                .execute(
                    "UPDATE session SET scope_kind='team',scope_id=? WHERE id=?",
                    rusqlite::params![conversation.id, session_id],
                )
                .unwrap();
        }
        agents.push((role, participant, session_id));
    }
    let lead = &agents[0];
    service
        .set_team_conversation_lead(&SetTeamConversationLead {
            conversation_id: conversation.id.clone(),
            expected_lead_participant_id: None,
            lead_participant_id: Some(lead.1.id.clone()),
        })
        .unwrap();
    let message = service
        .admit_team_message(&AdmitTeamMessage {
            id: Some(format!("message_{suffix}")),
            conversation_id: conversation.id.clone(),
            author_participant_id: user.id.clone(),
            parent_message_id: None,
            kind: None,
            targets: vec![],
            content: json!([{
                "type": "text",
                "id": format!("part_{suffix}"),
                "text": "Research, review, then synthesize."
            }]),
            metadata: None,
            idempotency_key: format!("message-{suffix}"),
        })
        .unwrap();
    let routed = service
        .route_team_message(&RouteTeamMessage {
            id: Some(format!("route_{suffix}")),
            message_id: message.id.clone(),
            expected_revision: message.revision,
            expected_lead_participant_id: Some(lead.1.id.clone()),
            mode: "orchestrated".to_string(),
            outcome: "deliver".to_string(),
            actor_principal_id: user.principal_id.clone(),
            reason: "Current lead owns orchestration".to_string(),
            metadata: None,
            idempotency_key: format!("route-{suffix}"),
            deliveries: vec![RouteTeamDelivery {
                id: Some(format!("delivery_{suffix}")),
                target_participant_id: lead.1.id.clone(),
                role: "speaker".to_string(),
                trigger: "lead".to_string(),
                budget_grant_id: None,
            }],
        })
        .unwrap();
    let delivery = routed.deliveries[0].clone();
    let materialized = materialize_team_delivery_fixture_with_binding(
        &service,
        &TeamDeliveryTestFixture {
            conversation_id: conversation.id.clone(),
            participant_id: lead.1.id.clone(),
            participant_principal_id: lead.1.principal_id.clone(),
            session_id: lead.2.clone(),
            message_id: message.id.clone(),
            delivery_id: delivery.id.clone(),
            dispatch_job_id: delivery.dispatch_job_id.clone(),
            round_id: routed.round.as_ref().unwrap().id.clone(),
        },
        suffix,
        test_execution_binding(suffix),
    );
    let worker_id = format!("lead_worker_{suffix}");
    let parent_job = claim_session_turn_job(&service, &worker_id, 60_000).unwrap();
    assert_eq!(parent_job.id, materialized.submission.job.id);
    let started = start_test_turn(&service, &materialized.submission, &parent_job, &worker_id);
    let provider = begin_test_provider_invocation(
        &service,
        &materialized.submission,
        &started,
        &parent_job,
        &worker_id,
    );
    let tool_input = json!({
        "tasks": [
            {"key": "research", "targetParticipantId": agents[1].1.id, "prompt": "Research."},
            {"key": "review", "targetParticipantId": agents[2].1.id, "prompt": "Review."},
            {"key": "synthesis", "targetParticipantId": agents[3].1.id, "prompt": "Synthesize.", "dependsOn": ["research"]}
        ]
    });
    let tool_call_id = format!("call_{suffix}");
    let source = service
        .finish_provider_invocation(&wanex_system_service::FinishProviderInvocation {
            session_id: lead.2.clone(),
            turn_id: materialized.submission.turn.id.clone(),
            attempt_id: started.attempt.id.clone(),
            input_id: materialized.submission.admission.input_id.clone(),
            job_id: parent_job.id.clone(),
            worker_id: worker_id.clone(),
            lease_token: parent_job.lease_token.clone().unwrap(),
            invocation_id: provider.id,
            outcome: "succeeded".to_string(),
            assistant_message: Some(json!([{
                "type": "tool_call",
                "id": format!("part_tool_{suffix}"),
                "toolCallId": tool_call_id,
                "toolName": "team_delegate",
                "input": tool_input
            }])),
            provider_state: None,
            provider_request_id: None,
            error: None,
        })
        .unwrap()
        .unwrap()
        .assistant_message
        .unwrap();
    let descriptor = json!({
        "name": "team_delegate",
        "description": "Delegate bounded work to active Team agents.",
        "inputSchema": {"type": "object"},
        "risk": "external",
        "idempotent": true,
        "concurrency": "exclusive",
        "resultMode": "deferred",
        "runtimeBinding": {
            "implementationId": "wanex.team.tool.delegate",
            "implementationRevision": "1",
            "configurationDigest": sha256_json(&json!({"deliveryId": delivery.id}))
        }
    });
    let begun = service
        .begin_tool_execution(&BeginToolExecution {
            session_id: lead.2.clone(),
            turn_id: materialized.submission.turn.id.clone(),
            attempt_id: started.attempt.id.clone(),
            input_id: materialized.submission.admission.input_id.clone(),
            source_message_id: source.id.clone(),
            job_id: parent_job.id.clone(),
            worker_id: worker_id.clone(),
            lease_token: parent_job.lease_token.clone().unwrap(),
            principal_id: lead.1.principal_id.clone(),
            tool_call_id: tool_call_id.clone(),
            tool_name: "team_delegate".to_string(),
            input: tool_input,
            descriptor,
            permission: json!({"status": "allow", "reason": "test"}),
            call_presentation: None,
            state: "running".to_string(),
            idempotency_key: format!("team-delegate-tool-{suffix}"),
        })
        .unwrap();
    let tool_attempt = begun.invocation_attempt.unwrap();
    let task = |index: usize, dependencies: Vec<String>| {
        let key = ["research", "review", "synthesis"][index];
        wanex_system_service::DeferredTeamDelegationTask {
            id: format!("team_task_{suffix}_{key}"),
            graph_node_id: format!("dnode_{suffix}_{key}"),
            target_participant_id: agents[index + 1].1.id.clone(),
            target_session_id: agents[index + 1].2.clone(),
            prompt: format!("{key} delegated prompt"),
            depends_on_task_ids: dependencies,
            child_input_id: format!("inp_{suffix}_{key}"),
            child_turn_id: format!("turn_{suffix}_{key}"),
            child_job_id: format!("job_{suffix}_{key}"),
            input_idempotency_key: format!("team-delegation-input-{suffix}-{key}"),
            job_idempotency_key: format!("team-delegation-job-{suffix}-{key}"),
            execution_binding: {
                let mut binding = test_execution_binding(&format!("{suffix}_{key}"));
                if private_child_case.is_some() {
                    binding["toolSnapshot"] = json!({"tools":[]});
                    super::support::refresh_execution_binding_digest(&mut binding);
                }
                binding
            },
            max_steps: Some(8),
            priority: Some(2),
        }
    };
    let research_id = format!("team_task_{suffix}_research");
    let request = wanex_system_service::DeferToolExecution {
        session_id: lead.2.clone(),
        turn_id: materialized.submission.turn.id.clone(),
        session_attempt_id: started.attempt.id.clone(),
        input_id: materialized.submission.admission.input_id.clone(),
        source_message_id: source.id,
        session_job_id: parent_job.id.clone(),
        worker_id: worker_id.clone(),
        lease_token: parent_job.lease_token.clone().unwrap(),
        tool_execution_id: begun.execution.id,
        tool_invocation_attempt_id: tool_attempt.id,
        tool_call_id,
        operation: wanex_system_service::DeferredToolOperation::TeamDelegation {
            operation_id: format!("team_operation_{suffix}"),
            conversation_id: conversation.id.clone(),
            source_delivery_id: delivery.id.clone(),
            lead_participant_id: lead.1.id.clone(),
            graph_id: format!("dgraph_{suffix}"),
            tasks: vec![task(0, vec![]), task(1, vec![]), task(2, vec![research_id])],
        },
    };
    let mut forged_source = request.clone();
    if let wanex_system_service::DeferredToolOperation::TeamDelegation {
        source_delivery_id, ..
    } = &mut forged_source.operation
    {
        *source_delivery_id = "delivery_forged".to_string();
    }
    assert!(service.defer_tool_execution(&forged_source).is_err());

    let mut stale_lead = request.clone();
    if let wanex_system_service::DeferredToolOperation::TeamDelegation {
        lead_participant_id,
        ..
    } = &mut stale_lead.operation
    {
        *lead_participant_id = agents[1].1.id.clone();
    }
    assert!(service.defer_tool_execution(&stale_lead).is_err());

    let mut self_target = request.clone();
    if let wanex_system_service::DeferredToolOperation::TeamDelegation { tasks, .. } =
        &mut self_target.operation
    {
        tasks[0].target_participant_id = lead.1.id.clone();
        tasks[0].target_session_id = lead.2.clone();
    }
    assert!(service.defer_tool_execution(&self_target).is_err());

    let mut cycle = request.clone();
    if let wanex_system_service::DeferredToolOperation::TeamDelegation { tasks, .. } =
        &mut cycle.operation
    {
        tasks[0].depends_on_task_ids = vec![tasks[2].id.clone()];
    }
    assert!(service.defer_tool_execution(&cycle).is_err());

    let mut over_cap = request.clone();
    if let wanex_system_service::DeferredToolOperation::TeamDelegation { tasks, .. } =
        &mut over_cap.operation
    {
        while tasks.len() <= 8 {
            let mut extra = tasks[0].clone();
            extra.id = format!("over-cap-task-{}", tasks.len());
            extra.graph_node_id = format!("over-cap-node-{}", tasks.len());
            extra.child_input_id = format!("over-cap-input-{}", tasks.len());
            extra.child_turn_id = format!("over-cap-turn-{}", tasks.len());
            extra.child_job_id = format!("over-cap-job-{}", tasks.len());
            extra.input_idempotency_key = format!("over-cap-input-key-{}", tasks.len());
            extra.job_idempotency_key = format!("over-cap-job-key-{}", tasks.len());
            tasks.push(extra);
        }
    }
    assert!(service.defer_tool_execution(&over_cap).is_err());

    let fault = rusqlite::Connection::open(service.db_path()).unwrap();
    fault
        .execute_batch(
            "CREATE TRIGGER force_team_delegation_admission_rollback
             BEFORE INSERT ON team_delegation_task
             BEGIN
               SELECT RAISE(ABORT, 'forced Team delegation admission rollback');
             END;",
        )
        .unwrap();
    assert!(service.defer_tool_execution(&request).is_err());
    fault
        .execute_batch("DROP TRIGGER force_team_delegation_admission_rollback;")
        .unwrap();
    assert!(service
        .get_delegation_graph(&format!("dgraph_{suffix}"))
        .unwrap()
        .is_none());
    assert!(service
        .get_team_delegation_operation(&format!("team_operation_{suffix}"))
        .unwrap()
        .is_none());
    assert_eq!(
        service
            .get_tool_execution(&request.tool_execution_id)
            .unwrap()
            .unwrap()
            .state,
        "running"
    );
    let receipt = service.defer_tool_execution(&request).unwrap();
    let (operation, tasks, nodes, dependencies, jobs) = match &receipt.operation {
        wanex_system_service::DeferredToolOperationReceipt::TeamDelegation {
            record,
            tasks,
            nodes,
            dependencies,
            jobs,
            ..
        } => (record, tasks, nodes, dependencies, jobs),
        _ => panic!("expected Team delegation receipt"),
    };
    assert_eq!(operation.state, "running");
    assert_eq!(tasks.len(), 3);
    assert_eq!(dependencies.len(), 1);
    assert_eq!(jobs.len(), 2);
    assert_eq!(
        nodes.iter().filter(|node| node.state == "running").count(),
        2
    );
    assert_eq!(
        nodes.iter().filter(|node| node.state == "pending").count(),
        1
    );
    assert_eq!(
        tasks
            .iter()
            .filter(|task| task.materialized_at.is_some())
            .count(),
        2
    );
    assert_eq!(
        service
            .get_team_delegation_operation_by_tool_execution(&request.tool_execution_id,)
            .unwrap()
            .as_ref(),
        Some(operation.as_ref())
    );
    assert_eq!(
        service.list_team_delegation_tasks(&operation.id).unwrap(),
        tasks.clone()
    );
    assert_eq!(receipt.turn.state, "waiting");
    assert_eq!(receipt.session_attempt.state, "suspended");
    assert_eq!(receipt.session_job.state, "waiting");
    assert_eq!(receipt.tool_execution.state, "waiting");
    assert_eq!(receipt.tool_invocation_attempt.state, "suspended");
    assert_eq!(
        service
            .list_team_deliveries(&ListTeamDeliveries {
                conversation_id: Some(conversation.id.clone()),
                message_id: None,
                routing_decision_id: None,
                state: None,
                limit: None,
            })
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        service
            .list_team_messages(&ListTeamMessages {
                conversation_id: conversation.id.clone(),
                state: None,
                after_created_at: None,
                after_message_id: None,
                limit: None,
            })
            .unwrap()
            .len(),
        1
    );
    let replay = service.defer_tool_execution(&request).unwrap();
    match replay.operation {
        wanex_system_service::DeferredToolOperationReceipt::TeamDelegation {
            tasks, jobs, ..
        } => {
            assert_eq!(tasks.len(), 3);
            assert_eq!(jobs.len(), 2);
        }
        _ => panic!("expected Team delegation replay"),
    }
    if let Some(case) = private_child_case {
        let job = claim_session_turn_job(&service, "parent_worker", 60_000).unwrap();
        let task = tasks.iter().find(|t| t.child_job_id == job.id).unwrap();
        let parent = wanex_system_service::SubmitSessionTurnReceipt {
            admission: wanex_system_service::AdmissionReceipt {
                input_id: task.child_input_id.clone(),
                session_id: task.target_session_id.clone(),
                durability: "persisted".into(),
                status: "accepted".into(),
            },
            turn: service
                .get_session_turn(&task.child_turn_id)
                .unwrap()
                .unwrap(),
            job: job.clone(),
        };
        let request = super::agent_tasks::begin_agent_tasks_with_job(
            &service,
            "coordinator_child",
            &parent,
            job,
        );
        match case {
            "origin" => {
                fault
                    .execute(
                        "UPDATE session_input SET origin_json='{}' WHERE id=?",
                        [&task.child_input_id],
                    )
                    .unwrap();
            }
            "muted" => {
                fault
                    .execute(
                        "UPDATE team_participant SET state='muted' WHERE id=?",
                        [&task.target_participant_id],
                    )
                    .unwrap();
            }
            "muted_lead" => {
                fault
                    .execute(
                        "UPDATE team_participant SET state='muted' WHERE id=?",
                        [&lead.1.id],
                    )
                    .unwrap();
            }
            "closed_round" => {
                fault
                    .execute(
                        "UPDATE team_discussion_round SET state='closed' WHERE id=?",
                        [&delivery.discussion_round_id],
                    )
                    .unwrap();
            }
            "operation" => {
                fault
                    .execute(
                        "UPDATE team_delegation_operation SET state='failed' WHERE id=?",
                        [&operation.id],
                    )
                    .unwrap();
            }
            "node" => {
                fault
                    .execute(
                        "UPDATE delegation_graph_node SET state='succeeded' WHERE id=?",
                        [&task.graph_node_id],
                    )
                    .unwrap();
            }
            "changed_lead" => {
                fault
                    .execute(
                        "UPDATE team_conversation SET lead_participant_id=? WHERE id=?",
                        rusqlite::params![task.target_participant_id, conversation.id],
                    )
                    .unwrap();
            }
            _ => {}
        }
        let result = service.defer_tool_execution(&request);
        assert_eq!(
            result.is_ok(),
            case == "valid",
            "private child authority {case}: {result:?}"
        );
        assert_eq!(
            service
                .get_session("ses_child_coordinator_child_0")
                .unwrap()
                .is_some(),
            case == "valid"
        );
        let roster = service
            .list_team_participants(&wanex_system_service::ListTeamParticipants {
                conversation_id: conversation.id.clone(),
                state: None,
            })
            .unwrap();
        assert_eq!(roster.len(), 5);
        return;
    }
    let claimed_a = claim_session_turn_job(&service, "delegated_worker_a", 60_000).unwrap();
    let claimed_b = claim_session_turn_job(&service, "delegated_worker_b", 60_000).unwrap();
    assert_ne!(claimed_a.concurrency_key, claimed_b.concurrency_key);
    assert!(jobs.iter().any(|job| job.id == claimed_a.id));
    assert!(jobs.iter().any(|job| job.id == claimed_b.id));

    let research_task = tasks
        .iter()
        .find(|task| task.id.ends_with("_research"))
        .unwrap()
        .clone();
    let review_task = tasks
        .iter()
        .find(|task| task.id.ends_with("_review"))
        .unwrap()
        .clone();
    let synthesis_task = tasks
        .iter()
        .find(|task| task.id.ends_with("_synthesis"))
        .unwrap()
        .clone();
    let (research_job, review_job) = if claimed_a.id == research_task.child_job_id {
        (claimed_a, claimed_b)
    } else {
        (claimed_b, claimed_a)
    };
    assert_eq!(review_job.id, review_task.child_job_id);
    let research_worker = research_job.lease_owner.clone().unwrap();
    let review_worker = review_job.lease_owner.clone().unwrap();

    let research_settlement = prepare_delegated_task_settlement(
        &service,
        &research_task,
        &research_job,
        &research_worker,
        "succeeded",
        Some(json!([
            {
                "type": "reasoning",
                "id": "part_private_delegated_reasoning",
                "text": "private chain of thought",
                "visibility": "internal"
            },
            {
                "type": "text",
                "id": "part_delegated_research",
                "text": "x".repeat(10_000),
                "providerMetadata": { "trace": "must-not-leak" }
            }
        ])),
        None,
    );
    fault
        .execute_batch(&format!(
            "CREATE TRIGGER force_team_delegation_downstream_rollback
             BEFORE INSERT ON session_input WHEN NEW.id = '{}'
             BEGIN
               SELECT RAISE(ABORT, 'forced downstream rollback');
             END;",
            synthesis_task.child_input_id
        ))
        .unwrap();
    assert!(service.settle_session_turn(&research_settlement).is_err());
    assert!(service
        .list_session_turns(&ListSessionTurns {
            session_id: synthesis_task.target_session_id.clone(),
            state: None,
            before: None,
            limit: None,
        })
        .unwrap()
        .iter()
        .all(|turn| turn.id != synthesis_task.child_turn_id));
    assert_eq!(
        service
            .list_session_turns(&ListSessionTurns {
                session_id: research_task.target_session_id.clone(),
                state: None,
                before: None,
                limit: None,
            })
            .unwrap()
            .iter()
            .find(|turn| turn.id == research_task.child_turn_id)
            .unwrap()
            .state,
        "running"
    );
    fault
        .execute_batch("DROP TRIGGER force_team_delegation_downstream_rollback;")
        .unwrap();
    service.settle_session_turn(&research_settlement).unwrap();

    let progressed_tasks = service.list_team_delegation_tasks(&operation.id).unwrap();
    assert!(progressed_tasks
        .iter()
        .find(|task| task.id == synthesis_task.id)
        .unwrap()
        .materialized_at
        .is_some());
    let synthesis_input = service
        .list_session_inputs(&synthesis_task.target_session_id)
        .unwrap()
        .into_iter()
        .find(|input| input.id == synthesis_task.child_input_id)
        .unwrap();
    assert_eq!(synthesis_input.content[0]["text"], synthesis_task.prompt);
    let encoded_dependency_input = serde_json::to_string(&synthesis_input.content).unwrap();
    assert!(encoded_dependency_input.contains(&research_task.id));
    assert!(encoded_dependency_input.contains("Additional dependency output was truncated"));
    assert!(!encoded_dependency_input.contains("private chain of thought"));
    assert!(!encoded_dependency_input.contains("must-not-leak"));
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
            .list_session_turns(&ListSessionTurns {
                session_id: lead.2.clone(),
                state: None,
                before: None,
                limit: None,
            })
            .unwrap()
            .iter()
            .find(|turn| turn.id == materialized.submission.turn.id)
            .unwrap()
            .state,
        "waiting"
    );

    let review_settlement = prepare_delegated_task_settlement(
        &service,
        &review_task,
        &review_job,
        &review_worker,
        "failed",
        None,
        Some(json!({
            "message": "secret provider detail at /tmp/private-path",
            "rawToolEvidence": "must-not-leak"
        })),
    );
    service.settle_session_turn(&review_settlement).unwrap();
    service
        .set_team_conversation_lead(&SetTeamConversationLead {
            conversation_id: conversation.id.clone(),
            expected_lead_participant_id: Some(lead.1.id.clone()),
            lead_participant_id: Some(agents[1].1.id.clone()),
        })
        .unwrap();

    let synthesis_job = claim_session_turn_job(&service, "delegated_worker_synthesis", 60_000)
        .expect("dependency-ready synthesis must be claimable");
    assert_eq!(synthesis_job.id, synthesis_task.child_job_id);
    let synthesis_settlement = prepare_delegated_task_settlement(
        &service,
        &synthesis_task,
        &synthesis_job,
        "delegated_worker_synthesis",
        "succeeded",
        Some(json!([{
            "type": "text",
            "id": "part_delegated_synthesis",
            "text": "Synthesis complete."
        }])),
        None,
    );
    service.settle_session_turn(&synthesis_settlement).unwrap();
    service
        .settle_session_turn(&synthesis_settlement)
        .expect("terminal response-loss replay must be idempotent");

    let completed_operation = service
        .get_team_delegation_operation(&operation.id)
        .unwrap()
        .unwrap();
    assert_eq!(completed_operation.state, "failed");
    assert!(completed_operation.finished_at.is_some());
    assert_eq!(
        service
            .get_delegation_graph(&operation.delegation_graph_id)
            .unwrap()
            .unwrap()
            .state,
        "failed"
    );
    let parent_turn = service
        .list_session_turns(&ListSessionTurns {
            session_id: lead.2.clone(),
            state: None,
            before: None,
            limit: None,
        })
        .unwrap()
        .into_iter()
        .find(|turn| turn.id == materialized.submission.turn.id)
        .unwrap();
    assert_eq!(parent_turn.state, "queued");
    assert_eq!(
        service
            .get_job(&wanex_system_service::GetJob {
                job_id: parent_job.id.clone(),
            })
            .unwrap()
            .unwrap()
            .state,
        "ready"
    );
    let settled_tool = service
        .get_tool_execution(&request.tool_execution_id)
        .unwrap()
        .unwrap();
    assert_eq!(settled_tool.state, "succeeded");
    let collection = match settled_tool.content.as_deref() {
        Some([ToolResultContentPart::Json { value }]) => value,
        _ => panic!("expected one bounded Team delegation JSON result"),
    };
    assert_eq!(collection["kind"], "team.delegation_result");
    assert_eq!(collection["graphState"], "failed");
    let task_results = collection["tasks"].as_array().unwrap();
    assert_eq!(task_results.len(), 3);
    let research_result = task_results
        .iter()
        .find(|result| result["taskId"] == research_task.id)
        .unwrap();
    assert_eq!(research_result["state"], "succeeded");
    assert_eq!(research_result["truncation"]["truncated"], true);
    assert_eq!(
        research_result["output"]["parts"][0]["text"]
            .as_str()
            .unwrap()
            .len(),
        8 * 1024
    );
    let review_result = task_results
        .iter()
        .find(|result| result["taskId"] == review_task.id)
        .unwrap();
    assert_eq!(review_result["state"], "failed");
    assert_eq!(review_result["error"]["code"], "child_turn_failed");
    let encoded_collection = serde_json::to_string(collection).unwrap();
    assert!(!encoded_collection.contains("private chain of thought"));
    assert!(!encoded_collection.contains("must-not-leak"));
    assert!(!encoded_collection.contains("/tmp/private-path"));
    assert!(encoded_collection.len() <= 128 * 1024);
    assert_eq!(
        service
            .list_team_messages(&ListTeamMessages {
                conversation_id: conversation.id.clone(),
                state: None,
                after_created_at: None,
                after_message_id: None,
                limit: None,
            })
            .unwrap()
            .len(),
        1
    );

    service
        .set_team_conversation_lead(&SetTeamConversationLead {
            conversation_id: conversation.id.clone(),
            expected_lead_participant_id: Some(agents[1].1.id.clone()),
            lead_participant_id: Some(lead.1.id.clone()),
        })
        .unwrap();
    let resumed_parent_job = claim_session_turn_job(&service, "lead_cancel_worker", 60_000)
        .expect("collected lead Turn must resume");
    assert_eq!(resumed_parent_job.id, parent_job.id);
    let resumed_parent = start_test_turn(
        &service,
        &materialized.submission,
        &resumed_parent_job,
        "lead_cancel_worker",
    );
    let resumed_provider = service
        .begin_provider_invocation(&BeginProviderInvocation {
            input_resources: vec![],
            id: None,
            session_id: materialized.submission.turn.session_id.clone(),
            turn_id: materialized.submission.turn.id.clone(),
            attempt_id: resumed_parent.attempt.id.clone(),
            input_id: materialized.submission.admission.input_id.clone(),
            job_id: resumed_parent_job.id.clone(),
            worker_id: "lead_cancel_worker".to_string(),
            lease_token: resumed_parent_job.lease_token.clone().unwrap(),
            step: 2,
            invocation_number: 1,
            request_digest: sha256_json(&json!({
                "turnId": materialized.submission.turn.id,
                "step": 2
            })),
        })
        .unwrap();
    let cancel_tool_call_id = format!("call_{suffix}_cancel");
    let cancel_tool_input = json!({
        "tasks": [
            {"key": "cancel-review", "targetParticipantId": agents[2].1.id, "prompt": "Review cancellation."},
            {"key": "cancel-synthesis", "targetParticipantId": agents[3].1.id, "prompt": "Synthesize cancellation."}
        ]
    });
    let cancel_source = service
        .finish_provider_invocation(&wanex_system_service::FinishProviderInvocation {
            session_id: lead.2.clone(),
            turn_id: materialized.submission.turn.id.clone(),
            attempt_id: resumed_parent.attempt.id.clone(),
            input_id: materialized.submission.admission.input_id.clone(),
            job_id: resumed_parent_job.id.clone(),
            worker_id: "lead_cancel_worker".to_string(),
            lease_token: resumed_parent_job.lease_token.clone().unwrap(),
            invocation_id: resumed_provider.id,
            outcome: "succeeded".to_string(),
            assistant_message: Some(json!([{
                "type": "tool_call",
                "id": format!("part_tool_{suffix}_cancel"),
                "toolCallId": cancel_tool_call_id,
                "toolName": "team_delegate",
                "input": cancel_tool_input
            }])),
            provider_state: None,
            provider_request_id: None,
            error: None,
        })
        .unwrap()
        .unwrap()
        .assistant_message
        .unwrap();
    let cancel_tool = service
        .begin_tool_execution(&BeginToolExecution {
            session_id: lead.2.clone(),
            turn_id: materialized.submission.turn.id.clone(),
            attempt_id: resumed_parent.attempt.id.clone(),
            input_id: materialized.submission.admission.input_id.clone(),
            source_message_id: cancel_source.id.clone(),
            job_id: resumed_parent_job.id.clone(),
            worker_id: "lead_cancel_worker".to_string(),
            lease_token: resumed_parent_job.lease_token.clone().unwrap(),
            principal_id: lead.1.principal_id.clone(),
            tool_call_id: cancel_tool_call_id.clone(),
            tool_name: "team_delegate".to_string(),
            input: cancel_tool_input,
            descriptor: json!({
                "name": "team_delegate",
                "description": "Delegate bounded work to active Team agents.",
                "inputSchema": {"type": "object"},
                "risk": "external",
                "idempotent": true,
                "concurrency": "exclusive",
                "resultMode": "deferred",
                "runtimeBinding": {
                    "implementationId": "wanex.team.tool.delegate",
                    "implementationRevision": "1",
                    "configurationDigest": sha256_json(&json!({"deliveryId": delivery.id}))
                }
            }),
            permission: json!({"status": "allow", "reason": "test"}),
            call_presentation: None,
            state: "running".to_string(),
            idempotency_key: format!("team-delegate-tool-{suffix}-cancel"),
        })
        .unwrap();
    let cancel_tool_attempt = cancel_tool.invocation_attempt.unwrap();
    let cancel_task = |index: usize, key: &str| wanex_system_service::DeferredTeamDelegationTask {
        id: format!("team_task_{suffix}_{key}"),
        graph_node_id: format!("dnode_{suffix}_{key}"),
        target_participant_id: agents[index].1.id.clone(),
        target_session_id: agents[index].2.clone(),
        prompt: format!("{key} delegated prompt"),
        depends_on_task_ids: vec![],
        child_input_id: format!("inp_{suffix}_{key}"),
        child_turn_id: format!("turn_{suffix}_{key}"),
        child_job_id: format!("job_{suffix}_{key}"),
        input_idempotency_key: format!("team-delegation-input-{suffix}-{key}"),
        job_idempotency_key: format!("team-delegation-job-{suffix}-{key}"),
        execution_binding: test_execution_binding(&format!("{suffix}_{key}")),
        max_steps: Some(8),
        priority: Some(2),
    };
    let cancel_request = wanex_system_service::DeferToolExecution {
        session_id: lead.2.clone(),
        turn_id: materialized.submission.turn.id.clone(),
        session_attempt_id: resumed_parent.attempt.id.clone(),
        input_id: materialized.submission.admission.input_id.clone(),
        source_message_id: cancel_source.id,
        session_job_id: resumed_parent_job.id.clone(),
        worker_id: "lead_cancel_worker".to_string(),
        lease_token: resumed_parent_job.lease_token.clone().unwrap(),
        tool_execution_id: cancel_tool.execution.id.clone(),
        tool_invocation_attempt_id: cancel_tool_attempt.id,
        tool_call_id: cancel_tool_call_id,
        operation: wanex_system_service::DeferredToolOperation::TeamDelegation {
            operation_id: format!("team_operation_{suffix}_cancel"),
            conversation_id: conversation.id.clone(),
            source_delivery_id: delivery.id.clone(),
            lead_participant_id: lead.1.id.clone(),
            graph_id: format!("dgraph_{suffix}_cancel"),
            tasks: vec![
                cancel_task(2, "cancel-review"),
                cancel_task(3, "cancel-synthesis"),
            ],
        },
    };
    let cancel_admission = service.defer_tool_execution(&cancel_request).unwrap();
    let cancel_tasks = match cancel_admission.operation {
        wanex_system_service::DeferredToolOperationReceipt::TeamDelegation { tasks, .. } => tasks,
        _ => panic!("expected cancellable Team delegation"),
    };
    let running_child_job = claim_session_turn_job(&service, "delegated_cancel_running", 60_000)
        .expect("one delegated cancellation child must be claimable");
    let running_child_task = cancel_tasks
        .iter()
        .find(|task| task.child_job_id == running_child_job.id)
        .unwrap()
        .clone();
    let running_child_attempt = service
        .start_session_turn_attempt(&StartSessionTurnAttempt {
            session_id: running_child_task.target_session_id.clone(),
            turn_id: running_child_task.child_turn_id.clone(),
            input_id: running_child_task.child_input_id.clone(),
            job_id: running_child_task.child_job_id.clone(),
            worker_id: "delegated_cancel_running".to_string(),
            lease_token: running_child_job.lease_token.clone().unwrap(),
        })
        .unwrap();
    let cancellation = service
        .request_session_turn_cancel(&RequestSessionTurnCancel {
            session_id: lead.2.clone(),
            turn_id: materialized.submission.turn.id.clone(),
            input_id: materialized.submission.admission.input_id.clone(),
            job_id: resumed_parent_job.id.clone(),
            reason: "cancel delegated lead work".to_string(),
        })
        .unwrap();
    assert_eq!(cancellation.status, "cancel_requested");
    assert_eq!(
        cancellation.cascade_job_ids,
        vec![running_child_job.id.clone()]
    );
    assert_eq!(
        cancellation.turn.as_ref().unwrap().state,
        "cancel_requested"
    );
    assert_eq!(
        service
            .get_team_delegation_operation(&format!("team_operation_{suffix}_cancel"))
            .unwrap()
            .unwrap()
            .state,
        "cancel_requested"
    );
    service
        .settle_session_turn(&SettleSessionTurn {
            session_id: running_child_task.target_session_id,
            turn_id: running_child_task.child_turn_id,
            attempt_id: running_child_attempt.attempt.id,
            input_id: running_child_task.child_input_id,
            job_id: running_child_job.id.clone(),
            worker_id: "delegated_cancel_running".to_string(),
            lease_token: running_child_job.lease_token.unwrap(),
            outcome: "cancelled".to_string(),
            provider_invocation_id: None,
            assistant_message: None,
            provider_state: None,
            result: None,
            error: None,
            reason: Some("parent Team delegation was cancelled".to_string()),
        })
        .unwrap();
    assert_eq!(
        service
            .get_team_delegation_operation(&format!("team_operation_{suffix}_cancel"))
            .unwrap()
            .unwrap()
            .state,
        "cancelled"
    );
    assert_eq!(
        service
            .get_tool_execution(&cancel_request.tool_execution_id)
            .unwrap()
            .unwrap()
            .state,
        "failed"
    );
    let cancelled_parent = service
        .list_session_turns(&ListSessionTurns {
            session_id: lead.2.clone(),
            state: None,
            before: None,
            limit: None,
        })
        .unwrap()
        .into_iter()
        .find(|turn| turn.id == materialized.submission.turn.id)
        .unwrap();
    assert_eq!(cancelled_parent.state, "cancel_requested");
    assert_eq!(
        service
            .get_job(&wanex_system_service::GetJob {
                job_id: resumed_parent_job.id,
            })
            .unwrap()
            .unwrap()
            .state,
        "ready"
    );
}

#[test]
fn routes_orchestrated_messages_to_several_mentioned_participants() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let conversation = service
        .put_team_conversation(&PutTeamConversation {
            id: Some("team_mentions".to_string()),
            principal_id: "team_mentions_owner".to_string(),
            title: None,
            mode: Some("orchestrated".to_string()),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    let user = service
        .put_team_participant(&PutTeamParticipant {
            id: Some("team_mentions_user".to_string()),
            conversation_id: conversation.id.clone(),
            principal_id: "team_mentions_user_principal".to_string(),
            kind: "user".to_string(),
            display_name: None,
            role: None,
            agent_session_id: None,
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    let mut agents = Vec::new();
    for name in ["lead", "first", "second"] {
        let session = format!("ses_team_mentions_{name}");
        service
            .create_session(Some(&session), None, Some("agent"), None)
            .unwrap();
        agents.push(
            service
                .put_team_participant(&PutTeamParticipant {
                    id: Some(format!("team_mentions_{name}")),
                    conversation_id: conversation.id.clone(),
                    principal_id: format!("team_mentions_{name}_principal"),
                    kind: "agent".to_string(),
                    display_name: None,
                    role: None,
                    agent_session_id: Some(session),
                    metadata: None,
                    idempotency_key: None,
                })
                .unwrap(),
        );
    }
    let (lead, first, second) = (&agents[0], &agents[1], &agents[2]);
    service
        .set_team_conversation_lead(&SetTeamConversationLead {
            conversation_id: conversation.id.clone(),
            expected_lead_participant_id: None,
            lead_participant_id: Some(lead.id.clone()),
        })
        .unwrap();
    let message = service
        .admit_team_message(&AdmitTeamMessage {
            id: Some("team_mentions_message".to_string()),
            conversation_id: conversation.id.clone(),
            author_participant_id: user.id.clone(),
            parent_message_id: None,
            kind: None,
            targets: [first, second]
                .iter()
                .map(|agent| TeamTarget {
                    kind: "participant".to_string(),
                    participant_id: Some(agent.id.clone()),
                })
                .collect(),
            content: json!([{ "type": "text", "id": "part_team_mentions", "text": "@first @second compare notes." }]),
            metadata: None,
            idempotency_key: "team-mentions-message".to_string(),
        })
        .unwrap();
    let delivery = |target: &str, trigger: &str| RouteTeamDelivery {
        id: None,
        target_participant_id: target.to_string(),
        role: "speaker".to_string(),
        trigger: trigger.to_string(),
        budget_grant_id: None,
    };
    let route = |key: &str, deliveries: Vec<RouteTeamDelivery>| {
        service.route_team_message(&RouteTeamMessage {
            id: None,
            message_id: message.id.clone(),
            expected_revision: 1,
            expected_lead_participant_id: Some(lead.id.clone()),
            mode: "orchestrated".to_string(),
            outcome: "deliver".to_string(),
            actor_principal_id: user.principal_id.clone(),
            reason: "Explicit participant targets".to_string(),
            metadata: None,
            idempotency_key: format!("team-mentions-{key}"),
            deliveries,
        })
    };
    for (key, deliveries) in [
        ("missing", vec![delivery(&first.id, "direct")]),
        (
            "extra",
            vec![
                delivery(&first.id, "direct"),
                delivery(&second.id, "direct"),
                delivery(&lead.id, "direct"),
            ],
        ),
        (
            "lead-trigger",
            vec![delivery(&first.id, "direct"), delivery(&second.id, "lead")],
        ),
    ] {
        let error = route(key, deliveries).unwrap_err();
        assert!(matches!(error, SystemServiceError::Invariant(_)), "{key}");
    }
    let receipt = route(
        "accepted",
        vec![
            delivery(&first.id, "direct"),
            delivery(&second.id, "direct"),
        ],
    )
    .unwrap();
    let targets: Vec<_> = receipt
        .deliveries
        .iter()
        .map(|item| (item.target_participant_id.as_str(), item.trigger.as_str()))
        .collect();
    assert_eq!(
        targets,
        vec![
            (first.id.as_str(), "direct"),
            (second.id.as_str(), "direct")
        ]
    );
    let round = receipt.round.expect("deliver route opens one round");
    assert_eq!(round.expected_delivery_count, 2);
}
