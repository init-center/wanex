use tempfile::tempdir;
use wanex_system_service::{
    BudgetAmount, BudgetScopeKind, BudgetScopeRef, CommitBudget, RecordBudgetUsage, ReserveBudget,
    SystemService, SystemServiceError,
};

#[test]
fn reserves_commits_releases_and_denies_budget_grants() {
    let dir = tempdir().unwrap();
    let service = SystemService::open(dir.path()).unwrap();
    let scope = BudgetScopeRef {
        kind: BudgetScopeKind::Session,
        owner_id: "ses_budget".to_string(),
        window_kind: None,
    };
    let limit = BudgetAmount {
        tokens: Some(100),
        cost_micros: Some(1_000),
        wall_time_ms: None,
        tool_calls: Some(4),
    };

    let first = service
        .reserve_budget(&ReserveBudget {
            scope: scope.clone(),
            limit: limit.clone(),
            requested: BudgetAmount {
                tokens: Some(60),
                cost_micros: Some(200),
                wall_time_ms: None,
                tool_calls: Some(1),
            },
            principal_id: "user_budget".to_string(),
            reason: "agent.turn".to_string(),
            idempotency_key: "idem_budget_1".to_string(),
            expires_at: None,
        })
        .unwrap();
    assert_eq!(first.state, "reserved");

    let duplicate = service
        .reserve_budget(&ReserveBudget {
            scope: scope.clone(),
            limit: limit.clone(),
            requested: BudgetAmount {
                tokens: Some(60),
                cost_micros: Some(200),
                wall_time_ms: None,
                tool_calls: Some(1),
            },
            principal_id: "user_budget".to_string(),
            reason: "agent.turn".to_string(),
            idempotency_key: "idem_budget_1".to_string(),
            expires_at: None,
        })
        .unwrap();
    assert_eq!(duplicate.id, first.id);

    let denied = service
        .reserve_budget(&ReserveBudget {
            scope: scope.clone(),
            limit: limit.clone(),
            requested: BudgetAmount {
                tokens: Some(50),
                cost_micros: Some(100),
                wall_time_ms: None,
                tool_calls: Some(1),
            },
            principal_id: "user_budget".to_string(),
            reason: "agent.turn".to_string(),
            idempotency_key: "idem_budget_denied".to_string(),
            expires_at: None,
        })
        .unwrap_err();
    assert!(matches!(denied, SystemServiceError::BudgetDenied { .. }));

    service
        .record_budget_usage(&RecordBudgetUsage {
            grant_id: first.id.clone(),
            usage: BudgetAmount {
                tokens: Some(55),
                cost_micros: Some(180),
                wall_time_ms: None,
                tool_calls: Some(1),
            },
            source: "test".to_string(),
            source_id: "budget_test".to_string(),
            idempotency_key: "usage_budget_test".to_string(),
        })
        .unwrap();
    let committed = service
        .commit_budget(&CommitBudget {
            grant_id: first.id.clone(),
        })
        .unwrap()
        .unwrap();
    assert_eq!(committed.state, "committed");

    let second = service
        .reserve_budget(&ReserveBudget {
            scope: scope.clone(),
            limit,
            requested: BudgetAmount {
                tokens: Some(40),
                cost_micros: Some(100),
                wall_time_ms: None,
                tool_calls: Some(1),
            },
            principal_id: "user_budget".to_string(),
            reason: "agent.turn".to_string(),
            idempotency_key: "idem_budget_2".to_string(),
            expires_at: None,
        })
        .unwrap();
    let released = service.release_budget(&second.id).unwrap().unwrap();
    assert_eq!(released.state, "released");

    let scope_record = service.get_budget_scope(&first.scope_id).unwrap().unwrap();
    assert_eq!(scope_record.usage.tokens, Some(55));
    let grants = service.list_budget_grants(&first.scope_id).unwrap();
    assert_eq!(grants.len(), 2);
}
