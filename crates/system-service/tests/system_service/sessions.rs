use super::support::{
    claim_session_turn_job, settle_test_turn_success, start_test_turn, submit_test_turn,
    test_turn_request, TestTurn,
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

#[test]
fn automatic_title_is_one_shot_durable_and_preserves_activity_order() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .create_session_with_title_source(
            Some("ses_title"),
            Some("provisional"),
            Some("agent"),
            None,
            Some("fallback"),
        )
        .unwrap();
    submit_test_turn(
        &service,
        TestTurn {
            session_id: "ses_title",
            input_id: "inp_title",
            turn_id: "turn_title",
            job_id: "job_title",
            principal_id: "user",
            idempotency_key: "title",
            text: "A long request",
        },
    );
    let before = service.get_session("ses_title").unwrap().unwrap();
    assert!(service
        .claim_session_title(
            "ses_title",
            "inp_title",
            "turn_title",
            "title_1",
            "provisional"
        )
        .unwrap());
    assert!(!service
        .claim_session_title(
            "ses_title",
            "inp_title",
            "turn_title",
            "title_2",
            "provisional"
        )
        .unwrap());
    drop(service);
    let service = SystemService::open(dir.path()).unwrap();
    assert!(!service
        .claim_session_title(
            "ses_title",
            "inp_title",
            "turn_title",
            "title_3",
            "provisional"
        )
        .unwrap());
    assert!(service
        .finish_session_title("ses_title", "wrong", Some("wrong"))
        .unwrap()
        .is_none());
    let saved = service
        .finish_session_title("ses_title", "title_1", Some("具体任务标题"))
        .unwrap()
        .unwrap();
    assert_eq!(saved.title.as_deref(), Some("具体任务标题"));
    assert_eq!(saved.updated_at, before.updated_at);
    assert_eq!(saved.revision, before.revision + 1);
    assert!(service
        .finish_session_title("ses_title", "title_1", Some("duplicate"))
        .unwrap()
        .is_none());
}

#[test]
fn manual_titles_and_same_text_renames_revoke_automatic_results() {
    for rename_before_claim in [false, true] {
        let dir = tempdir().unwrap();
        let service = SystemService::open(dir.path()).unwrap();
        service
            .create_session_with_title_source(
                Some("ses_title"),
                Some("same title"),
                Some("agent"),
                None,
                Some("fallback"),
            )
            .unwrap();
        submit_test_turn(
            &service,
            TestTurn {
                session_id: "ses_title",
                input_id: "inp_title",
                turn_id: "turn_title",
                job_id: "job_title",
                principal_id: "user",
                idempotency_key: "title",
                text: "A request",
            },
        );
        if !rename_before_claim {
            assert!(service
                .claim_session_title(
                    "ses_title",
                    "inp_title",
                    "turn_title",
                    "title_1",
                    "fallback"
                )
                .unwrap());
        }
        let before = service.get_session("ses_title").unwrap().unwrap();
        service
            .rename_session(&RenameSession {
                session_id: "ses_title".into(),
                title: "same title".into(),
                expected_revision: before.revision,
            })
            .unwrap();
        assert!(!service
            .claim_session_title(
                "ses_title",
                "inp_title",
                "turn_title",
                "title_2",
                "fallback"
            )
            .unwrap());
        assert!(service
            .finish_session_title("ses_title", "title_1", Some("late generated title"))
            .unwrap()
            .is_none());
        assert_eq!(
            service
                .get_session("ses_title")
                .unwrap()
                .unwrap()
                .title
                .as_deref(),
            Some("same title")
        );
    }
}

#[test]
fn failed_title_claims_are_consumed_and_explicit_or_scoped_titles_are_protected() {
    for (suffix, title, scope, eligible) in [
        ("empty", None, None, true),
        ("named", Some("Chosen name"), None, false),
        (
            "scoped",
            None,
            Some(SessionScope {
                kind: "team".into(),
                id: "group".into(),
            }),
            false,
        ),
    ] {
        let dir = tempdir().unwrap();
        let service = SystemService::open(dir.path()).unwrap();
        service
            .create_session(Some("ses_title"), title, Some("agent"), scope.as_ref())
            .unwrap();
        submit_test_turn(
            &service,
            TestTurn {
                session_id: "ses_title",
                input_id: "inp_title",
                turn_id: "turn_title",
                job_id: "job_title",
                principal_id: "user",
                idempotency_key: suffix,
                text: "A request",
            },
        );
        assert_eq!(
            service
                .claim_session_title(
                    "ses_title",
                    "inp_title",
                    "turn_title",
                    "title_1",
                    "Visible fallback"
                )
                .unwrap(),
            eligible
        );
        assert!(service
            .finish_session_title("ses_title", "title_1", None)
            .unwrap()
            .is_none());
        assert!(!service
            .claim_session_title(
                "ses_title",
                "inp_title",
                "turn_title",
                "title_retry",
                "Visible fallback"
            )
            .unwrap());
        if eligible {
            assert_eq!(
                service
                    .get_session("ses_title")
                    .unwrap()
                    .unwrap()
                    .title
                    .as_deref(),
                Some("Visible fallback")
            );
        }
    }
}

#[test]
fn title_results_are_fenced_by_exact_input_and_history_and_old_titles_are_not_backfilled() {
    for scenario in ["legacy", "edited_before_claim", "edited_after_claim"] {
        let dir = tempdir().unwrap();
        let service = SystemService::open(dir.path()).unwrap();
        service
            .create_session_with_title_source(
                Some("ses_title"),
                Some("fallback"),
                Some("agent"),
                None,
                Some("fallback"),
            )
            .unwrap();
        let submitted = submit_test_turn(
            &service,
            TestTurn {
                session_id: "ses_title",
                input_id: "inp_title",
                turn_id: "turn_title",
                job_id: "job_title",
                principal_id: "user",
                idempotency_key: "title",
                text: "A request",
            },
        );
        assert!(!service
            .claim_session_title(
                "ses_title",
                "wrong_input",
                "turn_title",
                "title_wrong",
                "fallback"
            )
            .unwrap());
        if scenario != "legacy" {
            if scenario == "edited_after_claim" {
                assert!(service
                    .claim_session_title(
                        "ses_title",
                        "inp_title",
                        "turn_title",
                        "title_1",
                        "fallback"
                    )
                    .unwrap());
            }
            settle_test_turn_success(&service, &submitted, "title_worker");
            let source = service.list_session_messages("ses_title").unwrap()[0].clone();
            let mut edit = test_turn_request(TestTurn {
                session_id: "ses_title",
                input_id: "inp_title_edit",
                turn_id: "turn_title_edit",
                job_id: "job_title_edit",
                principal_id: "user",
                idempotency_key: "title_edit",
                text: "A revised request",
            });
            edit.history_revision = Some(wanex_system_service::SessionHistoryRevisionRequest {
                source_message_id: source.id,
                expected_latest_turn_id: submitted.turn.id,
            });
            service.submit_session_turn(&edit).unwrap();
            assert!(!service
                .claim_session_title(
                    "ses_title",
                    "inp_title",
                    "turn_title",
                    "title_late_claim",
                    "fallback"
                )
                .unwrap());
            assert!(service
                .finish_session_title("ses_title", "title_1", Some("stale result"))
                .unwrap()
                .is_none());
        } else {
            service
                .apply_config_mutations(&[], &["session.title.ses_title".into()])
                .unwrap();
            assert!(!service
                .claim_session_title(
                    "ses_title",
                    "inp_title",
                    "turn_title",
                    "title_1",
                    "fallback"
                )
                .unwrap());
        }
        assert_eq!(
            service
                .get_session("ses_title")
                .unwrap()
                .unwrap()
                .title
                .as_deref(),
            Some("fallback")
        );
    }
}

#[test]
fn permanently_delete_archived_session_fences_restore_and_late_writes() {
    use wanex_system_service::{EventScope, RuntimeEvent};
    let directory = tempdir().unwrap();
    let service = SystemService::open(directory.path()).unwrap();
    let session = service
        .create_session(
            Some("delete_parent"),
            Some("Private history"),
            Some("agent"),
            None,
        )
        .unwrap();
    let scoped = service
        .create_session(
            Some("scoped_agent"),
            None,
            Some("agent"),
            Some(&SessionScope {
                kind: "team".into(),
                id: "other_team".into(),
            }),
        )
        .unwrap();
    let archived_scoped = service
        .archive_session(&SessionStateTransition {
            session_id: scoped.id.clone(),
            expected_revision: scoped.revision,
        })
        .unwrap();
    assert!(service
        .delete_archived_session(&SessionStateTransition {
            session_id: scoped.id,
            expected_revision: archived_scoped.revision
        })
        .is_err());

    let active = SessionStateTransition {
        session_id: session.id.clone(),
        expected_revision: session.revision,
    };
    assert!(service.delete_archived_session(&active).is_err());
    let turn = submit_test_turn(
        &service,
        TestTurn {
            session_id: &session.id,
            input_id: "delete_input",
            turn_id: "delete_turn",
            job_id: "delete_job",
            principal_id: "user",
            idempotency_key: "delete",
            text: "Private message",
        },
    );
    settle_test_turn_success(&service, &turn, "delete_worker");
    let archived = service.archive_session(&active).unwrap();
    assert!(service.delete_archived_session(&active).is_err());
    assert_eq!(service.get_session(&session.id).unwrap().unwrap(), archived);
    let restored = service
        .restore_session(&SessionStateTransition {
            session_id: session.id.clone(),
            expected_revision: archived.revision,
        })
        .unwrap();
    let archived = service
        .archive_session(&SessionStateTransition {
            session_id: session.id.clone(),
            expected_revision: restored.revision,
        })
        .unwrap();
    let request = SessionStateTransition {
        session_id: session.id.clone(),
        expected_revision: archived.revision,
    };
    service.delete_archived_session(&request).unwrap();
    assert!(service.restore_session(&request).is_err());
    assert!(service.get_session(&session.id).unwrap().is_none());
    assert!(service
        .get_job(&wanex_system_service::GetJob {
            job_id: "delete_job".into()
        })
        .unwrap()
        .is_none());
    assert!(service.list_session_inputs(&session.id).unwrap().is_empty());
    assert!(service
        .append_event(&RuntimeEvent {
            id: "late_accounting".into(),
            event_type: "provider.call.accounted".into(),
            scope: EventScope {
                session_id: Some(session.id.clone()),
                ..EventScope::default()
            },
            payload: json!({}),
            occurred_at: 1,
        })
        .is_err());
    assert!(service
        .create_session(Some(&session.id), None, Some("agent"), None)
        .is_err());
    drop(service);
    let reopened = SystemService::open(directory.path()).unwrap();
    reopened.delete_archived_session(&request).unwrap();
    assert!(reopened.get_session(&session.id).unwrap().is_none());
    let db = rusqlite::Connection::open(reopened.db_path()).unwrap();
    for table in [
        "session_input",
        "session_message",
        "session_turn",
        "session_attempt",
        "provider_invocation",
        "event_log",
    ] {
        let count: i64 = db
            .query_row(
                &format!(
                    "SELECT count(*) FROM {table} WHERE {}session_id = ?",
                    if table == "event_log" { "scope_" } else { "" }
                ),
                [&session.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 0, "{table}");
    }
}

#[test]
fn archived_delete_unlinks_exclusive_bytes_and_keeps_other_owners() {
    use wanex_system_service::IngestResource;
    let directory = tempdir().unwrap();
    let service = SystemService::open(directory.path()).unwrap();
    let ingest = |text: &str| {
        service
            .ingest_resource(&IngestResource {
                id: None,
                logical_path: None,
                content: text.as_bytes().to_vec(),
                media_type: Some("text/plain".into()),
                kind: Some("document".into()),
                origin: Some("user_upload".into()),
                label: None,
                source: None,
                metadata: None,
                width: None,
                height: None,
                duration_ms: None,
                expected_sha256: None,
            })
            .unwrap()
    };
    let private = ingest("private bytes");
    assert!(service
        .write_atomic_file(&private.logical_path, b"replacement", None)
        .is_err());
    let shared = ingest("shared bytes");
    let drafted = ingest("other draft bytes");
    service
        .put_config("other-owner-draft", &json!({ "resourceId": drafted.id }))
        .unwrap();
    let workspace_file = directory.path().join("user-workspace-file");
    std::fs::write(&workspace_file, "preserve workspace").unwrap();
    let archive = |id: &str, resources: &[&wanex_system_service::ResourceRecord]| {
        let session = service
            .create_session(Some(id), None, Some("agent"), None)
            .unwrap();
        let mut turn = test_turn_request(TestTurn {
            session_id: id,
            input_id: &format!("input_{id}"),
            turn_id: &format!("turn_{id}"),
            job_id: &format!("job_{id}"),
            principal_id: "user",
            idempotency_key: id,
            text: "Attachment message",
        });
        for resource in resources {
            turn.content.as_array_mut().unwrap().push(json!({
                "id": format!("part_{}", resource.id), "type": "resource", "resourceId": resource.id, "resourceKind": resource.kind,
                "mediaType": resource.media_type, "sha256": resource.sha256, "sizeBytes": resource.size_bytes
            }));
        }
        let receipt = service.submit_session_turn(&turn).unwrap();
        settle_test_turn_success(&service, &receipt, "purge_worker");
        let archived = service
            .archive_session(&SessionStateTransition {
                session_id: id.into(),
                expected_revision: session.revision,
            })
            .unwrap();
        SessionStateTransition {
            session_id: id.into(),
            expected_revision: archived.revision,
        }
    };
    let first = archive("first_owner", &[&private, &shared, &drafted]);
    let last = archive("last_owner", &[&shared]);
    let file = |resource: &wanex_system_service::ResourceRecord| {
        directory.path().join("files").join(&resource.logical_path)
    };
    assert_eq!(std::fs::read(file(&private)).unwrap(), b"private bytes");
    service.delete_archived_session(&first).unwrap();
    assert!(service.get_resource(&private.id).unwrap().is_none());
    assert!(!file(&private).exists());
    assert!(service.get_resource(&shared.id).unwrap().is_some());
    assert_eq!(std::fs::read(file(&shared)).unwrap(), b"shared bytes");
    assert_eq!(std::fs::read(file(&drafted)).unwrap(), b"other draft bytes");
    assert_eq!(
        std::fs::read(&workspace_file).unwrap(),
        b"preserve workspace"
    );

    // Force an unlink failure after commit, then simulate reopening the service.
    let blocked = file(&shared);
    std::fs::remove_file(&blocked).unwrap();
    std::fs::create_dir(&blocked).unwrap();
    assert!(service.delete_archived_session(&last).is_err());
    assert!(service.get_session(&last.session_id).unwrap().is_none());
    assert!(service.get_resource(&shared.id).unwrap().is_none());
    std::fs::remove_dir(&blocked).unwrap();
    std::fs::write(&blocked, "shared bytes").unwrap();
    drop(service);
    let reopened = SystemService::open(directory.path()).unwrap();
    assert!(!blocked.exists(), "startup must finish the prior unlink");
    reopened.delete_archived_session(&last).unwrap();
    assert!(reopened.get_resource(&drafted.id).unwrap().is_some());
    assert_eq!(
        std::fs::read(&workspace_file).unwrap(),
        b"preserve workspace"
    );
}
