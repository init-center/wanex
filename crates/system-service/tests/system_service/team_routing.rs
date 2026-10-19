use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::{
    AdmitTeamMessage, ListTeamConversations, ListTeamDeliveries, ListTeamDiscussionRounds,
    ListTeamMessages, ListTeamParticipants, ListTeamRoutingDecisions, PutTeamConversation,
    PutTeamParticipant, QueryEvents, ReadTeamConversationPage, RouteTeamDelivery, RouteTeamMessage,
    SystemService, SystemServiceError, TeamTarget, UpdateTeamConversationState,
    UpdateTeamParticipantState,
};

#[test]
fn persists_team_message_routing_and_delivery_ledger() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();

    let conversation = service
        .put_team_conversation(&PutTeamConversation {
            id: None,
            principal_id: "team_owner".to_string(),
            title: Some("Kernel team".to_string()),
            mode: Some("hybrid".to_string()),
            metadata: Some(json!({ "graphId": "graph_team" })),
            idempotency_key: Some("team-conversation-key".to_string()),
        })
        .unwrap();
    let duplicate = service
        .put_team_conversation(&PutTeamConversation {
            id: Some("ignored_team_id".to_string()),
            principal_id: "team_owner".to_string(),
            title: Some("Kernel team".to_string()),
            mode: Some("hybrid".to_string()),
            metadata: Some(json!({ "graphId": "graph_team" })),
            idempotency_key: Some("team-conversation-key".to_string()),
        })
        .unwrap();
    assert_eq!(duplicate.id, conversation.id);
    assert_eq!(conversation.mode, "hybrid");
    assert_eq!(conversation.state, "open");

    let user = service
        .put_team_participant(&PutTeamParticipant {
            id: Some("team_part_user".to_string()),
            conversation_id: conversation.id.clone(),
            principal_id: "user_1".to_string(),
            kind: "user".to_string(),
            display_name: Some("User".to_string()),
            role: Some("requester".to_string()),
            agent_session_id: None,
            metadata: None,
            idempotency_key: Some("team-part-user".to_string()),
        })
        .unwrap();
    let agent_session = service
        .create_session(Some("ses_team_agent_one"), None, Some("agent"), None)
        .unwrap();
    let agent = service
        .put_team_participant(&PutTeamParticipant {
            id: Some("team_part_agent".to_string()),
            conversation_id: conversation.id.clone(),
            principal_id: "agent_1".to_string(),
            kind: "agent".to_string(),
            display_name: Some("Agent".to_string()),
            role: Some("reviewer".to_string()),
            agent_session_id: Some(agent_session.id.clone()),
            metadata: Some(json!({ "profile": "coder" })),
            idempotency_key: None,
        })
        .unwrap();
    let duplicate_user = service
        .put_team_participant(&PutTeamParticipant {
            id: Some("ignored_participant_id".to_string()),
            conversation_id: conversation.id.clone(),
            principal_id: "user_1".to_string(),
            kind: "user".to_string(),
            display_name: Some("User".to_string()),
            role: Some("requester".to_string()),
            agent_session_id: None,
            metadata: None,
            idempotency_key: Some("team-part-user".to_string()),
        })
        .unwrap();
    assert_eq!(duplicate_user.id, user.id);

    let first_message = service
        .admit_team_message(&AdmitTeamMessage {
            id: Some("team_message_one".to_string()),
            conversation_id: conversation.id.clone(),
            author_participant_id: user.id.clone(),
            parent_message_id: None,
            kind: Some("message".to_string()),
            targets: vec![TeamTarget {
                kind: "participant".to_string(),
                participant_id: Some(agent.id.clone()),
            }],
            content: json!([
                { "type": "text", "id": "part_team_1", "text": "Please review this plan." }
            ]),
            metadata: Some(json!({ "source": "system-test" })),
            idempotency_key: "team-message-key".to_string(),
        })
        .unwrap();
    assert_eq!(first_message.id, "team_message_one");
    assert_eq!(first_message.state, "admitted");
    assert_eq!(first_message.revision, 1);
    assert_eq!(
        first_message.targets[0].participant_id,
        Some(agent.id.clone())
    );
    let duplicate_message = service
        .admit_team_message(&AdmitTeamMessage {
            id: Some("team_message_one".to_string()),
            conversation_id: conversation.id.clone(),
            author_participant_id: user.id.clone(),
            parent_message_id: None,
            kind: Some("message".to_string()),
            targets: vec![TeamTarget {
                kind: "participant".to_string(),
                participant_id: Some(agent.id.clone()),
            }],
            content: json!([
                { "type": "text", "id": "part_team_1", "text": "Please review this plan." }
            ]),
            metadata: Some(json!({ "source": "system-test" })),
            idempotency_key: "team-message-key".to_string(),
        })
        .unwrap();
    assert_eq!(duplicate_message.id, first_message.id);
    assert!(service
        .admit_team_message(&AdmitTeamMessage {
            id: None,
            conversation_id: conversation.id.clone(),
            author_participant_id: user.id.clone(),
            parent_message_id: None,
            kind: None,
            targets: vec![],
            content: json!([{
                "type": "reasoning",
                "id": "team_private_reasoning",
                "text": "private chain"
            }]),
            metadata: None,
            idempotency_key: "team-private-reasoning".to_string(),
        })
        .is_err());
    assert!(service
        .admit_team_message(&AdmitTeamMessage {
            id: None,
            conversation_id: conversation.id.clone(),
            author_participant_id: user.id.clone(),
            parent_message_id: None,
            kind: None,
            targets: vec![],
            content: json!([{
                "type": "text",
                "id": "team_internal_text",
                "text": "hidden",
                "visibility": "internal"
            }]),
            metadata: None,
            idempotency_key: "team-internal-text".to_string(),
        })
        .is_err());

    let listed_conversations = service
        .list_team_conversations(&ListTeamConversations {
            principal_id: Some("team_owner".to_string()),
            state: Some("open".to_string()),
            mode: Some("hybrid".to_string()),
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(listed_conversations.len(), 1);
    assert_eq!(listed_conversations[0].id, conversation.id);

    let active_participants = service
        .list_team_participants(&ListTeamParticipants {
            conversation_id: conversation.id.clone(),
            state: Some("active".to_string()),
        })
        .unwrap();
    assert_eq!(
        active_participants
            .iter()
            .map(|participant| participant.id.as_str())
            .collect::<Vec<_>>(),
        vec![user.id.as_str(), agent.id.as_str()]
    );

    let messages = service
        .list_team_messages(&ListTeamMessages {
            conversation_id: conversation.id.clone(),
            state: Some("admitted".to_string()),
            after_created_at: None,
            after_message_id: None,
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(messages.len(), 1);
    assert_eq!(messages[0].content[0]["text"], "Please review this plan.");

    let empty_delivery_route = service
        .route_team_message(&RouteTeamMessage {
            id: None,
            message_id: first_message.id.clone(),
            expected_revision: 1,
            expected_lead_participant_id: None,
            mode: "hybrid".to_string(),
            outcome: "deliver".to_string(),
            actor_principal_id: "team_owner".to_string(),
            reason: "Missing delivery".to_string(),
            metadata: None,
            idempotency_key: "team-route-empty-delivery".to_string(),
            deliveries: vec![],
        })
        .unwrap_err();
    assert!(matches!(
        empty_delivery_route,
        SystemServiceError::Invariant(_)
    ));
    let blocked_with_delivery = service
        .route_team_message(&RouteTeamMessage {
            id: None,
            message_id: first_message.id.clone(),
            expected_revision: 1,
            expected_lead_participant_id: None,
            mode: "hybrid".to_string(),
            outcome: "blocked".to_string(),
            actor_principal_id: "team_owner".to_string(),
            reason: "Blocked route with a delivery".to_string(),
            metadata: None,
            idempotency_key: "team-route-blocked-delivery".to_string(),
            deliveries: vec![RouteTeamDelivery {
                id: None,
                target_participant_id: agent.id.clone(),
                role: "speaker".to_string(),
                trigger: "direct".to_string(),
                budget_grant_id: None,
            }],
        })
        .unwrap_err();
    assert!(matches!(
        blocked_with_delivery,
        SystemServiceError::Invariant(_)
    ));
    let duplicate_delivery = service
        .route_team_message(&RouteTeamMessage {
            id: None,
            message_id: first_message.id.clone(),
            expected_revision: 1,
            expected_lead_participant_id: None,
            mode: "hybrid".to_string(),
            outcome: "deliver".to_string(),
            actor_principal_id: "team_owner".to_string(),
            reason: "Duplicate participant role".to_string(),
            metadata: None,
            idempotency_key: "team-route-duplicate-delivery".to_string(),
            deliveries: vec![
                RouteTeamDelivery {
                    id: Some("team_delivery_duplicate_one".to_string()),
                    target_participant_id: agent.id.clone(),
                    role: "speaker".to_string(),
                    trigger: "direct".to_string(),
                    budget_grant_id: None,
                },
                RouteTeamDelivery {
                    id: Some("team_delivery_duplicate_two".to_string()),
                    target_participant_id: agent.id.clone(),
                    role: "observer".to_string(),
                    trigger: "mention".to_string(),
                    budget_grant_id: None,
                },
            ],
        })
        .unwrap_err();
    assert!(matches!(
        duplicate_delivery,
        SystemServiceError::Invariant(_)
    ));

    let routed = service
        .route_team_message(&RouteTeamMessage {
            id: Some("team_route_one".to_string()),
            message_id: first_message.id.clone(),
            expected_revision: 1,
            expected_lead_participant_id: None,
            mode: "hybrid".to_string(),
            outcome: "deliver".to_string(),
            actor_principal_id: "team_owner".to_string(),
            reason: "Explicit participant target".to_string(),
            metadata: Some(json!({ "policy": "test" })),
            idempotency_key: "team-route-key".to_string(),
            deliveries: vec![RouteTeamDelivery {
                id: Some("team_delivery_one".to_string()),
                target_participant_id: agent.id.clone(),
                role: "speaker".to_string(),
                trigger: "mention".to_string(),
                budget_grant_id: None,
            }],
        })
        .unwrap();
    assert!(routed.created);
    assert_eq!(routed.message.state, "routed");
    assert_eq!(routed.message.revision, 2);
    let round = routed
        .round
        .as_ref()
        .expect("deliver route must create a discussion round");
    assert_eq!(round.id, "tround_team_route_one");
    assert_eq!(round.state, "open");
    assert_eq!(round.expected_delivery_count, 1);
    assert_eq!(
        routed.message.discussion_round_id.as_deref(),
        Some(round.id.as_str())
    );
    assert_eq!(routed.deliveries.len(), 1);
    assert_eq!(routed.deliveries[0].state, "queued");
    assert_eq!(routed.deliveries[0].discussion_round_id, round.id);
    assert_eq!(routed.deliveries[0].target_session_id, agent_session.id);
    assert_eq!(routed.dispatch_jobs.len(), 1);
    assert_eq!(routed.dispatch_jobs[0].kind, "team.delivery");
    assert_eq!(routed.dispatch_jobs[0].state, "ready");
    assert_eq!(
        routed.dispatch_jobs[0].payload["teamDiscussionRoundId"],
        round.id
    );
    let admission_replay_after_route = service
        .admit_team_message(&AdmitTeamMessage {
            id: Some("team_message_one".to_string()),
            conversation_id: conversation.id.clone(),
            author_participant_id: user.id.clone(),
            parent_message_id: None,
            kind: Some("message".to_string()),
            targets: vec![TeamTarget {
                kind: "participant".to_string(),
                participant_id: Some(agent.id.clone()),
            }],
            content: json!([
                { "type": "text", "id": "part_team_1", "text": "Please review this plan." }
            ]),
            metadata: Some(json!({ "source": "system-test" })),
            idempotency_key: "team-message-key".to_string(),
        })
        .unwrap();
    assert_eq!(admission_replay_after_route, routed.message);
    assert_eq!(
        service.get_team_discussion_round(&round.id).unwrap(),
        Some(round.clone())
    );
    assert_eq!(
        service
            .list_team_discussion_rounds(&ListTeamDiscussionRounds {
                conversation_id: conversation.id.clone(),
                state: Some("open".to_string()),
                after_created_at: None,
                after_round_id: None,
                limit: Some(10),
            })
            .unwrap(),
        vec![round.clone()]
    );

    let replay = service
        .route_team_message(&RouteTeamMessage {
            id: Some("team_route_one".to_string()),
            message_id: first_message.id.clone(),
            expected_revision: 1,
            expected_lead_participant_id: None,
            mode: "hybrid".to_string(),
            outcome: "deliver".to_string(),
            actor_principal_id: "team_owner".to_string(),
            reason: "Explicit participant target".to_string(),
            metadata: Some(json!({ "policy": "test" })),
            idempotency_key: "team-route-key".to_string(),
            deliveries: vec![RouteTeamDelivery {
                id: Some("team_delivery_one".to_string()),
                target_participant_id: agent.id.clone(),
                role: "speaker".to_string(),
                trigger: "mention".to_string(),
                budget_grant_id: None,
            }],
        })
        .unwrap();
    assert!(!replay.created);
    assert_eq!(replay.decision.id, routed.decision.id);
    assert_eq!(replay.round, routed.round);
    assert_eq!(replay.deliveries[0].id, routed.deliveries[0].id);
    let changed_replay = service
        .route_team_message(&RouteTeamMessage {
            id: Some("team_route_one".to_string()),
            message_id: first_message.id.clone(),
            expected_revision: 1,
            expected_lead_participant_id: None,
            mode: "hybrid".to_string(),
            outcome: "deliver".to_string(),
            actor_principal_id: "team_owner".to_string(),
            reason: "Changed replay payload".to_string(),
            metadata: Some(json!({ "policy": "test" })),
            idempotency_key: "team-route-key".to_string(),
            deliveries: vec![RouteTeamDelivery {
                id: Some("team_delivery_one".to_string()),
                target_participant_id: agent.id.clone(),
                role: "speaker".to_string(),
                trigger: "mention".to_string(),
                budget_grant_id: None,
            }],
        })
        .unwrap_err();
    assert!(matches!(changed_replay, SystemServiceError::Invariant(_)));

    let decisions = service
        .list_team_routing_decisions(&ListTeamRoutingDecisions {
            conversation_id: Some(conversation.id.clone()),
            message_id: None,
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(decisions.len(), 1);
    let deliveries = service
        .list_team_deliveries(&ListTeamDeliveries {
            conversation_id: Some(conversation.id.clone()),
            message_id: Some(first_message.id.clone()),
            routing_decision_id: Some(routed.decision.id.clone()),
            state: Some("queued".to_string()),
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(deliveries.len(), 1);
    assert!(service
        .list_team_discussion_rounds(&ListTeamDiscussionRounds {
            conversation_id: conversation.id.clone(),
            state: None,
            after_created_at: Some(round.created_at),
            after_round_id: None,
            limit: Some(10),
        })
        .is_err());

    let blocked_message = service
        .admit_team_message(&AdmitTeamMessage {
            id: Some("team_message_blocked".to_string()),
            conversation_id: conversation.id.clone(),
            author_participant_id: user.id.clone(),
            parent_message_id: None,
            kind: None,
            targets: vec![],
            content: json!([{
                "type": "text",
                "id": "part_team_blocked",
                "text": "This message should be blocked."
            }]),
            metadata: None,
            idempotency_key: "team-message-blocked".to_string(),
        })
        .unwrap();
    let blocked = service
        .route_team_message(&RouteTeamMessage {
            id: Some("team_route_blocked".to_string()),
            message_id: blocked_message.id,
            expected_revision: 1,
            expected_lead_participant_id: None,
            mode: "hybrid".to_string(),
            outcome: "blocked".to_string(),
            actor_principal_id: "team_owner".to_string(),
            reason: "No eligible participant".to_string(),
            metadata: None,
            idempotency_key: "team-route-blocked".to_string(),
            deliveries: vec![],
        })
        .unwrap();
    assert!(blocked.round.is_none());
    assert!(blocked.deliveries.is_empty());
    assert!(blocked.dispatch_jobs.is_empty());
    assert!(blocked.message.discussion_round_id.is_none());
    let blocked_replay = service
        .route_team_message(&RouteTeamMessage {
            id: Some("team_route_blocked".to_string()),
            message_id: blocked.message.id.clone(),
            expected_revision: 1,
            expected_lead_participant_id: None,
            mode: "hybrid".to_string(),
            outcome: "blocked".to_string(),
            actor_principal_id: "team_owner".to_string(),
            reason: "No eligible participant".to_string(),
            metadata: None,
            idempotency_key: "team-route-blocked".to_string(),
            deliveries: vec![],
        })
        .unwrap();
    assert!(!blocked_replay.created);
    assert!(blocked_replay.round.is_none());

    let second_agent_session = service
        .create_session(Some("ses_team_agent_two"), None, Some("agent"), None)
        .unwrap();
    let second_agent = service
        .put_team_participant(&PutTeamParticipant {
            id: Some("team_part_agent_two".to_string()),
            conversation_id: conversation.id.clone(),
            principal_id: "agent_2".to_string(),
            kind: "agent".to_string(),
            display_name: Some("Agent Two".to_string()),
            role: Some("reviewer".to_string()),
            agent_session_id: Some(second_agent_session.id),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    let rollback_message = service
        .admit_team_message(&AdmitTeamMessage {
            id: Some("team_message_rollback".to_string()),
            conversation_id: conversation.id.clone(),
            author_participant_id: user.id.clone(),
            parent_message_id: None,
            kind: None,
            targets: vec![TeamTarget {
                kind: "all".to_string(),
                participant_id: None,
            }],
            content: json!([{
                "type": "text",
                "id": "part_team_rollback",
                "text": "This route must remain atomic."
            }]),
            metadata: None,
            idempotency_key: "team-message-rollback".to_string(),
        })
        .unwrap();
    service
        .route_team_message(&RouteTeamMessage {
            id: Some("team_route_rollback".to_string()),
            message_id: rollback_message.id.clone(),
            expected_revision: 1,
            expected_lead_participant_id: None,
            mode: "hybrid".to_string(),
            outcome: "deliver".to_string(),
            actor_principal_id: "team_owner".to_string(),
            reason: "Force a second delivery insert failure".to_string(),
            metadata: None,
            idempotency_key: "team-route-rollback".to_string(),
            deliveries: vec![
                RouteTeamDelivery {
                    id: Some("team_delivery_rollback_first".to_string()),
                    target_participant_id: agent.id.clone(),
                    role: "speaker".to_string(),
                    trigger: "direct".to_string(),
                    budget_grant_id: None,
                },
                RouteTeamDelivery {
                    id: Some("team_delivery_one".to_string()),
                    target_participant_id: second_agent.id,
                    role: "observer".to_string(),
                    trigger: "direct".to_string(),
                    budget_grant_id: None,
                },
            ],
        })
        .unwrap_err();
    let after_failed_route = service
        .get_team_message(&rollback_message.id)
        .unwrap()
        .expect("failed route must retain the admitted message");
    assert_eq!(after_failed_route.state, "admitted");
    assert_eq!(after_failed_route.revision, 1);
    assert!(service
        .get_team_routing_decision_by_message(&rollback_message.id)
        .unwrap()
        .is_none());
    assert!(service
        .list_team_deliveries(&ListTeamDeliveries {
            conversation_id: None,
            message_id: Some(rollback_message.id.clone()),
            routing_decision_id: None,
            state: None,
            limit: Some(10),
        })
        .unwrap()
        .is_empty());
    let conn = rusqlite::Connection::open(service.db_path()).unwrap();
    let rollback_round_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM team_discussion_round WHERE source_message_id = ?",
            rusqlite::params![rollback_message.id],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(rollback_round_count, 0);
    let team_events = service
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
    assert!(team_events.iter().any(|event| {
        event.event_type == "team.message.admitted"
            && event.payload["messageId"] == first_message.id
    }));
    assert!(team_events.iter().any(|event| {
        event.event_type == "team.message.routed" && event.payload["messageId"] == first_message.id
    }));
    assert!(!team_events.iter().any(|event| {
        event.event_type == "team.message.routed"
            && event.payload["messageId"] == rollback_message.id
    }));

    let conflicting_route = service
        .route_team_message(&RouteTeamMessage {
            id: Some("team_route_conflict".to_string()),
            message_id: first_message.id.clone(),
            expected_revision: 1,
            expected_lead_participant_id: None,
            mode: "hybrid".to_string(),
            outcome: "blocked".to_string(),
            actor_principal_id: "team_owner".to_string(),
            reason: "Conflicting route".to_string(),
            metadata: None,
            idempotency_key: "team-route-conflict".to_string(),
            deliveries: vec![],
        })
        .unwrap_err();
    assert!(matches!(
        conflicting_route,
        SystemServiceError::Invariant(_)
    ));

    service
        .update_team_participant_state(&UpdateTeamParticipantState {
            participant_id: agent.id.clone(),
            state: "muted".to_string(),
        })
        .unwrap();
    let muted_author = service
        .admit_team_message(&AdmitTeamMessage {
            id: None,
            conversation_id: conversation.id.clone(),
            author_participant_id: agent.id.clone(),
            parent_message_id: None,
            kind: None,
            targets: vec![],
            content: json!([{ "type": "text", "id": "part_team_muted", "text": "Muted." }]),
            metadata: None,
            idempotency_key: "team-message-muted".to_string(),
        })
        .unwrap_err();
    assert!(matches!(muted_author, SystemServiceError::Invariant(_)));

    let closed = service
        .update_team_conversation_state(&UpdateTeamConversationState {
            conversation_id: conversation.id.clone(),
            state: "closed".to_string(),
        })
        .unwrap();
    assert!(closed.closed_at.is_some());
    let closed_message = service
        .admit_team_message(&AdmitTeamMessage {
            id: None,
            conversation_id: conversation.id,
            author_participant_id: user.id,
            parent_message_id: None,
            kind: None,
            targets: vec![],
            content: json!([{ "type": "text", "id": "part_team_closed", "text": "Nope." }]),
            metadata: None,
            idempotency_key: "team-message-closed".to_string(),
        })
        .unwrap_err();
    assert!(matches!(closed_message, SystemServiceError::Invariant(_)));
}

#[test]
fn validates_canonical_public_team_text_and_resource_content() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let conversation = service
        .put_team_conversation(&PutTeamConversation {
            id: Some("team_content_contract".to_string()),
            principal_id: "team_content_owner".to_string(),
            title: None,
            mode: Some("peer".to_string()),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    let author = service
        .put_team_participant(&PutTeamParticipant {
            id: Some("team_content_author".to_string()),
            conversation_id: conversation.id.clone(),
            principal_id: "team_content_author_principal".to_string(),
            kind: "user".to_string(),
            display_name: None,
            role: None,
            agent_session_id: None,
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();

    let admitted = service
        .admit_team_message(&AdmitTeamMessage {
            id: Some("team_content_valid".to_string()),
            conversation_id: conversation.id.clone(),
            author_participant_id: author.id.clone(),
            parent_message_id: None,
            kind: None,
            targets: vec![],
            content: json!([
                {
                    "type": "text",
                    "id": "team_content_text",
                    "text": "Inspect this image",
                    "visibility": "user"
                },
                {
                    "type": "resource",
                    "id": "team_content_image",
                    "resourceId": "res_team_content_image",
                    "sha256": "a".repeat(64),
                    "sizeBytes": 128,
                    "kind": "image",
                    "mediaType": "image/png"
                }
            ]),
            metadata: None,
            idempotency_key: "team-content-valid".to_string(),
        })
        .unwrap();
    assert_eq!(admitted.content.as_array().unwrap().len(), 2);

    for (id, content) in [
        (
            "team_content_provider_metadata",
            json!([{
                "type": "text",
                "id": "team_content_private_text",
                "text": "must reject provider metadata",
                "providerMetadata": { "trace": "private" }
            }]),
        ),
        (
            "team_content_malformed_resource",
            json!([{
                "type": "resource",
                "id": "team_content_bad_image",
                "resourceId": "res_team_content_bad_image",
                "sizeBytes": 128,
                "kind": "image",
                "mediaType": "image/png"
            }]),
        ),
        (
            "team_content_tool_call",
            json!([{
                "type": "tool_call",
                "id": "team_content_private_tool",
                "toolCallId": "call_private",
                "toolName": "private_tool",
                "input": {}
            }]),
        ),
    ] {
        assert!(service
            .admit_team_message(&AdmitTeamMessage {
                id: Some(id.to_string()),
                conversation_id: conversation.id.clone(),
                author_participant_id: author.id.clone(),
                parent_message_id: None,
                kind: None,
                targets: vec![],
                content,
                metadata: None,
                idempotency_key: id.to_string(),
            })
            .is_err());
    }
}

#[test]
fn reads_team_conversation_pages_with_a_same_millisecond_stable_cursor() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let conversation = service
        .put_team_conversation(&PutTeamConversation {
            id: Some("team_page_cursor".to_string()),
            principal_id: "team_page_owner".to_string(),
            title: None,
            mode: Some("peer".to_string()),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    let participant = service
        .put_team_participant(&PutTeamParticipant {
            id: Some("team_page_author".to_string()),
            conversation_id: conversation.id.clone(),
            principal_id: "team_page_author_principal".to_string(),
            kind: "user".to_string(),
            display_name: Some("Page author".to_string()),
            role: None,
            agent_session_id: None,
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    for index in 1..=3 {
        service
            .admit_team_message(&AdmitTeamMessage {
                id: Some(format!("team_page_message_{index}")),
                conversation_id: conversation.id.clone(),
                author_participant_id: participant.id.clone(),
                parent_message_id: None,
                kind: None,
                targets: vec![],
                content: json!([{
                    "type": "text",
                    "id": format!("team_page_part_{index}"),
                    "text": format!("Page message {index}")
                }]),
                metadata: None,
                idempotency_key: format!("team-page-message-{index}"),
            })
            .unwrap();
    }
    let conn = rusqlite::Connection::open(service.db_path()).unwrap();
    conn.execute(
        "UPDATE team_message SET created_at = 42, updated_at = 42
         WHERE conversation_id = ?",
        rusqlite::params![conversation.id],
    )
    .unwrap();

    let first = service
        .read_team_conversation_page(&ReadTeamConversationPage {
            conversation_id: conversation.id.clone(),
            before_created_at: None,
            before_message_id: None,
            limit: Some(1),
        })
        .unwrap()
        .unwrap();
    assert_eq!(first.messages[0].id, "team_page_message_3");
    assert_eq!(first.participants, vec![participant.clone()]);
    let cursor = first.next_cursor.unwrap();
    assert_eq!(cursor.created_at, 42);
    assert_eq!(cursor.message_id, "team_page_message_3");

    service
        .admit_team_message(&AdmitTeamMessage {
            id: Some("team_page_message_4".to_string()),
            conversation_id: conversation.id.clone(),
            author_participant_id: participant.id.clone(),
            parent_message_id: None,
            kind: None,
            targets: vec![],
            content: json!([{
                "type": "text",
                "id": "team_page_part_4",
                "text": "Page message 4"
            }]),
            metadata: None,
            idempotency_key: "team-page-message-4".to_string(),
        })
        .unwrap();
    conn.execute(
        "UPDATE team_message SET created_at = 43, updated_at = 43 WHERE id = ?",
        rusqlite::params!["team_page_message_4"],
    )
    .unwrap();

    let second = service
        .read_team_conversation_page(&ReadTeamConversationPage {
            conversation_id: conversation.id.clone(),
            before_created_at: Some(cursor.created_at),
            before_message_id: Some(cursor.message_id),
            limit: Some(1),
        })
        .unwrap()
        .unwrap();
    assert_eq!(second.messages[0].id, "team_page_message_2");
    let second_cursor = second.next_cursor.unwrap();
    let third = service
        .read_team_conversation_page(&ReadTeamConversationPage {
            conversation_id: conversation.id.clone(),
            before_created_at: Some(second_cursor.created_at),
            before_message_id: Some(second_cursor.message_id),
            limit: Some(1),
        })
        .unwrap()
        .unwrap();
    assert_eq!(third.messages[0].id, "team_page_message_1");
    assert!(third.next_cursor.is_none());
    assert_eq!(
        [
            second.messages[0].id.as_str(),
            third.messages[0].id.as_str()
        ],
        ["team_page_message_2", "team_page_message_1"]
    );

    let fresh = service
        .read_team_conversation_page(&ReadTeamConversationPage {
            conversation_id: conversation.id.clone(),
            before_created_at: None,
            before_message_id: None,
            limit: Some(1),
        })
        .unwrap()
        .unwrap();
    assert_eq!(fresh.messages[0].id, "team_page_message_4");
    assert!(fresh.next_cursor.is_some());
    assert!(service
        .read_team_conversation_page(&ReadTeamConversationPage {
            conversation_id: conversation.id.clone(),
            before_created_at: Some(42),
            before_message_id: None,
            limit: Some(1),
        })
        .is_err());
    assert!(service
        .read_team_conversation_page(&ReadTeamConversationPage {
            conversation_id: conversation.id,
            before_created_at: None,
            before_message_id: None,
            limit: Some(51),
        })
        .is_err());
    assert!(service
        .read_team_conversation_page(&ReadTeamConversationPage {
            conversation_id: "missing_team_page".to_string(),
            before_created_at: None,
            before_message_id: None,
            limit: Some(1),
        })
        .unwrap()
        .is_none());
}
