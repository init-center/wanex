use super::validation::{binding_string, require_allowed_keys, require_exact_keys};
use crate::{Result, SystemServiceError};

pub(super) fn validate_model_reasoning(
    model: &serde_json::Map<String, serde_json::Value>,
    protocol: &serde_json::Map<String, serde_json::Value>,
    selection: Option<&serde_json::Value>,
) -> Result<()> {
    let fail = || {
        SystemServiceError::InvalidJobRequest(
            "invalid model reasoning capability or selection".into(),
        )
    };
    let Some(value) = model.get("reasoning") else {
        return if selection.is_none() {
            Ok(())
        } else {
            Err(fail())
        };
    };
    let capability = value.as_object().ok_or_else(fail)?;
    require_allowed_keys(
        capability,
        &["kind", "options", "source"],
        2,
        "model.reasoning",
    )?;
    if capability
        .get("source")
        .is_some_and(|s| s != "provider" && s != "custom")
    {
        return Err(fail());
    }
    if capability.get("kind").is_some_and(|s| s == "disabled") {
        return if capability.get("source").is_some_and(|s| s == "custom")
            && capability
                .get("options")
                .and_then(|v| v.as_array())
                .is_some_and(|v| v.is_empty())
            && selection.is_none()
        {
            Ok(())
        } else {
            Err(fail())
        };
    }
    let kind = binding_string(capability, "kind")?;
    let protocol_id = binding_string(protocol, "id")?;
    let protocol_matches = match kind {
        "openai-effort" => {
            protocol_id == "openai-chat-completions" || protocol_id == "openai-responses"
        }
        "deepseek-effort" => protocol_id == "openai-chat-completions",
        "anthropic-effort" | "anthropic-budget" => protocol_id == "anthropic-messages",
        "gemini-level" | "gemini-budget" => protocol_id == "gemini-generate-content",
        _ => return Err(fail()),
    };
    if !protocol_matches
        || !model
            .get("features")
            .and_then(|v| v.as_array())
            .is_some_and(|v| v.iter().any(|v| v == "reasoning"))
        || !model
            .get("operations")
            .and_then(|v| v.as_array())
            .is_some_and(|v| v.iter().any(|v| v == "conversation"))
    {
        return Err(fail());
    }
    let options = capability
        .get("options")
        .and_then(|v| v.as_array())
        .ok_or_else(fail)?;
    if options.is_empty() || options.len() > 16 {
        return Err(fail());
    }
    let token = |s: &str| {
        !s.is_empty()
            && s.len() <= 64
            && s.as_bytes()[0].is_ascii_lowercase()
            && s.bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
    };
    let mut ids = std::collections::HashSet::new();
    let mut values = std::collections::HashSet::new();
    for option in options {
        let option = option.as_object().ok_or_else(fail)?;
        require_exact_keys(option, &["id", "value"], "model.reasoning.options[]")?;
        let id = binding_string(option, "id")?;
        if !token(id) || id == "default" || !ids.insert(id) {
            return Err(fail());
        }
        let value = option.get("value").ok_or_else(fail)?;
        if kind.ends_with("budget") {
            let min = if kind == "anthropic-budget" { 1024 } else { 0 };
            if !value
                .as_u64()
                .is_some_and(|n| (min..=1_048_576).contains(&n))
            {
                return Err(fail());
            }
        } else if !value.as_str().is_some_and(token) {
            return Err(fail());
        }
        if !values.insert(value.to_string()) {
            return Err(fail());
        }
    }
    if let Some(selection) = selection {
        if !selection.as_str().is_some_and(|s| ids.contains(s)) {
            return Err(fail());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::validate_model_reasoning;
    use serde_json::json;
    #[test]
    fn validates_protocol_membership_and_budget_independently() {
        let protocol = json!({"id":"openai-chat-completions"});
        let model = json!({"operations":["conversation"],"features":["reasoning"],"reasoning":{"kind":"openai-effort","options":[{"id":"high","value":"high"}]}});
        assert!(validate_model_reasoning(
            model.as_object().unwrap(),
            protocol.as_object().unwrap(),
            Some(&json!("high"))
        )
        .is_ok());
        assert!(validate_model_reasoning(
            model.as_object().unwrap(),
            json!({"id":"openai-responses"}).as_object().unwrap(),
            Some(&json!("high"))
        )
        .is_ok());
        assert!(validate_model_reasoning(
            model.as_object().unwrap(),
            protocol.as_object().unwrap(),
            Some(&json!("low"))
        )
        .is_err());
        assert!(validate_model_reasoning(
            model.as_object().unwrap(),
            json!({"id":"anthropic-messages"}).as_object().unwrap(),
            None
        )
        .is_err());
        for bad in [
            json!({"kind":"openai-effort","options":[{"id":"default","value":"high"}]}),
            json!({"kind":"anthropic-budget","options":[{"id":"low","value":10}]}),
            json!({"kind":"gemini-budget","options":[{"id":"low","value":1.5}]}),
        ] {
            let mut model = model.clone();
            model["reasoning"] = bad;
            assert!(validate_model_reasoning(
                model.as_object().unwrap(),
                protocol.as_object().unwrap(),
                None
            )
            .is_err());
        }
    }
}
