use crate::{
    CreatePlanProposal, ExecuteApprovedPlan, PlanProposalContentRecord,
    PlanProposalOperationRecord, PlanProposalRecord, PlanProposalReferenceRecord, Result,
    SystemServiceError,
};
use serde_json::Value;
use std::collections::HashSet;

const MAX_PLAN_TITLE_CHARS: usize = 500;

const MAX_PLAN_SUMMARY_CHARS: usize = 20_000;

const MAX_PLAN_STEP_TITLE_CHARS: usize = 500;

const MAX_PLAN_STEP_DETAIL_CHARS: usize = 20_000;

const MAX_PLAN_STEPS: usize = 256;

const MAX_PLAN_REFERENCES: usize = 256;

const MAX_PLAN_EVIDENCE_BYTES: usize = 256 * 1024;

pub(super) fn validate_create_plan_proposal(request: &CreatePlanProposal) -> Result<()> {
    validate_non_empty(&request.principal_id, "plan proposal principal_id")?;
    validate_optional_non_empty(request.id.as_deref(), "plan proposal id")?;
    validate_non_empty(&request.idempotency_key, "plan proposal idempotency_key")?;
    validate_non_empty(&request.source.session_id, "plan source session_id")?;
    if request.source.head_sequence < 0 {
        return Err(SystemServiceError::Invariant(
            "plan source head_sequence must not be negative".to_string(),
        ));
    }
    let has_head_ids =
        request.source.head_message_id.is_some() && request.source.head_turn_id.is_some();
    if (request.source.head_sequence == 0
        && (request.source.head_message_id.is_some() || request.source.head_turn_id.is_some()))
        || (request.source.head_sequence > 0 && !has_head_ids)
    {
        return Err(SystemServiceError::Invariant(
            "plan source head ids must exactly match head_sequence emptiness".to_string(),
        ));
    }
    validate_sha256(
        &request.source.analysis_input_digest,
        "plan source analysis_input_digest",
    )?;
    validate_json_array_evidence(
        &request.source.planning_request,
        "plan source planning_request",
    )?;
    validate_non_empty(
        &request.generation.endpoint_id,
        "plan generation endpoint_id",
    )?;
    validate_sha256(
        &request.generation.endpoint_digest,
        "plan generation endpoint_digest",
    )?;
    validate_non_empty(
        &request.generation.protocol_id,
        "plan generation protocol_id",
    )?;
    validate_non_empty(
        &request.generation.provider_id,
        "plan generation provider_id",
    )?;
    validate_non_empty(&request.generation.model_id, "plan generation model_id")?;
    if request.generation.generated_at <= 0 {
        return Err(SystemServiceError::Invariant(
            "plan generation generated_at must be positive".to_string(),
        ));
    }
    validate_sha256(
        &request.generation.output_digest,
        "plan generation output_digest",
    )?;
    validate_json_array_evidence(&request.generation.output, "plan generation output")?;
    if digest_json(&request.generation.output)? != request.generation.output_digest {
        return Err(SystemServiceError::Invariant(
            "plan generation output_digest does not match output".to_string(),
        ));
    }
    validate_plan_content(&request.content)
}

pub(super) fn validate_record_plan_proposal_operation(
    request: &crate::RecordPlanProposalOperation,
) -> Result<()> {
    validate_non_empty(&request.proposal_id, "plan operation proposal_id")?;
    validate_optional_non_empty(request.id.as_deref(), "plan operation id")?;
    validate_non_empty(&request.actor_id, "plan operation actor_id")?;
    validate_non_empty(&request.idempotency_key, "plan operation idempotency_key")?;
    if request.actor_kind != "human" {
        return Err(SystemServiceError::Invariant(
            "plan decision actor_kind must be human".to_string(),
        ));
    }
    if request.expected_revision <= 0 {
        return Err(SystemServiceError::Invariant(
            "plan operation expected_revision must be positive".to_string(),
        ));
    }
    operation_target_state(&request.operation)?;
    if request.operation == "revise" {
        let content = request.content.as_ref().ok_or_else(|| {
            SystemServiceError::Invariant(
                "revise plan operation requires replacement content".to_string(),
            )
        })?;
        validate_plan_content(content)?;
    } else if request.content.is_some() {
        return Err(SystemServiceError::Invariant(
            "plan decision operation must not contain replacement content".to_string(),
        ));
    }
    validate_optional_non_empty(request.reason.as_deref(), "plan operation reason")
}

pub(super) fn validate_execute_approved_plan(request: &ExecuteApprovedPlan) -> Result<()> {
    validate_non_empty(&request.proposal_id, "plan execution proposal_id")?;
    validate_non_empty(&request.idempotency_key, "plan execution idempotency_key")?;
    if request.expected_revision <= 0 {
        return Err(SystemServiceError::Invariant(
            "plan execution expected_revision must be positive".to_string(),
        ));
    }
    let origin = request
        .turn
        .origin
        .as_ref()
        .and_then(Value::as_object)
        .ok_or_else(|| {
            SystemServiceError::Invariant("plan execution turn requires a Plan origin".to_string())
        })?;
    if origin.get("kind").and_then(Value::as_str) != Some("plan")
        || origin.get("sourceRef").and_then(Value::as_str) != Some(request.proposal_id.as_str())
    {
        return Err(SystemServiceError::Invariant(
            "plan execution origin must use kind plan and sourceRef proposalId".to_string(),
        ));
    }
    if request
        .turn
        .input_type
        .as_deref()
        .is_some_and(|value| value != "user")
        || request
            .turn
            .intent
            .as_deref()
            .is_some_and(|value| value != "normal")
        || request.turn.run_control_policy.is_some()
        || request.turn.expected_turn_id.is_some()
        || request.turn.regenerates_turn_id.is_some()
        || request.turn.scheduled_at.is_some()
        || request.turn.not_before.is_some()
    {
        return Err(SystemServiceError::Invariant(
            "plan execution must be a fresh immediate normal user turn".to_string(),
        ));
    }
    Ok(())
}

fn validate_plan_content(content: &PlanProposalContentRecord) -> Result<()> {
    validate_bounded_text(&content.title, "plan proposal title", MAX_PLAN_TITLE_CHARS)?;
    validate_bounded_text(
        &content.summary,
        "plan proposal summary",
        MAX_PLAN_SUMMARY_CHARS,
    )?;
    let steps = content.steps.as_array().ok_or_else(|| {
        SystemServiceError::Invariant("plan proposal steps must be an array".to_string())
    })?;
    if steps.is_empty() || steps.len() > MAX_PLAN_STEPS {
        return Err(SystemServiceError::Invariant(format!(
            "plan proposal steps must contain 1..={MAX_PLAN_STEPS} entries"
        )));
    }
    let mut step_ids = HashSet::new();
    for step in steps {
        let object = step.as_object().ok_or_else(|| {
            SystemServiceError::Invariant("plan proposal step must be an object".to_string())
        })?;
        if object
            .keys()
            .any(|key| !matches!(key.as_str(), "id" | "title" | "detail" | "metadata"))
        {
            return Err(SystemServiceError::Invariant(
                "plan proposal step contains an unknown field".to_string(),
            ));
        }
        let id = required_json_string(object, "id", "plan proposal step")?;
        if !step_ids.insert(id.to_string()) {
            return Err(SystemServiceError::Invariant(format!(
                "duplicate plan proposal step id: {id}"
            )));
        }
        validate_bounded_text(
            required_json_string(object, "title", "plan proposal step")?,
            "plan proposal step title",
            MAX_PLAN_STEP_TITLE_CHARS,
        )?;
        if let Some(detail) = object.get("detail").filter(|value| !value.is_null()) {
            validate_bounded_text(
                detail.as_str().ok_or_else(|| {
                    SystemServiceError::Invariant(
                        "plan proposal step detail must be a string".to_string(),
                    )
                })?,
                "plan proposal step detail",
                MAX_PLAN_STEP_DETAIL_CHARS,
            )?;
        }
    }
    if content.references.len() > MAX_PLAN_REFERENCES {
        return Err(SystemServiceError::Invariant(format!(
            "plan proposal references exceed {MAX_PLAN_REFERENCES}"
        )));
    }
    let mut references = HashSet::new();
    for reference in &content.references {
        validate_plan_reference(reference)?;
        let key = (
            reference.kind.clone(),
            reference.reference_id.clone(),
            reference.role.clone().unwrap_or_default(),
        );
        if !references.insert(key) {
            return Err(SystemServiceError::Invariant(
                "duplicate plan proposal reference".to_string(),
            ));
        }
    }
    Ok(())
}

fn validate_plan_reference(reference: &PlanProposalReferenceRecord) -> Result<()> {
    validate_plan_reference_kind(&reference.kind)?;
    validate_non_empty(&reference.reference_id, "plan proposal reference id")?;
    validate_optional_non_empty(reference.role.as_deref(), "plan proposal reference role")
}

pub(super) fn validate_plan_reference_kind(kind: &str) -> Result<()> {
    if !matches!(
        kind,
        "workspace_change_proposal"
            | "delegation_graph"
            | "delegation_graph_node"
            | "team_conversation"
            | "resource"
            | "context_epoch"
    ) {
        return Err(SystemServiceError::Invariant(format!(
            "invalid plan proposal reference kind: {kind}"
        )));
    }
    Ok(())
}

pub(super) fn validate_optional_plan_state(state: Option<&str>) -> Result<()> {
    if state.is_some_and(|state| !matches!(state, "open" | "approved" | "rejected" | "withdrawn")) {
        return Err(SystemServiceError::Invariant(
            "invalid plan proposal state filter".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn operation_target_state(operation: &str) -> Result<&'static str> {
    match operation {
        "revise" => Ok("open"),
        "approve" => Ok("approved"),
        "reject" => Ok("rejected"),
        "withdraw" => Ok("withdrawn"),
        _ => Err(SystemServiceError::Invariant(format!(
            "invalid plan proposal operation: {operation}"
        ))),
    }
}

pub(super) fn validate_existing_plan_proposal(
    record: &PlanProposalRecord,
    request: &CreatePlanProposal,
) -> Result<()> {
    if record.principal_id != request.principal_id
        || record.source != request.source
        || record.generation != request.generation
        || record.title != request.content.title
        || record.summary != request.content.summary
        || record.steps != request.content.steps
        || record.references != request.content.references
    {
        return Err(SystemServiceError::Invariant(
            "conflicting repeated plan proposal creation".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn validate_existing_plan_operation(
    record: &PlanProposalOperationRecord,
    request: &crate::RecordPlanProposalOperation,
) -> Result<()> {
    if request.id.as_ref().is_some_and(|id| id != &record.id)
        || record.proposal_id != request.proposal_id
        || record.operation != request.operation
        || record.actor_kind != request.actor_kind
        || record.actor_id != request.actor_id
        || record.from_revision != request.expected_revision
        || record.content != request.content
        || record.reason != request.reason
    {
        return Err(SystemServiceError::Invariant(
            "conflicting repeated plan proposal operation".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn plan_revision_conflict(
    proposal_id: &str,
    expected: i64,
    actual: i64,
) -> SystemServiceError {
    SystemServiceError::Conflict(format!(
        "plan proposal revision changed: {proposal_id} expected {expected} actual {actual}"
    ))
}

fn validate_json_array_evidence(value: &Value, label: &str) -> Result<()> {
    if value.as_array().is_none_or(Vec::is_empty) {
        return Err(SystemServiceError::Invariant(format!(
            "{label} must be a non-empty array"
        )));
    }
    if serde_json::to_vec(value)?.len() > MAX_PLAN_EVIDENCE_BYTES {
        return Err(SystemServiceError::Invariant(format!(
            "{label} exceeds {MAX_PLAN_EVIDENCE_BYTES} bytes"
        )));
    }
    Ok(())
}

fn validate_bounded_text(value: &str, label: &str, max_chars: usize) -> Result<()> {
    if value.trim().is_empty() || value.chars().count() > max_chars {
        return Err(SystemServiceError::Invariant(format!(
            "{label} must contain 1..={max_chars} characters"
        )));
    }
    Ok(())
}

fn required_json_string<'a>(
    object: &'a serde_json::Map<String, Value>,
    key: &str,
    label: &str,
) -> Result<&'a str> {
    object
        .get(key)
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            SystemServiceError::Invariant(format!("{label} {key} must be a non-empty string"))
        })
}

fn validate_sha256(value: &str, label: &str) -> Result<()> {
    if value.len() != 64
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        return Err(SystemServiceError::Invariant(format!(
            "{label} must be a lowercase sha256 digest"
        )));
    }
    Ok(())
}

pub(super) fn digest_json(value: &Value) -> Result<String> {
    Ok(crate::util::hex_sha256(canonical_json(value).as_bytes()))
}

fn canonical_json(value: &Value) -> String {
    match value {
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => value.to_string(),
        Value::Array(values) => format!(
            "[{}]",
            values
                .iter()
                .map(canonical_json)
                .collect::<Vec<_>>()
                .join(",")
        ),
        Value::Object(object) => {
            let mut entries = object.iter().collect::<Vec<_>>();
            entries.sort_by_key(|(key, _)| *key);
            format!(
                "{{{}}}",
                entries
                    .into_iter()
                    .map(|(key, value)| format!(
                        "{}:{}",
                        serde_json::to_string(key).expect("JSON object key serialization"),
                        canonical_json(value)
                    ))
                    .collect::<Vec<_>>()
                    .join(",")
            )
        }
    }
}

pub(super) fn validate_non_empty(value: &str, label: &str) -> Result<()> {
    if value.is_empty() {
        return Err(SystemServiceError::Invariant(format!(
            "{label} must not be empty"
        )));
    }
    Ok(())
}

pub(super) fn validate_optional_non_empty(value: Option<&str>, label: &str) -> Result<()> {
    if value == Some("") {
        return Err(SystemServiceError::Invariant(format!(
            "{label} must not be empty"
        )));
    }
    Ok(())
}
