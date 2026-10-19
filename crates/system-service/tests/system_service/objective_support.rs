use super::support::{test_turn_request, TestTurn};
use serde_json::json;
use wanex_system_service::{
    AdmitObjectiveAttempt, AdmitObjectiveAttemptReceipt, CreateObjective, SubmitSessionTurnReceipt,
};

pub(super) fn test_objective_request(
    id: &str,
    session_id: &str,
    idempotency_key: &str,
    max_attempts: i64,
    budget: Option<serde_json::Value>,
) -> CreateObjective {
    let mut stop_policy = json!({
        "maxAttempts": max_attempts,
        "maxConsecutiveBlockedAttempts": 2
    });
    if let Some(budget) = budget {
        stop_policy["budget"] = budget;
    }
    CreateObjective {
        id: Some(id.to_string()),
        session_id: session_id.to_string(),
        principal_id: "agent_objective".to_string(),
        objective: "Reduce login LCP below 2.5s".to_string(),
        boundaries: json!(["apps/web"]),
        constraints: json!(["do not change the public auth API"]),
        success_criteria: json!([{
            "id": "criterion_tests",
            "description": "the verification suite passes"
        }]),
        verification_policy: json!({
            "requirements": [{
                "id": "requirement_tests",
                "criterionIds": ["criterion_tests"],
                "verifierKind": "script",
                "verifierRef": "test-suite"
            }]
        }),
        stop_policy,
        idempotency_key: idempotency_key.to_string(),
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn test_objective_admission(
    objective_id: &str,
    expected_revision: i64,
    trigger: &str,
    idempotency_key: &str,
    session_id: &str,
    input_id: &str,
    turn_id: &str,
    job_id: &str,
) -> AdmitObjectiveAttempt {
    let mut turn = test_turn_request(TestTurn {
        session_id,
        input_id,
        turn_id,
        job_id,
        principal_id: "agent_objective",
        idempotency_key: &format!("{idempotency_key}:turn"),
        text: "Continue the objective",
    });
    turn.origin = Some(json!({
        "kind": "objective",
        "sourceRef": objective_id
    }));
    AdmitObjectiveAttempt {
        objective_id: objective_id.to_string(),
        expected_revision,
        trigger: trigger.to_string(),
        idempotency_key: idempotency_key.to_string(),
        turn,
    }
}

pub(super) fn expect_admitted(
    receipt: AdmitObjectiveAttemptReceipt,
) -> (
    wanex_system_service::ObjectiveRecord,
    wanex_system_service::ObjectiveAttemptRecord,
    SubmitSessionTurnReceipt,
) {
    match receipt {
        AdmitObjectiveAttemptReceipt::Admitted {
            objective,
            attempt,
            submission,
        } => (*objective, attempt, *submission),
        AdmitObjectiveAttemptReceipt::LimitReached { objective } => {
            panic!("expected admitted objective, got {}", objective.state)
        }
    }
}

pub(super) fn passed_objective_verifications() -> serde_json::Value {
    json!([{
        "requirementId": "requirement_tests",
        "verifierKind": "script",
        "verifierRef": "test-suite",
        "result": "passed",
        "reason": "verification passed",
        "evidence": [{
            "kind": "runtime_projection",
            "referenceId": "verification-output",
            "digest": "a".repeat(64)
        }]
    }])
}

pub(super) fn failed_objective_verifications() -> serde_json::Value {
    json!([{
        "requirementId": "requirement_tests",
        "verifierKind": "script",
        "verifierRef": "test-suite",
        "result": "failed",
        "reason": "verification failed",
        "evidence": [{
            "kind": "runtime_projection",
            "referenceId": "verification-output",
            "digest": "b".repeat(64)
        }]
    }])
}
