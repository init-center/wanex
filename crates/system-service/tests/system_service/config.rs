use super::{
    media_support::media_generation_binding_with_secret,
    support::{test_execution_binding_with_secret, test_turn_request, TestTurn},
};
use serde_json::json;
use std::sync::{Arc, Barrier};
use tempfile::tempdir;
use wanex_system_service::{ConfigMutationCondition, QueryEvents, SystemService};

#[test]
fn commits_large_config_graphs_atomically_and_rejects_excess_entries() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let puts: Vec<_> = (0..2048)
        .map(|index| (format!("provider-graph.{index}"), json!({"revision": 1})))
        .collect();
    let conditions: Vec<_> = puts
        .iter()
        .map(|(key, _)| ConfigMutationCondition {
            key: key.clone(),
            expected_revision: None,
        })
        .collect();
    let created = service
        .compare_and_apply_config_mutations(&conditions, &puts, &[])
        .unwrap();
    assert!(created.applied);
    assert_eq!(created.entries.len(), 2048);

    let mut stale: Vec<_> = conditions
        .iter()
        .map(|condition| ConfigMutationCondition {
            key: condition.key.clone(),
            expected_revision: Some(1),
        })
        .collect();
    stale[2047].expected_revision = Some(2);
    let replacements: Vec<_> = puts
        .iter()
        .map(|(key, _)| (key.clone(), json!({"revision": 2})))
        .collect();
    let rejected = service
        .compare_and_apply_config_mutations(&stale, &replacements, &[])
        .unwrap();
    assert!(!rejected.applied);
    assert_eq!(rejected.conflicts.len(), 1);
    assert_eq!(
        service.get_config("provider-graph.0").unwrap(),
        Some(json!({"revision": 1}))
    );

    let mut excess = puts.clone();
    excess.push(("provider-graph.excess".to_string(), json!(true)));
    assert!(service.apply_config_mutations(&excess, &[]).is_err());
    assert!(service
        .get_config("provider-graph.excess")
        .unwrap()
        .is_none());
    let mut excess_conditions = stale;
    excess_conditions.push(ConfigMutationCondition {
        key: "provider-graph.excess".to_string(),
        expected_revision: None,
    });
    assert!(service
        .compare_and_apply_config_mutations(&excess_conditions, &replacements, &[])
        .is_err());
}

#[test]
fn upserts_and_reads_config_json() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();

    service
        .put_config(
            "provider.default",
            &json!({ "id": "deepseek", "apiKey": "sk-secret" }),
        )
        .unwrap();
    service
        .put_config("provider.default", &json!({ "id": "openai" }))
        .unwrap();

    let value = service.get_config("provider.default").unwrap();

    assert_eq!(value, Some(json!({ "id": "openai" })));
    let entry = service
        .get_config_entry("provider.default")
        .unwrap()
        .unwrap();
    assert_eq!(entry.revision, 2);
    assert_eq!(entry.value, json!({ "id": "openai" }));

    let events = service
        .query_events(QueryEvents {
            source_message_ids: None,
            event_type: None,
            session_id: None,
            plan_proposal_id: None,
            objective_id: None,
            after_occurred_at: None,
            after_event_id: None,
            limit: Some(10),
        })
        .unwrap();
    let config_events = events
        .iter()
        .filter(|event| event.event_type == "config.updated")
        .collect::<Vec<_>>();

    assert_eq!(config_events.len(), 2);
    assert_eq!(
        config_events[0].payload.get("key"),
        Some(&json!("provider.default"))
    );
    assert!(config_events[0].payload.get("updatedAt").is_some());
    assert!(config_events[0].payload.get("value").is_none());
    assert!(config_events[0].payload.get("apiKey").is_none());
    assert!(!config_events[0].payload.to_string().contains("sk-secret"));
    assert_eq!(config_events[0].payload.get("revision"), Some(&json!(1)));
    assert_eq!(config_events[1].payload.get("revision"), Some(&json!(2)));
}

#[test]
fn conditionally_creates_config_once_and_reports_stale_evidence() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let key = "schedule.occurrence.definition-1.2026-08-19T12:00:00Z";
    let condition = ConfigMutationCondition {
        key: key.to_string(),
        expected_revision: None,
    };

    let created = service
        .compare_and_apply_config_mutations(
            std::slice::from_ref(&condition),
            &[(key.to_string(), json!({ "claimant": "first" }))],
            &[],
        )
        .unwrap();
    assert!(created.applied);
    assert!(created.conflicts.is_empty());
    assert_eq!(created.entries.len(), 1);
    assert_eq!(created.entries[0].revision, 1);

    let stale = service
        .compare_and_apply_config_mutations(
            &[condition],
            &[(key.to_string(), json!({ "claimant": "second" }))],
            &[],
        )
        .unwrap();
    assert!(!stale.applied);
    assert!(stale.entries.is_empty());
    assert_eq!(stale.conflicts.len(), 1);
    assert_eq!(stale.conflicts[0].expected_revision, None);
    assert_eq!(stale.conflicts[0].current.as_ref().unwrap().revision, 1);
    assert_eq!(
        service.get_config(key).unwrap(),
        Some(json!({ "claimant": "first" }))
    );
}

#[test]
fn rejects_conditional_config_batches_atomically_on_any_stale_revision() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .put_config("schedule.definition.alpha", &json!({ "enabled": true }))
        .unwrap();
    service
        .put_config("schedule.definition.beta", &json!({ "enabled": true }))
        .unwrap();
    service
        .put_config("schedule.definition.beta", &json!({ "enabled": false }))
        .unwrap();

    let result = service
        .compare_and_apply_config_mutations(
            &[
                ConfigMutationCondition {
                    key: "schedule.definition.alpha".to_string(),
                    expected_revision: Some(1),
                },
                ConfigMutationCondition {
                    key: "schedule.definition.beta".to_string(),
                    expected_revision: Some(1),
                },
            ],
            &[
                (
                    "schedule.definition.alpha".to_string(),
                    json!({ "enabled": false }),
                ),
                (
                    "schedule.definition.beta".to_string(),
                    json!({ "enabled": true }),
                ),
            ],
            &[],
        )
        .unwrap();

    assert!(!result.applied);
    assert_eq!(result.conflicts.len(), 1);
    assert_eq!(result.conflicts[0].key, "schedule.definition.beta");
    assert_eq!(result.conflicts[0].current.as_ref().unwrap().revision, 2);
    assert_eq!(
        service.get_config("schedule.definition.alpha").unwrap(),
        Some(json!({ "enabled": true }))
    );
    assert_eq!(
        service.get_config("schedule.definition.beta").unwrap(),
        Some(json!({ "enabled": false }))
    );
}

#[test]
fn conditionally_deletes_config_and_pages_by_prefix() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    for suffix in ["alpha", "beta", "gamma"] {
        service
            .put_config(
                &format!("schedule.definition.{suffix}"),
                &json!({ "id": suffix }),
            )
            .unwrap();
    }
    service
        .put_config("provider.default", &json!({ "id": "unrelated" }))
        .unwrap();

    let first_page = service
        .list_config_entries("schedule.definition.", None, Some(2))
        .unwrap();
    assert_eq!(
        first_page
            .iter()
            .map(|entry| entry.key.as_str())
            .collect::<Vec<_>>(),
        ["schedule.definition.alpha", "schedule.definition.beta"]
    );
    let second_page = service
        .list_config_entries("schedule.definition.", Some(&first_page[1].key), Some(2))
        .unwrap();
    assert_eq!(second_page.len(), 1);
    assert_eq!(second_page[0].key, "schedule.definition.gamma");

    let deleted = service
        .compare_and_apply_config_mutations(
            &[ConfigMutationCondition {
                key: "schedule.definition.beta".to_string(),
                expected_revision: Some(1),
            }],
            &[],
            &["schedule.definition.beta".to_string()],
        )
        .unwrap();
    assert!(deleted.applied);
    assert!(deleted.entries.is_empty());
    assert_eq!(
        service
            .get_config_entry("schedule.definition.beta")
            .unwrap(),
        None
    );

    let repeated = service
        .compare_and_apply_config_mutations(
            &[ConfigMutationCondition {
                key: "schedule.definition.beta".to_string(),
                expected_revision: Some(1),
            }],
            &[],
            &["schedule.definition.beta".to_string()],
        )
        .unwrap();
    assert!(!repeated.applied);
    assert_eq!(repeated.conflicts[0].current, None);
}

#[test]
fn permits_only_one_concurrent_config_occurrence_claim() {
    let dir = tempdir().unwrap();
    let root = dir.path().to_path_buf();
    let seed = SystemService::open(&root).unwrap();
    seed.put_config(
        "schedule.definition.daily",
        &json!({ "expression": "0 9 * * *" }),
    )
    .unwrap();

    let barrier = Arc::new(Barrier::new(3));
    let handles = (0..2)
        .map(|claimant| {
            let root = root.clone();
            let barrier = Arc::clone(&barrier);
            std::thread::spawn(move || {
                let service = SystemService::open(root).unwrap();
                barrier.wait();
                service
                    .compare_and_apply_config_mutations(
                        &[
                            ConfigMutationCondition {
                                key: "schedule.definition.daily".to_string(),
                                expected_revision: Some(1),
                            },
                            ConfigMutationCondition {
                                key: "schedule.occurrence.daily.2026-08-20".to_string(),
                                expected_revision: None,
                            },
                        ],
                        &[(
                            "schedule.occurrence.daily.2026-08-20".to_string(),
                            json!({ "claimant": claimant }),
                        )],
                        &[],
                    )
                    .unwrap()
            })
        })
        .collect::<Vec<_>>();
    barrier.wait();

    let results = handles
        .into_iter()
        .map(|handle| handle.join().unwrap())
        .collect::<Vec<_>>();
    assert_eq!(results.iter().filter(|result| result.applied).count(), 1);
    assert_eq!(results.iter().filter(|result| !result.applied).count(), 1);
    let stored = seed
        .get_config("schedule.occurrence.daily.2026-08-20")
        .unwrap()
        .unwrap();
    assert!(stored == json!({ "claimant": 0 }) || stored == json!({ "claimant": 1 }));
}

#[test]
fn applies_config_mutations_atomically_and_redacts_events() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    service
        .put_config("config.old", &json!({ "secret": "old" }))
        .unwrap();

    service
        .apply_config_mutations(
            &[
                ("config.first".to_string(), json!({ "secret": "first" })),
                ("config.second".to_string(), json!({ "secret": "second" })),
            ],
            &["config.old".to_string()],
        )
        .unwrap();

    assert_eq!(
        service.get_config("config.first").unwrap(),
        Some(json!({ "secret": "first" }))
    );
    assert_eq!(
        service.get_config("config.second").unwrap(),
        Some(json!({ "secret": "second" }))
    );
    assert_eq!(service.get_config("config.old").unwrap(), None);

    let events = service
        .query_events(QueryEvents {
            source_message_ids: None,
            event_type: None,
            session_id: None,
            plan_proposal_id: None,
            objective_id: None,
            after_occurred_at: None,
            after_event_id: None,
            limit: Some(10),
        })
        .unwrap();
    let mutation_events = events
        .iter()
        .filter(|event| event.event_type == "config.updated")
        .collect::<Vec<_>>();
    assert_eq!(mutation_events.len(), 4);
    assert!(mutation_events
        .iter()
        .all(|event| !event.payload.to_string().contains("secret")));
}

#[test]
fn retains_secret_references_until_durable_execution_is_settled() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let secret_ref = "wanex-keychain://namespace/provider.revision";
    service
        .create_session(Some("ses_secret_liveness"), None, Some("agent"), None)
        .unwrap();
    let mut request = test_turn_request(TestTurn {
        session_id: "ses_secret_liveness",
        input_id: "inp_secret_liveness",
        turn_id: "turn_secret_liveness",
        job_id: "job_secret_liveness",
        principal_id: "user_secret_liveness",
        idempotency_key: "idem_secret_liveness",
        text: "retain the exact credential",
    });
    request.execution_binding = test_execution_binding_with_secret("secret_liveness", secret_ref);
    service.submit_session_turn(&request).unwrap();

    assert!(service.has_live_secret_reference(secret_ref).unwrap());
    let conn = rusqlite::Connection::open(service.db_path()).unwrap();
    conn.execute(
        "UPDATE session_turn SET state = 'recovery_required' WHERE id = ?",
        ["turn_secret_liveness"],
    )
    .unwrap();
    assert!(service.has_live_secret_reference(secret_ref).unwrap());
    conn.execute(
        "UPDATE session_turn SET state = 'succeeded', finished_at = 1 WHERE id = ?",
        ["turn_secret_liveness"],
    )
    .unwrap();
    assert!(!service.has_live_secret_reference(secret_ref).unwrap());
}

#[test]
fn retains_media_secret_references_until_generation_is_settled() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let secret_ref = "wanex-keychain://namespace/media.revision";
    let submitted = service
        .submit_media_generation(&wanex_system_service::SubmitMediaGenerationOperation {
            id: Some("media-operation-secret-liveness".to_string()),
            job_id: Some("media-job-secret-liveness".to_string()),
            principal_id: "media-secret-user".to_string(),
            idempotency_key: "media-secret-liveness".to_string(),
            binding: media_generation_binding_with_secret("secret-liveness", secret_ref),
            priority: None,
        })
        .unwrap();

    assert!(service.has_live_secret_reference(secret_ref).unwrap());
    let cancelled = service
        .request_media_generation_cancel(&wanex_system_service::RequestMediaGenerationCancel {
            operation_id: submitted.operation.id,
            reason: "finish secret liveness test".to_string(),
        })
        .unwrap()
        .unwrap();
    assert_eq!(cancelled.state, "cancelled");
    assert!(!service.has_live_secret_reference(secret_ref).unwrap());
}

#[test]
fn rejects_the_entire_config_batch_when_mutation_keys_conflict() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();

    let error = service
        .apply_config_mutations(
            &[("config.same".to_string(), json!({ "value": 1 }))],
            &["config.same".to_string()],
        )
        .unwrap_err();

    assert!(error.to_string().contains("keys must be unique"));
    assert_eq!(service.get_config("config.same").unwrap(), None);
}
