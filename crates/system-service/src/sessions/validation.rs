use crate::{Result, SystemServiceError};

pub(super) fn binding_object<'a>(
    object: &'a serde_json::Map<String, serde_json::Value>,
    key: &str,
    owner: &str,
) -> Result<&'a serde_json::Map<String, serde_json::Value>> {
    object
        .get(key)
        .and_then(serde_json::Value::as_object)
        .ok_or_else(|| {
            SystemServiceError::InvalidJobRequest(format!(
                "execution_binding.{owner}.{key} must be an object"
            ))
        })
}

pub(super) fn require_exact_keys(
    object: &serde_json::Map<String, serde_json::Value>,
    allowed: &[&str],
    owner: &str,
) -> Result<()> {
    if object.len() != allowed.len() || object.keys().any(|key| !allowed.contains(&key.as_str())) {
        return Err(SystemServiceError::InvalidJobRequest(format!(
            "{owner} contains missing or unknown fields"
        )));
    }
    Ok(())
}

pub(super) fn require_allowed_keys(
    object: &serde_json::Map<String, serde_json::Value>,
    allowed: &[&str],
    minimum: usize,
    owner: &str,
) -> Result<()> {
    if object.len() < minimum || object.keys().any(|key| !allowed.contains(&key.as_str())) {
        return Err(SystemServiceError::InvalidJobRequest(format!(
            "{owner} contains missing or unknown fields"
        )));
    }
    Ok(())
}

pub(super) fn binding_string<'a>(
    object: &'a serde_json::Map<String, serde_json::Value>,
    key: &str,
) -> Result<&'a str> {
    object
        .get(key)
        .and_then(serde_json::Value::as_str)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            SystemServiceError::InvalidJobRequest(format!(
                "execution_binding.{key} must be a non-empty string"
            ))
        })
}

pub(crate) fn validate_sha256(value: &str, label: &str) -> Result<()> {
    if value.len() != 64
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        return Err(SystemServiceError::InvalidJobRequest(format!(
            "{label} must be a lowercase sha256 digest"
        )));
    }
    Ok(())
}
