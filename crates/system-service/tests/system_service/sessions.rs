use super::support::{
    claim_session_turn_job, start_test_turn, submit_test_turn, test_turn_request, TestTurn,
};
use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::{
    AdmitSessionInput, ListSessionAttempts, ListSessionTurns, ListSessions, RenameSession,
    SessionPageCursor, SessionScope, SessionStateTransition, SystemService, SystemServiceError,
};

#[test]
fn lists_sessions_with_filters_and_limits() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let chat = service
        .create_session(Some("ses_list_chat"), Some("Chat"), Some("chat"), None)
        .unwrap();
    let agent = service
        .create_session(Some("ses_list_agent"), Some("Agent"), Some("agent"), None)
        .unwrap();

    let all = service
        .list_sessions(&ListSessions {
            unscoped_only: false,
            kind: None,
            status: None,
            updated_before: None,
            updated_after: None,
            scope: None,
            before: None,
            limit: Some(10),
        })
        .unwrap();
    assert!(all.iter().any(|session| session.id == chat.id));
    assert!(all.iter().any(|session| session.id == agent.id));

    let agents = service
        .list_sessions(&ListSessions {
            unscoped_only: false,
            kind: Some("agent".to_string()),
            status: Some("active".to_string()),
            updated_before: None,
            updated_after: None,
            scope: None,
            before: None,
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(
        agents
            .iter()
            .map(|session| session.id.as_str())
            .collect::<Vec<_>>(),
        vec!["ses_list_agent"]
    );

    let bounded = service
        .list_sessions(&ListSessions {
            unscoped_only: false,
            kind: None,
            status: None,
            updated_before: Some(agent.updated_at + 1),
            updated_after: Some(chat.updated_at - 1),
            scope: None,
            before: None,
            limit: Some(1),
        })
        .unwrap();
    assert_eq!(bounded.len(), 1);
    assert!(bounded[0].updated_at <= agent.updated_at);
}

#[test]
fn pages_scoped_sessions_without_omissions_when_activity_timestamps_tie() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let scope = SessionScope {
        kind: "coding.repository".to_string(),
        id: "repository_tie_page".to_string(),
    };
    for id in ["ses_scope_a", "ses_scope_b", "ses_scope_c"] {
        service
            .create_session(Some(id), None, Some("agent"), Some(&scope))
            .unwrap();
    }
    service
        .create_session(
            Some("ses_scope_foreign"),
            None,
            Some("agent"),
            Some(&SessionScope {
                kind: scope.kind.clone(),
                id: "repository_foreign".to_string(),
            }),
        )
        .unwrap();

    let connection = rusqlite::Connection::open(service.db_path()).unwrap();
    connection
        .execute(
            "UPDATE session SET updated_at = 42 WHERE id IN (?, ?, ?)",
            rusqlite::params!["ses_scope_a", "ses_scope_b", "ses_scope_c"],
        )
        .unwrap();

    let first_page = service
        .list_sessions(&ListSessions {
            unscoped_only: false,
            kind: Some("agent".to_string()),
            status: Some("active".to_string()),
            updated_before: None,
            updated_after: None,
            scope: Some(scope.clone()),
            before: None,
            limit: Some(2),
        })
        .unwrap();
    assert_eq!(
        first_page
            .iter()
            .map(|session| session.id.as_str())
            .collect::<Vec<_>>(),
        vec!["ses_scope_a", "ses_scope_b"]
    );
    assert!(first_page
        .iter()
        .all(|session| session.scope == Some(scope.clone())));

    let second_page = service
        .list_sessions(&ListSessions {
            unscoped_only: false,
            kind: Some("agent".to_string()),
            status: Some("active".to_string()),
            updated_before: None,
            updated_after: None,
            scope: Some(scope.clone()),
            before: Some(SessionPageCursor {
                updated_at: first_page[1].updated_at,
                session_id: first_page[1].id.clone(),
            }),
            limit: Some(2),
        })
        .unwrap();
    assert_eq!(
        second_page
            .iter()
            .map(|session| session.id.as_str())
            .collect::<Vec<_>>(),
        vec!["ses_scope_c"]
    );
}

#[test]
fn enforces_durable_session_lifecycle_revisions_and_admission_fences() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let created = service
        .create_session(Some("ses_lifecycle"), Some("Initial"), Some("chat"), None)
        .unwrap();
    assert_eq!(created.revision, 1);
    assert_eq!(created.status, "active");

    let renamed = service
        .rename_session(&RenameSession {
            session_id: created.id.clone(),
            title: "  Durable title  ".to_string(),
            expected_revision: created.revision,
        })
        .unwrap();
    assert_eq!(renamed.title.as_deref(), Some("Durable title"));
    assert_eq!(renamed.revision, 2);

    assert!(matches!(
        service.rename_session(&RenameSession {
            session_id: created.id.clone(),
            title: "Stale".to_string(),
            expected_revision: 1,
        }),
        Err(SystemServiceError::Conflict(_))
    ));

    let archived = service
        .archive_session(&SessionStateTransition {
            session_id: created.id.clone(),
            expected_revision: renamed.revision,
        })
        .unwrap();
    assert_eq!(archived.status, "archived");
    assert_eq!(archived.revision, 3);
    assert!(archived.archived_at.is_some());

    assert!(matches!(
        service.admit_session_input(&AdmitSessionInput {
            id: Some("inp_archived".to_string()),
            session_id: created.id.clone(),
            principal_id: "principal_lifecycle".to_string(),
            idempotency_key: "lifecycle:archived".to_string(),
            input_type: Some("user".to_string()),
            content: json!([{ "type": "text", "id": "part_archived", "text": "no" }]),
            origin: None,
            intent: None,
        }),
        Err(SystemServiceError::Conflict(_))
    ));

    let archived_turn = test_turn_request(TestTurn {
        session_id: &created.id,
        input_id: "inp_archived_turn",
        turn_id: "turn_archived",
        job_id: "job_archived",
        principal_id: "principal_lifecycle",
        idempotency_key: "lifecycle:archived-turn",
        text: "no durable turn",
    });
    assert!(matches!(
        service.submit_session_turn(&archived_turn),
        Err(SystemServiceError::Conflict(_))
    ));
    assert!(service.list_session_inputs(&created.id).unwrap().is_empty());
    assert!(service
        .list_session_turns(&ListSessionTurns {
            session_id: created.id.clone(),
            state: None,
            before: None,
            limit: None,
        })
        .unwrap()
        .is_empty());
    assert!(service
        .get_job(&wanex_system_service::GetJob {
            job_id: "job_archived".to_string(),
        })
        .unwrap()
        .is_none());

    let restored = service
        .restore_session(&SessionStateTransition {
            session_id: created.id.clone(),
            expected_revision: archived.revision,
        })
        .unwrap();
    assert_eq!(restored.status, "active");
    assert_eq!(restored.revision, 4);
    assert_eq!(restored.archived_at, None);

    service
        .admit_session_input(&AdmitSessionInput {
            id: Some("inp_active".to_string()),
            session_id: created.id.clone(),
            principal_id: "principal_lifecycle".to_string(),
            idempotency_key: "lifecycle:active".to_string(),
            input_type: Some("user".to_string()),
            content: json!([{ "type": "text", "id": "part_active", "text": "yes" }]),
            origin: None,
            intent: None,
        })
        .unwrap();

    assert!(matches!(
        service.archive_session(&SessionStateTransition {
            session_id: created.id.clone(),
            expected_revision: restored.revision,
        }),
        Err(SystemServiceError::Conflict(_))
    ));

    let renamed_with_work = service
        .rename_session(&RenameSession {
            session_id: created.id.clone(),
            title: "Renamed with work".to_string(),
            expected_revision: restored.revision,
        })
        .unwrap();
    assert_eq!(renamed_with_work.revision, 5);
    assert_eq!(service.list_session_inputs(&created.id).unwrap().len(), 1);

    assert!(matches!(
        service.rename_session(&RenameSession {
            session_id: "ses_missing".to_string(),
            title: "Missing".to_string(),
            expected_revision: 1,
        }),
        Err(SystemServiceError::NotFound(_))
    ));
    assert!(matches!(
        service.rename_session(&RenameSession {
            session_id: created.id,
            title: "   ".to_string(),
            expected_revision: renamed_with_work.revision,
        }),
        Err(SystemServiceError::InvalidInput(_))
    ));
}

#[test]
fn renaming_a_running_session_preserves_execution_and_transcript() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let session = service
        .create_session(
            Some("ses_running_rename"),
            Some("Before"),
            Some("chat"),
            None,
        )
        .unwrap();
    let submitted = submit_test_turn(
        &service,
        TestTurn {
            session_id: &session.id,
            input_id: "inp_running_rename",
            turn_id: "turn_running_rename",
            job_id: "job_running_rename",
            principal_id: "principal_running_rename",
            idempotency_key: "running-rename:turn",
            text: "keep this execution immutable",
        },
    );
    let claimed = claim_session_turn_job(&service, "worker_running_rename", 60_000).unwrap();
    let started = start_test_turn(&service, &submitted, &claimed, "worker_running_rename");
    assert_eq!(started.turn.state, "running");

    let turns_before = service
        .list_session_turns(&ListSessionTurns {
            session_id: session.id.clone(),
            state: None,
            before: None,
            limit: None,
        })
        .unwrap();
    let job_before = service
        .get_job(&wanex_system_service::GetJob {
            job_id: submitted.job.id.clone(),
        })
        .unwrap();
    let attempts_before = service
        .list_session_attempts(&ListSessionAttempts {
            turn_id: submitted.turn.id.clone(),
        })
        .unwrap();
    let messages_before = service.list_session_messages(&session.id).unwrap();

    let renamed = service
        .rename_session(&RenameSession {
            session_id: session.id.clone(),
            title: "After".to_string(),
            expected_revision: session.revision,
        })
        .unwrap();
    assert_eq!(renamed.title.as_deref(), Some("After"));
    assert_eq!(renamed.revision, 2);
    assert_eq!(
        service
            .list_session_turns(&ListSessionTurns {
                session_id: session.id.clone(),
                state: None,
                before: None,
                limit: None,
            })
            .unwrap(),
        turns_before
    );
    assert_eq!(
        service
            .get_job(&wanex_system_service::GetJob {
                job_id: submitted.job.id,
            })
            .unwrap(),
        job_before
    );
    assert_eq!(
        service
            .list_session_attempts(&ListSessionAttempts {
                turn_id: submitted.turn.id,
            })
            .unwrap(),
        attempts_before
    );
    assert_eq!(
        service.list_session_messages(&session.id).unwrap(),
        messages_before
    );
}
