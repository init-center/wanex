use super::approval::permission_reason;
use crate::{
    BeginToolExecution, FinishToolExecution, RequireToolExecutionRecovery,
    ResolveToolExecutionApproval, ResolveToolExecutionRecovery, Result, SystemServiceError,
    ToolResultContentPart,
};

pub(super) fn validate_begin(request: &BeginToolExecution) -> Result<()> {
    if [
        request.session_id.as_str(),
        request.turn_id.as_str(),
        request.attempt_id.as_str(),
        request.input_id.as_str(),
        request.source_message_id.as_str(),
        request.job_id.as_str(),
        request.worker_id.as_str(),
        request.lease_token.as_str(),
        request.principal_id.as_str(),
        request.tool_call_id.as_str(),
        request.tool_name.as_str(),
        request.idempotency_key.as_str(),
    ]
    .iter()
    .any(|value| value.is_empty())
    {
        return Err(SystemServiceError::InvalidInput(
            "tool execution identity fields must not be empty".to_string(),
        ));
    }
    if !matches!(
        request.state.as_str(),
        "running" | "denied" | "approval_required"
    ) {
        return Err(SystemServiceError::InvalidInput(
            "invalid initial tool execution state".to_string(),
        ));
    }
    let expected_permission_status = match request.state.as_str() {
        "running" => "allow",
        "denied" => "deny",
        "approval_required" => "approval_required",
        _ => unreachable!("validated initial Tool state"),
    };
    if request
        .permission
        .get("status")
        .and_then(serde_json::Value::as_str)
        != Some(expected_permission_status)
        || permission_reason(&request.permission).is_empty()
        || permission_reason(&request.permission).len() > 1_024
    {
        return Err(SystemServiceError::InvalidInput(
            "tool permission does not match its initial execution state".to_string(),
        ));
    }
    if request.state == "approval_required" {
        if request
            .descriptor
            .get("concurrency")
            .and_then(serde_json::Value::as_str)
            != Some("exclusive")
        {
            return Err(SystemServiceError::InvalidInput(
                "approval-required Tool must be exclusive".to_string(),
            ));
        }
        validate_approval_presentation(&request.permission)?;
    }
    if let Some(activity) = request.activity.as_ref() {
        if activity.result.is_some() {
            return Err(SystemServiceError::InvalidInput(
                "tool begin activity cannot contain a result presentation".to_string(),
            ));
        }
        validate_activity_presentation(&activity.call)?;
    }
    Ok(())
}

fn validate_activity_presentation(presentation: &crate::ToolActivityPresentation) -> Result<()> {
    if let Some(action) = presentation.action.as_deref() {
        if ![
            "read", "list", "search", "execute", "edit", "undo", "review", "access", "inspect",
            "generate", "analyze", "activate",
        ]
        .contains(&action)
        {
            return Err(SystemServiceError::InvalidInput(
                "tool activity action is invalid".to_string(),
            ));
        }
    }
    if let Some(targets) = presentation.targets.as_ref() {
        if presentation.action.is_none()
            || targets.is_empty()
            || targets.len() > 32
            || targets.iter().any(|target| {
                target.trim().is_empty()
                    || target.len() > 1024
                    || target.chars().any(char::is_control)
            })
        {
            return Err(SystemServiceError::InvalidInput(
                "tool activity targets are invalid".to_string(),
            ));
        }
    }
    let summary_bytes = presentation.summary.len();
    if presentation.summary.trim().is_empty()
        || presentation.summary.chars().any(char::is_control)
        || summary_bytes > 512
    {
        return Err(SystemServiceError::InvalidInput(
            "tool activity summary must contain 1 to 512 UTF-8 bytes".to_string(),
        ));
    }
    let details = presentation.details.as_deref().unwrap_or_default();
    if details.len() > 16 {
        return Err(SystemServiceError::InvalidInput(
            "tool activity details exceed 16 rows".to_string(),
        ));
    }
    for detail in details {
        if detail.label.trim().is_empty()
            || detail.label.chars().any(char::is_control)
            || detail.label.len() > 128
            || detail.value.trim().is_empty()
            || detail.value.chars().any(char::is_control)
            || detail.value.len() > 1_024
        {
            return Err(SystemServiceError::InvalidInput(
                "tool activity detail is invalid or exceeds its bound".to_string(),
            ));
        }
    }
    Ok(())
}

fn validate_approval_presentation(permission: &serde_json::Value) -> Result<()> {
    let presentation = permission.get("presentation").ok_or_else(|| {
        SystemServiceError::InvalidInput(
            "approval-required permission needs safe presentation".to_string(),
        )
    })?;
    let summary = presentation
        .get("summary")
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default();
    if summary.is_empty() || summary.len() > 512 {
        return Err(SystemServiceError::InvalidInput(
            "tool approval summary must contain 1 to 512 UTF-8 bytes".to_string(),
        ));
    }
    let Some(details) = presentation.get("details") else {
        return Ok(());
    };
    let details = details.as_array().ok_or_else(|| {
        SystemServiceError::InvalidInput("tool approval details must be an array".to_string())
    })?;
    if details.len() > 16 {
        return Err(SystemServiceError::InvalidInput(
            "tool approval details exceed 16 rows".to_string(),
        ));
    }
    for detail in details {
        let label = detail
            .get("label")
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default();
        let value = detail
            .get("value")
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default();
        if label.is_empty() || label.len() > 128 || value.is_empty() || value.len() > 1_024 {
            return Err(SystemServiceError::InvalidInput(
                "tool approval detail is invalid or exceeds its bound".to_string(),
            ));
        }
    }
    Ok(())
}

pub(super) fn validate_resolve_approval(request: &ResolveToolExecutionApproval) -> Result<()> {
    if request.execution_id.is_empty()
        || request.principal_id.is_empty()
        || request.idempotency_key.is_empty()
        || request.reason.is_empty()
        || request.reason.len() > 1_024
        || request.expected_approval_revision < 0
    {
        return Err(SystemServiceError::InvalidInput(
            "tool approval decision identity and reason are invalid".to_string(),
        ));
    }
    if !matches!(request.decision.as_str(), "approve_once" | "deny") {
        return Err(SystemServiceError::InvalidInput(
            "invalid tool approval decision".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn validate_finish(request: &FinishToolExecution) -> Result<()> {
    if [
        request.session_id.as_str(),
        request.turn_id.as_str(),
        request.session_attempt_id.as_str(),
        request.input_id.as_str(),
        request.job_id.as_str(),
        request.worker_id.as_str(),
        request.lease_token.as_str(),
        request.execution_id.as_str(),
        request.invocation_attempt_id.as_str(),
    ]
    .iter()
    .any(|value| value.is_empty())
    {
        return Err(SystemServiceError::InvalidInput(
            "tool execution finish identity fields must not be empty".to_string(),
        ));
    }
    if !matches!(request.state.as_str(), "succeeded" | "failed" | "cancelled") {
        return Err(SystemServiceError::InvalidInput(
            "invalid terminal tool execution state".to_string(),
        ));
    }
    if request.state == "cancelled" && request.result_presentation.is_some() {
        return Err(SystemServiceError::InvalidInput(
            "cancelled tool settlement cannot contain result presentation".to_string(),
        ));
    }
    if let Some(presentation) = request.result_presentation.as_ref() {
        validate_activity_presentation(presentation)?;
    }
    Ok(())
}

const MAX_TOOL_RESULT_PARTS: usize = 64;

const MAX_TOOL_RESULT_PART_BYTES: usize = 262_144;

const MAX_TOOL_RESULT_INLINE_BYTES: usize = 1_048_576;

pub(super) fn validate_tool_settlement_tx(
    tx: &rusqlite::Transaction<'_>,
    state: &str,
    content: Option<&[ToolResultContentPart]>,
    content_digest: Option<&str>,
    is_error: Option<bool>,
    error: Option<&serde_json::Value>,
) -> Result<()> {
    if state == "cancelled" {
        if content.is_some() || content_digest.is_some() || is_error.is_some() {
            return Err(SystemServiceError::InvalidInput(
                "cancelled tool settlement cannot contain result content".to_string(),
            ));
        }
        return Ok(());
    }
    let content = content.ok_or_else(|| {
        SystemServiceError::InvalidInput(
            "settled tool execution requires structured content".to_string(),
        )
    })?;
    let content_digest = content_digest.ok_or_else(|| {
        SystemServiceError::InvalidInput(
            "settled tool execution requires a content digest".to_string(),
        )
    })?;
    if is_error != Some(state == "failed") {
        return Err(SystemServiceError::InvalidInput(
            "tool is_error must match its terminal state".to_string(),
        ));
    }
    if state == "succeeded" && error.is_some() {
        return Err(SystemServiceError::InvalidInput(
            "successful tool settlement cannot include an error".to_string(),
        ));
    }
    validate_tool_result_content_tx(tx, content)?;
    crate::sessions::validate_sha256(content_digest, "tool content_digest")?;
    let actual = tool_result_content_digest(content);
    if actual != content_digest {
        return Err(SystemServiceError::Invariant(
            "tool content_digest does not match ordered content".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn validate_tool_result_content_tx(
    tx: &rusqlite::Transaction<'_>,
    content: &[ToolResultContentPart],
) -> Result<()> {
    if content.is_empty() || content.len() > MAX_TOOL_RESULT_PARTS {
        return Err(SystemServiceError::InvalidInput(format!(
            "tool result content must contain 1 to {MAX_TOOL_RESULT_PARTS} parts"
        )));
    }
    let mut inline_bytes = 0usize;
    let mut resources = std::collections::HashSet::new();
    for part in content {
        match part {
            ToolResultContentPart::Text { text } => {
                let bytes = text.len();
                if bytes == 0 || bytes > MAX_TOOL_RESULT_PART_BYTES {
                    return Err(SystemServiceError::InvalidInput(format!(
                        "tool result text must contain 1 to {MAX_TOOL_RESULT_PART_BYTES} UTF-8 bytes"
                    )));
                }
                inline_bytes = inline_bytes.checked_add(bytes).ok_or_else(|| {
                    SystemServiceError::InvalidInput(
                        "tool result inline byte count overflowed".to_string(),
                    )
                })?;
            }
            ToolResultContentPart::Json { value } => {
                let bytes = crate::util::canonical_json(value).len();
                if bytes > MAX_TOOL_RESULT_PART_BYTES {
                    return Err(SystemServiceError::InvalidInput(format!(
                        "tool result JSON exceeds {MAX_TOOL_RESULT_PART_BYTES} UTF-8 bytes"
                    )));
                }
                inline_bytes = inline_bytes.checked_add(bytes).ok_or_else(|| {
                    SystemServiceError::InvalidInput(
                        "tool result inline byte count overflowed".to_string(),
                    )
                })?;
            }
            ToolResultContentPart::Resource {
                resource_id,
                sha256,
                size_bytes,
                kind,
                media_type,
            } => {
                if !resources.insert(resource_id.as_str()) {
                    return Err(SystemServiceError::InvalidInput(format!(
                        "tool result resource is duplicated: {resource_id}"
                    )));
                }
                crate::resources::validate_resource_input_evidence_tx(
                    tx,
                    &crate::ResourceInputEvidence {
                        resource_id: resource_id.clone(),
                        sha256: sha256.clone(),
                        size_bytes: *size_bytes,
                        kind: kind.clone(),
                        media_type: media_type.clone(),
                    },
                )?;
            }
        }
    }
    if inline_bytes > MAX_TOOL_RESULT_INLINE_BYTES {
        return Err(SystemServiceError::InvalidInput(format!(
            "tool result inline content exceeds {MAX_TOOL_RESULT_INLINE_BYTES} UTF-8 bytes"
        )));
    }
    Ok(())
}

pub(super) fn tool_result_content_digest(content: &[ToolResultContentPart]) -> String {
    crate::util::digest_json(&tool_result_content_json(content))
}

pub(super) fn tool_result_content_json(content: &[ToolResultContentPart]) -> serde_json::Value {
    serde_json::Value::Array(
        content
            .iter()
            .map(|part| match part {
                ToolResultContentPart::Text { text } => serde_json::json!({
                    "type": "text",
                    "text": text
                }),
                ToolResultContentPart::Json { value } => serde_json::json!({
                    "type": "json",
                    "value": value
                }),
                ToolResultContentPart::Resource {
                    resource_id,
                    sha256,
                    size_bytes,
                    kind,
                    media_type,
                } => {
                    let evidence = crate::ResourceInputEvidence {
                        resource_id: resource_id.clone(),
                        sha256: sha256.clone(),
                        size_bytes: *size_bytes,
                        kind: kind.clone(),
                        media_type: media_type.clone(),
                    };
                    let mut object = crate::resources::resource_input_evidence_json(&evidence)
                        .as_object()
                        .expect("resource evidence projects to an object")
                        .clone();
                    object.insert(
                        "type".to_string(),
                        serde_json::Value::String("resource".to_string()),
                    );
                    serde_json::Value::Object(object)
                }
            })
            .collect(),
    )
}

pub(super) fn validate_require_recovery(request: &RequireToolExecutionRecovery) -> Result<()> {
    if [
        request.session_id.as_str(),
        request.turn_id.as_str(),
        request.session_attempt_id.as_str(),
        request.input_id.as_str(),
        request.job_id.as_str(),
        request.worker_id.as_str(),
        request.lease_token.as_str(),
        request.execution_id.as_str(),
        request.invocation_attempt_id.as_str(),
    ]
    .iter()
    .any(|value| value.is_empty())
    {
        return Err(SystemServiceError::InvalidInput(
            "tool recovery identity fields must not be empty".to_string(),
        ));
    }
    let evidence = request.evidence.as_object().ok_or_else(|| {
        SystemServiceError::InvalidInput("tool recovery evidence must be an object".to_string())
    })?;
    if evidence.get("type").and_then(serde_json::Value::as_str) != Some("ambiguous_tool_outcome") {
        return Err(SystemServiceError::InvalidInput(
            "tool recovery evidence type must be ambiguous_tool_outcome".to_string(),
        ));
    }
    let message = evidence
        .get("message")
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default();
    if message.is_empty() || message.len() > 4096 {
        return Err(SystemServiceError::InvalidInput(
            "tool recovery evidence message must contain 1 to 4096 bytes".to_string(),
        ));
    }
    if evidence
        .get("reconciliationRef")
        .and_then(serde_json::Value::as_str)
        .is_some_and(|value| value.is_empty() || value.len() > 512)
    {
        return Err(SystemServiceError::InvalidInput(
            "tool recovery reconciliation reference must contain 1 to 512 bytes".to_string(),
        ));
    }
    if serde_json::to_vec(&request.evidence)?.len() > 16_384 {
        return Err(SystemServiceError::InvalidInput(
            "tool recovery evidence exceeds 16384 bytes".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn validate_resolve_recovery(request: &ResolveToolExecutionRecovery) -> Result<()> {
    if request.execution_id.is_empty()
        || request.principal_id.is_empty()
        || request.reason.is_empty()
        || request.idempotency_key.is_empty()
        || request.expected_recovery_revision <= 0
    {
        return Err(SystemServiceError::InvalidInput(
            "tool recovery decision identity and reason must not be empty".to_string(),
        ));
    }
    if request.reason.len() > 4096 {
        return Err(SystemServiceError::InvalidInput(
            "tool recovery decision reason exceeds 4096 bytes".to_string(),
        ));
    }
    if !matches!(
        request.decision.as_str(),
        "confirm_succeeded" | "confirm_failed" | "retry" | "abandon_turn"
    ) {
        return Err(SystemServiceError::InvalidInput(
            "invalid tool recovery decision".to_string(),
        ));
    }
    match request.decision.as_str() {
        "confirm_succeeded" | "confirm_failed"
            if request.content.is_none() || request.content_digest.is_none() =>
        {
            return Err(SystemServiceError::InvalidInput(
                "confirmed tool recovery requires content and digest".to_string(),
            ));
        }
        "retry" | "abandon_turn"
            if request.content.is_some()
                || request.content_digest.is_some()
                || request.error.is_some() =>
        {
            return Err(SystemServiceError::InvalidInput(
                "retry and abandon recovery decisions cannot include result data".to_string(),
            ));
        }
        _ => {}
    }
    Ok(())
}

#[cfg(test)]
mod activity_validation_tests {
    use super::validate_activity_presentation;
    use crate::ToolActivityPresentation;

    #[test]
    fn semantic_targets_require_a_known_action_and_bounded_safe_text() {
        let valid = ToolActivityPresentation {
            summary: "Read file".to_string(),
            action: Some("read".to_string()),
            targets: Some(vec!["src/main.ts".to_string()]),
            details: None,
        };
        assert!(validate_activity_presentation(&valid).is_ok());
        assert!(validate_activity_presentation(&ToolActivityPresentation {
            action: None,
            ..valid.clone()
        })
        .is_err());
        assert!(validate_activity_presentation(&ToolActivityPresentation {
            action: Some("invented".to_string()),
            ..valid.clone()
        })
        .is_err());
        for targets in [
            vec![],
            vec!["x".to_string(); 33],
            vec!["unsafe\npath".to_string()],
            vec!["\u{754c}".repeat(342)],
        ] {
            assert!(validate_activity_presentation(&ToolActivityPresentation {
                targets: Some(targets),
                ..valid.clone()
            })
            .is_err());
        }
    }
}
