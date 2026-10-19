use serde_json::json;
use tempfile::tempdir;
use wanex_system_service::{
    ActivatePluginInstall, GetPluginInstall, GetPluginManifest, ListPluginInstalls,
    ListPluginManifests, PutPluginInstall, PutPluginManifest, SubmitPluginAction, SystemService,
    SystemServiceError, UpdatePluginInstallState, UpdatePluginManifestState,
};

#[test]
fn registers_plugin_manifest_and_submits_action_jobs() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();

    let manifest = service
        .put_plugin_manifest(&PutPluginManifest {
            id: None,
            plugin_id: "connector.telegram".to_string(),
            version: "1.0.0".to_string(),
            name: Some("Telegram Connector".to_string()),
            entry: Some(json!({ "kind": "process", "command": "telegram-connector" })),
            capabilities: vec![
                "channel.connect".to_string(),
                "channel.receive".to_string(),
                "channel.deliver".to_string(),
                "resource.write".to_string(),
                "team.conversation.write".to_string(),
            ],
            metadata: Some(json!({ "connector": true })),
            idempotency_key: Some("plugin-telegram-key".to_string()),
        })
        .unwrap();
    let duplicate = service
        .put_plugin_manifest(&PutPluginManifest {
            id: Some("ignored_plugin_manifest".to_string()),
            plugin_id: "connector.telegram".to_string(),
            version: "1.0.0".to_string(),
            name: Some("Telegram Connector".to_string()),
            entry: Some(json!({ "kind": "process", "command": "telegram-connector" })),
            capabilities: manifest.capabilities.clone(),
            metadata: Some(json!({ "connector": true })),
            idempotency_key: Some("plugin-telegram-key".to_string()),
        })
        .unwrap();
    assert_eq!(duplicate.id, manifest.id);
    assert_eq!(manifest.state, "registered");
    assert!(manifest
        .capabilities
        .iter()
        .any(|capability| capability == "channel.deliver"));

    let fetched = service
        .get_plugin_manifest(&GetPluginManifest {
            plugin_id: "connector.telegram".to_string(),
            version: None,
        })
        .unwrap()
        .expect("plugin manifest should exist");
    assert_eq!(fetched.id, manifest.id);

    let deliver_plugins = service
        .list_plugin_manifests(&ListPluginManifests {
            state: Some("registered".to_string()),
            capability: Some("channel.deliver".to_string()),
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(deliver_plugins.len(), 1);
    assert_eq!(deliver_plugins[0].plugin_id, "connector.telegram");

    let layout = json!({
        "kind": "wanex.plugin.package.layout.v1",
        "pluginId": "connector.telegram",
        "version": "1.0.0"
    });
    let trust = json!({
        "kind": "wanex.plugin.package.trust.v1",
        "pluginId": "connector.telegram",
        "version": "1.0.0",
        "source": { "kind": "local" },
        "install": { "rootDir": "/plugins/connector.telegram/1.0.0" },
        "decision": { "status": "allow" }
    });
    let install = service
        .put_plugin_install(&PutPluginInstall {
            id: None,
            plugin_id: "connector.telegram".to_string(),
            version: "1.0.0".to_string(),
            layout: layout.clone(),
            trust: trust.clone(),
            install_root_dir: "/plugins/connector.telegram/1.0.0".to_string(),
            metadata: Some(json!({ "source": "system-test" })),
            idempotency_key: Some("plugin-install-telegram-key".to_string()),
        })
        .unwrap();
    assert_eq!(install.plugin_id, "connector.telegram");
    assert_eq!(install.version, "1.0.0");
    assert_eq!(install.state, "installed");
    assert_eq!(install.layout, layout);
    assert_eq!(install.trust, trust);

    let duplicate_install = service
        .put_plugin_install(&PutPluginInstall {
            id: Some("ignored_plugin_install".to_string()),
            plugin_id: "connector.telegram".to_string(),
            version: "1.0.0".to_string(),
            layout: layout.clone(),
            trust: trust.clone(),
            install_root_dir: "/plugins/connector.telegram/1.0.0".to_string(),
            metadata: Some(json!({ "source": "system-test" })),
            idempotency_key: Some("plugin-install-telegram-key".to_string()),
        })
        .unwrap();
    assert_eq!(duplicate_install.id, install.id);

    let fetched_install = service
        .get_plugin_install(&GetPluginInstall {
            plugin_id: "connector.telegram".to_string(),
            version: Some("1.0.0".to_string()),
        })
        .unwrap()
        .expect("plugin install should exist");
    assert_eq!(fetched_install.id, install.id);

    let installs = service
        .list_plugin_installs(&ListPluginInstalls {
            plugin_id: Some("connector.telegram".to_string()),
            state: Some("installed".to_string()),
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(installs.len(), 1);
    assert_eq!(installs[0].id, install.id);

    let unchanged_install = service
        .update_plugin_install_state(&UpdatePluginInstallState {
            plugin_id: "connector.telegram".to_string(),
            version: "1.0.0".to_string(),
            expected_state: "installed".to_string(),
            state: "installed".to_string(),
        })
        .unwrap();
    assert_eq!(unchanged_install.updated_at, install.updated_at);

    let stale_install_update = service.update_plugin_install_state(&UpdatePluginInstallState {
        plugin_id: "connector.telegram".to_string(),
        version: "1.0.0".to_string(),
        expected_state: "disabled".to_string(),
        state: "removed".to_string(),
    });
    assert!(matches!(
        stale_install_update,
        Err(SystemServiceError::Invariant(message))
            if message.contains("state conflict")
    ));

    let disabled_install = service
        .update_plugin_install_state(&UpdatePluginInstallState {
            plugin_id: "connector.telegram".to_string(),
            version: "1.0.0".to_string(),
            expected_state: "installed".to_string(),
            state: "disabled".to_string(),
        })
        .unwrap();
    assert_eq!(disabled_install.id, install.id);
    assert_eq!(disabled_install.state, "disabled");
    assert!(disabled_install.disabled_at.is_some());
    assert!(disabled_install.removed_at.is_none());

    let removed_install = service
        .update_plugin_install_state(&UpdatePluginInstallState {
            plugin_id: "connector.telegram".to_string(),
            version: "1.0.0".to_string(),
            expected_state: "disabled".to_string(),
            state: "removed".to_string(),
        })
        .unwrap();
    assert_eq!(removed_install.id, install.id);
    assert_eq!(removed_install.state, "removed");
    assert!(removed_install.disabled_at.is_none());
    assert!(removed_install.removed_at.is_some());

    let restored_install = service
        .update_plugin_install_state(&UpdatePluginInstallState {
            plugin_id: "connector.telegram".to_string(),
            version: "1.0.0".to_string(),
            expected_state: "removed".to_string(),
            state: "installed".to_string(),
        })
        .unwrap();
    assert_eq!(restored_install.id, install.id);
    assert_eq!(restored_install.state, "installed");
    assert!(restored_install.disabled_at.is_none());
    assert!(restored_install.removed_at.is_none());

    let conflicting_install = service.put_plugin_install(&PutPluginInstall {
        id: None,
        plugin_id: "connector.telegram".to_string(),
        version: "1.0.0".to_string(),
        layout: json!({ "changed": true }),
        trust: trust.clone(),
        install_root_dir: "/plugins/connector.telegram/1.0.0".to_string(),
        metadata: Some(json!({ "source": "system-test" })),
        idempotency_key: None,
    });
    assert!(matches!(
        conflicting_install,
        Err(SystemServiceError::Invariant(_))
    ));

    let submission = service
        .submit_plugin_action(&SubmitPluginAction {
            plugin_id: "connector.telegram".to_string(),
            version: "1.0.0".to_string(),
            action_id: "deliver-message".to_string(),
            principal_id: "principal_channel".to_string(),
            payload: json!({ "chatId": "123", "text": "hello" }),
            required_capability: Some("channel.deliver".to_string()),
            job_id: Some("job_plugin_telegram_deliver".to_string()),
            job_idempotency_key: Some("plugin-telegram-deliver-job".to_string()),
            scheduled_at: None,
            not_before: None,
            priority: Some(3),
            max_attempts: Some(2),
            retry_policy: None,
            budget_grant_id: None,
        })
        .unwrap();
    assert_eq!(submission.manifest.id, manifest.id);
    assert_eq!(submission.job.id, "job_plugin_telegram_deliver");
    assert_eq!(submission.job.kind, "plugin.action");
    assert_eq!(submission.job.payload["pluginId"], "connector.telegram");
    assert_eq!(submission.job.payload["actionId"], "deliver-message");
    assert_eq!(
        submission.job.payload["requiredCapability"],
        "channel.deliver"
    );
    assert_eq!(submission.job.payload["payload"]["text"], "hello");

    let missing_capability = service
        .submit_plugin_action(&SubmitPluginAction {
            plugin_id: "connector.telegram".to_string(),
            version: "1.0.0".to_string(),
            action_id: "fetch-url".to_string(),
            principal_id: "principal_channel".to_string(),
            payload: json!({ "url": "https://example.com" }),
            required_capability: Some("network.fetch".to_string()),
            job_id: None,
            job_idempotency_key: None,
            scheduled_at: None,
            not_before: None,
            priority: None,
            max_attempts: None,
            retry_policy: None,
            budget_grant_id: None,
        })
        .unwrap_err();
    assert!(matches!(
        missing_capability,
        SystemServiceError::Invariant(_)
    ));

    let disabled = service
        .update_plugin_manifest_state(&UpdatePluginManifestState {
            plugin_id: "connector.telegram".to_string(),
            version: "1.0.0".to_string(),
            state: "disabled".to_string(),
        })
        .unwrap();
    assert_eq!(disabled.state, "disabled");
    assert!(disabled.disabled_at.is_some());

    let disabled_submission = service
        .submit_plugin_action(&SubmitPluginAction {
            plugin_id: "connector.telegram".to_string(),
            version: "1.0.0".to_string(),
            action_id: "deliver-message".to_string(),
            principal_id: "principal_channel".to_string(),
            payload: json!({}),
            required_capability: Some("channel.deliver".to_string()),
            job_id: None,
            job_idempotency_key: None,
            scheduled_at: None,
            not_before: None,
            priority: None,
            max_attempts: None,
            retry_policy: None,
            budget_grant_id: None,
        })
        .unwrap_err();
    assert!(matches!(
        disabled_submission,
        SystemServiceError::Invariant(_)
    ));
}

#[test]
fn activates_plugin_install_atomically_and_idempotently() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let request = ActivatePluginInstall {
        manifest: PutPluginManifest {
            id: None,
            plugin_id: "plugin.atomic".to_string(),
            version: "1.0.0".to_string(),
            name: Some("Atomic Plugin".to_string()),
            entry: Some(json!({ "kind": "process", "command": "bin/plugin" })),
            capabilities: vec!["resource.read".to_string()],
            metadata: Some(json!({ "source": "atomic-test" })),
            idempotency_key: Some("plugin-atomic-manifest".to_string()),
        },
        install: PutPluginInstall {
            id: None,
            plugin_id: "plugin.atomic".to_string(),
            version: "1.0.0".to_string(),
            layout: json!({ "kind": "wanex.plugin.package.layout.v1" }),
            trust: json!({ "decision": { "status": "allow" } }),
            install_root_dir: "/plugins/plugin.atomic/1.0.0/artifact".to_string(),
            metadata: Some(json!({ "source": "atomic-test" })),
            idempotency_key: Some("plugin-atomic-install".to_string()),
        },
    };

    let activated = service.activate_plugin_install(&request).unwrap();
    assert_eq!(activated.manifest.plugin_id, "plugin.atomic");
    assert_eq!(activated.install.plugin_id, "plugin.atomic");

    let repeated = service.activate_plugin_install(&request).unwrap();
    assert_eq!(repeated.manifest.id, activated.manifest.id);
    assert_eq!(repeated.install.id, activated.install.id);

    let mut version_two = request.clone();
    version_two.manifest.version = "2.0.0".to_string();
    version_two.manifest.idempotency_key = Some("plugin-atomic-manifest-v2".to_string());
    version_two.install.version = "2.0.0".to_string();
    version_two.install.layout = json!({
        "kind": "wanex.plugin.package.layout.v1",
        "pluginId": "plugin.atomic",
        "version": "2.0.0"
    });
    version_two.install.trust = json!({
        "kind": "wanex.plugin.package.trust.v1",
        "pluginId": "plugin.atomic",
        "version": "2.0.0",
        "source": { "kind": "local" },
        "install": { "rootDir": "/plugins/plugin.atomic/2.0.0/artifact" },
        "decision": { "status": "allow" }
    });
    version_two.install.install_root_dir = "/plugins/plugin.atomic/2.0.0/artifact".to_string();
    version_two.install.idempotency_key = Some("plugin-atomic-install-v2".to_string());
    let activated_two = service.activate_plugin_install(&version_two).unwrap();
    assert_eq!(activated_two.install.state, "installed");
    assert_eq!(
        service
            .get_plugin_install(&GetPluginInstall {
                plugin_id: "plugin.atomic".to_string(),
                version: Some("1.0.0".to_string()),
            })
            .unwrap()
            .unwrap()
            .state,
        "disabled"
    );

    let stale_replay = service.activate_plugin_install(&request).unwrap();
    assert_eq!(stale_replay.install.state, "disabled");
    assert_eq!(
        service
            .list_plugin_installs(&ListPluginInstalls {
                plugin_id: Some("plugin.atomic".to_string()),
                state: Some("installed".to_string()),
                limit: Some(10),
            })
            .unwrap()
            .iter()
            .map(|install| install.version.as_str())
            .collect::<Vec<_>>(),
        vec!["2.0.0"]
    );

    let restored_one = service
        .update_plugin_install_state(&UpdatePluginInstallState {
            plugin_id: "plugin.atomic".to_string(),
            version: "1.0.0".to_string(),
            expected_state: "disabled".to_string(),
            state: "installed".to_string(),
        })
        .unwrap();
    assert_eq!(restored_one.state, "installed");
    assert_eq!(
        service
            .get_plugin_install(&GetPluginInstall {
                plugin_id: "plugin.atomic".to_string(),
                version: Some("2.0.0".to_string()),
            })
            .unwrap()
            .unwrap()
            .state,
        "disabled"
    );

    let conflicting = service.activate_plugin_install(&ActivatePluginInstall {
        manifest: PutPluginManifest {
            id: None,
            plugin_id: "plugin.rollback".to_string(),
            version: "1.0.0".to_string(),
            name: Some("Rollback Plugin".to_string()),
            entry: Some(json!({ "kind": "process", "command": "bin/plugin" })),
            capabilities: vec!["resource.read".to_string()],
            metadata: None,
            idempotency_key: Some("plugin-rollback-manifest".to_string()),
        },
        install: PutPluginInstall {
            id: None,
            plugin_id: "plugin.rollback".to_string(),
            version: "1.0.0".to_string(),
            layout: json!({ "kind": "wanex.plugin.package.layout.v1" }),
            trust: json!({ "decision": { "status": "allow" } }),
            install_root_dir: "/plugins/plugin.rollback/1.0.0/artifact".to_string(),
            metadata: None,
            idempotency_key: Some("plugin-atomic-install".to_string()),
        },
    });
    assert!(matches!(conflicting, Err(SystemServiceError::Invariant(_))));
    assert!(service
        .get_plugin_manifest(&GetPluginManifest {
            plugin_id: "plugin.rollback".to_string(),
            version: Some("1.0.0".to_string()),
        })
        .unwrap()
        .is_none());
}

#[test]
fn serializes_concurrent_plugin_version_activation() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    for version in ["1.0.0", "2.0.0"] {
        service
            .put_plugin_manifest(&PutPluginManifest {
                id: None,
                plugin_id: "plugin.concurrent".to_string(),
                version: version.to_string(),
                name: None,
                entry: None,
                capabilities: vec!["resource.read".to_string()],
                metadata: None,
                idempotency_key: Some(format!("plugin-concurrent-manifest-{version}")),
            })
            .unwrap();
    }

    let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
    let mut workers = Vec::new();
    for version in ["1.0.0", "2.0.0"] {
        let store_dir = dir.path().to_path_buf();
        let barrier = barrier.clone();
        workers.push(std::thread::spawn(move || {
            let service = SystemService::open(store_dir).unwrap();
            let install_root = format!("/plugins/plugin.concurrent/{version}");
            barrier.wait();
            service
                .put_plugin_install(&PutPluginInstall {
                    id: None,
                    plugin_id: "plugin.concurrent".to_string(),
                    version: version.to_string(),
                    layout: json!({
                        "kind": "wanex.plugin.package.layout.v1",
                        "pluginId": "plugin.concurrent",
                        "version": version
                    }),
                    trust: json!({
                        "kind": "wanex.plugin.package.trust.v1",
                        "pluginId": "plugin.concurrent",
                        "version": version,
                        "source": { "kind": "local" },
                        "install": { "rootDir": install_root },
                        "decision": { "status": "allow" }
                    }),
                    install_root_dir: install_root,
                    metadata: None,
                    idempotency_key: Some(format!("plugin-concurrent-install-{version}")),
                })
                .unwrap()
        }));
    }
    for worker in workers {
        worker.join().unwrap();
    }

    let active = service
        .list_plugin_installs(&ListPluginInstalls {
            plugin_id: Some("plugin.concurrent".to_string()),
            state: Some("installed".to_string()),
            limit: Some(10),
        })
        .unwrap();
    let all = service
        .list_plugin_installs(&ListPluginInstalls {
            plugin_id: Some("plugin.concurrent".to_string()),
            state: None,
            limit: Some(10),
        })
        .unwrap();
    assert_eq!(active.len(), 1);
    assert_eq!(all.len(), 2);
    assert_eq!(
        all.iter()
            .filter(|install| install.state == "disabled")
            .count(),
        1
    );
}
