use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::{EventScope, QueryEvents, RuntimeEvent, SystemService};

#[test]
fn appends_and_queries_events_by_session() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();

    service
        .append_event(&RuntimeEvent {
            id: "evt_1".to_string(),
            event_type: "session.input.admitted".to_string(),
            scope: EventScope {
                session_id: Some("ses_1".to_string()),
                turn_id: None,
                input_id: Some("inp_1".to_string()),
                message_id: None,
                resource_id: None,
                ..EventScope::default()
            },
            payload: json!({ "text": "hello" }),
            occurred_at: 10,
        })
        .unwrap();

    service
        .append_event(&RuntimeEvent {
            id: "evt_2".to_string(),
            event_type: "session.input.admitted".to_string(),
            scope: EventScope {
                session_id: Some("ses_2".to_string()),
                turn_id: None,
                input_id: Some("inp_2".to_string()),
                message_id: None,
                resource_id: None,
                ..EventScope::default()
            },
            payload: json!({ "text": "other" }),
            occurred_at: 11,
        })
        .unwrap();

    let events = service
        .query_events(QueryEvents {
            source_message_ids: None,
            event_type: None,
            session_id: Some("ses_1".to_string()),
            plan_proposal_id: None,
            objective_id: None,
            after_occurred_at: None,
            after_event_id: None,
            limit: Some(10),
        })
        .unwrap();

    assert_eq!(events.len(), 1);
    assert_eq!(events[0].id, "evt_1");
    assert_eq!(events[0].payload, json!({ "text": "hello" }));
}

#[test]
fn queries_message_bound_activity_before_limit_and_preserves_cursor_after_reopen() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    for index in 0..205 {
        service
            .append_event(&RuntimeEvent {
                id: format!("noise_{index}"),
                event_type: "session.message.appended".to_string(),
                scope: EventScope {
                    session_id: Some("session".to_string()),
                    message_id: Some("source".to_string()),
                    ..EventScope::default()
                },
                payload: json!({}),
                occurred_at: index,
            })
            .unwrap();
    }
    for (id, session, source) in [
        ("a", "session", "source"),
        ("b", "session", "source"),
        ("foreign", "other", "source"),
        ("wrong_source", "session", "elsewhere"),
    ] {
        service
            .append_event(&RuntimeEvent {
                id: id.to_string(),
                event_type: "context.compaction.applied".to_string(),
                scope: EventScope {
                    session_id: Some(session.to_string()),
                    message_id: Some(source.to_string()),
                    ..EventScope::default()
                },
                payload: json!({}),
                occurred_at: 300,
            })
            .unwrap();
    }
    let query = QueryEvents {
        session_id: Some("session".to_string()),
        source_message_ids: Some(vec!["source".to_string()]),
        event_type: Some("context.compaction.applied".to_string()),
        plan_proposal_id: None,
        objective_id: None,
        after_occurred_at: None,
        after_event_id: None,
        limit: Some(1),
    };
    assert_eq!(service.query_events(query.clone()).unwrap()[0].id, "a");
    drop(service);
    let service = SystemService::open(dir.path()).unwrap();
    assert_eq!(
        service
            .query_events(QueryEvents {
                after_occurred_at: Some(300),
                after_event_id: Some("a".to_string()),
                ..query.clone()
            })
            .unwrap()[0]
            .id,
        "b"
    );
    for ids in [
        vec![],
        vec!["source".to_string(); 2],
        (0..201).map(|index| index.to_string()).collect(),
    ] {
        assert!(service
            .query_events(QueryEvents {
                source_message_ids: Some(ids),
                ..query.clone()
            })
            .is_err());
    }
    assert!(service
        .query_events(QueryEvents {
            session_id: None,
            ..query
        })
        .is_err());
}

#[test]
fn queries_events_after_stable_cursor_without_skipping_same_millisecond_events() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();

    for id in ["evt_a", "evt_b", "evt_c"] {
        service
            .append_event(&RuntimeEvent {
                id: id.to_string(),
                event_type: "test.event".to_string(),
                scope: EventScope {
                    session_id: Some("ses_cursor".to_string()),
                    turn_id: None,
                    input_id: None,
                    message_id: None,
                    resource_id: None,
                    ..EventScope::default()
                },
                payload: json!({ "id": id }),
                occurred_at: 100,
            })
            .unwrap();
    }

    let first = service
        .query_events(QueryEvents {
            source_message_ids: None,
            event_type: None,
            session_id: Some("ses_cursor".to_string()),
            plan_proposal_id: None,
            objective_id: None,
            after_occurred_at: None,
            after_event_id: None,
            limit: Some(1),
        })
        .unwrap();
    assert_eq!(first[0].id, "evt_a");

    let next = service
        .query_events(QueryEvents {
            source_message_ids: None,
            event_type: None,
            session_id: Some("ses_cursor".to_string()),
            plan_proposal_id: None,
            objective_id: None,
            after_occurred_at: Some(first[0].occurred_at),
            after_event_id: Some(first[0].id.clone()),
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(
        next.iter()
            .map(|event| event.id.as_str())
            .collect::<Vec<_>>(),
        vec!["evt_b", "evt_c"]
    );

    let old_timestamp_only_cursor = service
        .query_events(QueryEvents {
            source_message_ids: None,
            event_type: None,
            session_id: Some("ses_cursor".to_string()),
            plan_proposal_id: None,
            objective_id: None,
            after_occurred_at: Some(100),
            after_event_id: None,
            limit: Some(10),
        })
        .unwrap();
    assert!(old_timestamp_only_cursor.is_empty());
}

#[test]
fn queries_events_enforcing_combined_session_plan_and_objective_scopes() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();

    for (id, session_id, plan_proposal_id, objective_id, occurred_at) in [
        ("evt_match", "ses_1", Some("plan_1"), Some("obj_1"), 10),
        ("evt_other_obj", "ses_1", Some("plan_1"), Some("obj_2"), 11),
        ("evt_other_plan", "ses_1", Some("plan_2"), Some("obj_1"), 12),
        ("evt_other_ses", "ses_2", Some("plan_1"), Some("obj_1"), 13),
    ] {
        service
            .append_event(&RuntimeEvent {
                id: id.to_string(),
                event_type: "goal.progress".to_string(),
                scope: EventScope {
                    session_id: Some(session_id.to_string()),
                    plan_proposal_id: plan_proposal_id.map(str::to_string),
                    objective_id: objective_id.map(str::to_string),
                    ..EventScope::default()
                },
                payload: json!({ "id": id }),
                occurred_at,
            })
            .unwrap();
    }

    let by_session_and_objective = service
        .query_events(QueryEvents {
            source_message_ids: None,
            event_type: None,
            session_id: Some("ses_1".to_string()),
            plan_proposal_id: None,
            objective_id: Some("obj_1".to_string()),
            after_occurred_at: None,
            after_event_id: None,
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(
        by_session_and_objective
            .iter()
            .map(|e| e.id.as_str())
            .collect::<Vec<_>>(),
        vec!["evt_match", "evt_other_plan"]
    );

    let by_all_three = service
        .query_events(QueryEvents {
            source_message_ids: None,
            event_type: None,
            session_id: Some("ses_1".to_string()),
            plan_proposal_id: Some("plan_1".to_string()),
            objective_id: Some("obj_1".to_string()),
            after_occurred_at: None,
            after_event_id: None,
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(
        by_all_three
            .iter()
            .map(|e| e.id.as_str())
            .collect::<Vec<_>>(),
        vec!["evt_match"]
    );
}
