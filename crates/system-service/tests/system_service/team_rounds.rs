use super::{
    support::test_execution_binding,
    team_support::{
        create_multi_delivery_round_fixture, create_team_delivery_fixture,
        settle_and_project_team_delivery_success,
    },
};
use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::{
    AdmitTeamMessage, ClaimJob, MaterializeTeamDelivery, PutTeamConversation, PutTeamParticipant,
    QueryEvents, ReadTeamConversationPage, RouteTeamDelivery, RouteTeamMessage, SchedulerJobKind,
    SystemService, TeamTarget,
};

#[test]
fn rejects_a_second_open_peer_round_in_the_route_transaction() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let conversation = service
        .put_team_conversation(&PutTeamConversation {
            id: Some("team_single_peer_round".to_string()),
            principal_id: "peer_owner".to_string(),
            title: None,
            mode: Some("peer".to_string()),
            metadata: None,
            idempotency_key: Some("team-single-peer-round".to_string()),
        })
        .unwrap();
    let user = service
        .put_team_participant(&PutTeamParticipant {
            id: Some("team_single_peer_user".to_string()),
            conversation_id: conversation.id.clone(),
            principal_id: "peer_user".to_string(),
            kind: "user".to_string(),
            display_name: None,
            role: None,
            agent_session_id: None,
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();
    let session = service
        .create_session(Some("ses_single_peer_agent"), None, Some("agent"), None)
        .unwrap();
    let agent = service
        .put_team_participant(&PutTeamParticipant {
            id: Some("team_single_peer_agent".to_string()),
            conversation_id: conversation.id.clone(),
            principal_id: "peer_agent".to_string(),
            kind: "agent".to_string(),
            display_name: None,
            role: None,
            agent_session_id: Some(session.id),
            metadata: None,
            idempotency_key: None,
        })
        .unwrap();

    let admit = |id: &str| {
        service
            .admit_team_message(&AdmitTeamMessage {
                id: Some(id.to_string()),
                conversation_id: conversation.id.clone(),
                author_participant_id: user.id.clone(),
                parent_message_id: None,
                kind: None,
                targets: vec![TeamTarget {
                    kind: "participant".to_string(),
                    participant_id: Some(agent.id.clone()),
                }],
                content: json!([{ "type": "text", "id": format!("part_{id}"), "text": id }]),
                metadata: None,
                idempotency_key: format!("admit-{id}"),
            })
            .unwrap()
    };
    let first = admit("peer_message_first");
    let second = admit("peer_message_second");
    let route = |message_id: &str, key: &str| RouteTeamMessage {
        id: Some(format!("route_{key}")),
        message_id: message_id.to_string(),
        expected_revision: 1,
        expected_lead_participant_id: None,
        mode: "peer".to_string(),
        outcome: "deliver".to_string(),
        actor_principal_id: "peer_user".to_string(),
        reason: "Finite peer round".to_string(),
        metadata: None,
        idempotency_key: key.to_string(),
        deliveries: vec![RouteTeamDelivery {
            id: Some(format!("delivery_{key}")),
            target_participant_id: agent.id.clone(),
            role: "speaker".to_string(),
            trigger: "round".to_string(),
            budget_grant_id: None,
        }],
    };

    let first_route = route(&first.id, "peer-route-first");
    service.route_team_message(&first_route).unwrap();
    let error = service
        .route_team_message(&route(&second.id, "peer-route-second"))
        .unwrap_err();
    assert!(error
        .to_string()
        .contains("peer team conversation already has an open round"));
    assert!(!service.route_team_message(&first_route).unwrap().created);
}

#[test]
fn closes_a_multi_participant_round_only_after_every_opportunity_is_terminal() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let fixtures = create_multi_delivery_round_fixture(&service, "round_partial", 2);
    let round_id = fixtures[0].round_id.clone();

    let claimed_dispatch = service
        .claim_job(&ClaimJob {
            worker_id: "round_partial_materializer".to_string(),
            lease_ms: 60_000,
            kinds: Some(vec![SchedulerJobKind::TeamDelivery]),
            queues: None,
        })
        .unwrap()
        .unwrap();
    let first = fixtures
        .iter()
        .find(|fixture| fixture.dispatch_job_id == claimed_dispatch.id)
        .unwrap();
    let second = fixtures
        .iter()
        .find(|fixture| fixture.dispatch_job_id != claimed_dispatch.id)
        .unwrap();
    let materialized = service
        .materialize_team_delivery(&MaterializeTeamDelivery {
            delivery_id: first.delivery_id.clone(),
            dispatch_job_id: first.dispatch_job_id.clone(),
            worker_id: "round_partial_materializer".to_string(),
            lease_token: claimed_dispatch.lease_token.unwrap(),
            execution_binding: test_execution_binding("round_partial"),
            max_steps: Some(8),
            child_priority: Some(2),
        })
        .unwrap();
    settle_and_project_team_delivery_success(&service, first, &materialized, "round_partial");

    let still_open = service
        .get_team_discussion_round(&round_id)
        .unwrap()
        .unwrap();
    assert_eq!(still_open.state, "open");
    assert!(still_open.result.is_none());
    service
        .cancel_job(&wanex_system_service::CancelJob {
            job_id: second.dispatch_job_id.clone(),
            reason: "participant opportunity withdrawn".to_string(),
        })
        .unwrap()
        .unwrap();

    let closed = service
        .get_team_discussion_round(&round_id)
        .unwrap()
        .unwrap();
    assert_eq!(closed.state, "closed");
    assert_eq!(closed.outcome.as_deref(), Some("partial"));
    assert_eq!(
        closed.result,
        Some(wanex_system_service::TeamDiscussionRoundResult {
            expected: 2,
            responded: 1,
            passed: 0,
            failed: 0,
            cancelled: 1,
        })
    );
    assert!(closed.closed_at.is_some());
    let page = service
        .read_team_conversation_page(&ReadTeamConversationPage {
            conversation_id: fixtures[0].conversation_id.clone(),
            before_created_at: None,
            before_message_id: None,
            limit: Some(10),
        })
        .unwrap()
        .unwrap();
    assert_eq!(page.messages.len(), 2);
    assert_eq!(page.participants.len(), 3);
    assert_eq!(page.routing_decisions.len(), 1);
    assert_eq!(page.rounds, vec![closed.clone()]);
    assert_eq!(page.deliveries.len(), 2);
    assert!(page.next_cursor.is_none());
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
    assert_eq!(
        events
            .iter()
            .filter(|event| {
                event.event_type == "team.discussion_round.closed"
                    && event.payload["discussionRoundId"] == round_id
            })
            .count(),
        1
    );
}

#[test]
fn rolls_back_delivery_cancellation_when_round_closure_fails() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let fixture = create_team_delivery_fixture(&service, "round_closure_rollback");
    let conn = rusqlite::Connection::open(service.db_path()).unwrap();
    conn.execute_batch(
        "CREATE TRIGGER fail_team_round_closure
         BEFORE UPDATE OF state ON team_discussion_round
         WHEN NEW.state = 'closed'
         BEGIN
           SELECT RAISE(ABORT, 'forced team round closure failure');
         END;",
    )
    .unwrap();

    assert!(service
        .cancel_job(&wanex_system_service::CancelJob {
            job_id: fixture.dispatch_job_id.clone(),
            reason: "exercise atomic closure".to_string(),
        })
        .is_err());
    assert_eq!(
        service
            .get_job(&wanex_system_service::GetJob {
                job_id: fixture.dispatch_job_id.clone(),
            })
            .unwrap()
            .unwrap()
            .state,
        "ready"
    );
    assert_eq!(
        service
            .get_team_delivery_materialization_context(&fixture.delivery_id)
            .unwrap()
            .unwrap()
            .delivery
            .state,
        "queued"
    );
    assert_eq!(
        service
            .get_team_discussion_round(&fixture.round_id)
            .unwrap()
            .unwrap()
            .state,
        "open"
    );

    conn.execute_batch("DROP TRIGGER fail_team_round_closure;")
        .unwrap();
    service
        .cancel_job(&wanex_system_service::CancelJob {
            job_id: fixture.dispatch_job_id,
            reason: "exercise atomic closure".to_string(),
        })
        .unwrap()
        .unwrap();
    let closed = service
        .get_team_discussion_round(&fixture.round_id)
        .unwrap()
        .unwrap();
    assert_eq!(closed.state, "closed");
    assert_eq!(closed.outcome.as_deref(), Some("cancelled"));
}
