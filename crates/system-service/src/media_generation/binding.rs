use crate::{Result, SystemServiceError};
use rusqlite::params;
use serde_json::Value;

/// A model can only name resources it has already seen. Every input resource of a
/// conversation-linked media operation must be the exact available Resource and
/// must appear in a canonical message of the same Session (a user attachment, a
/// tool result, or an earlier generation), so a forged or foreign resourceId
/// cannot be sent to a media provider.
pub(super) fn require_session_visible_media_inputs_tx(
    tx: &rusqlite::Transaction<'_>,
    session_id: &str,
    binding: &Value,
) -> Result<()> {
    let resources = binding
        .get("request")
        .and_then(|request| request.get("inputResources"))
        .and_then(Value::as_array)
        .ok_or_else(|| {
            SystemServiceError::Invariant(
                "deferred media request has no inputResources".to_string(),
            )
        })?;
    for evidence in resources {
        let resource_id = evidence
            .get("resourceId")
            .and_then(Value::as_str)
            .ok_or_else(|| {
                SystemServiceError::Invariant("media input resource has no resourceId".to_string())
            })?;
        let record = crate::resources::get_resource_tx(tx, resource_id).map_err(|_| {
            SystemServiceError::InvalidInput(format!(
                "media input resource is not available: {resource_id}"
            ))
        })?;
        let expected =
            crate::resources::resource_input_evidence_json(&crate::ResourceInputEvidence {
                resource_id: record.id.clone(),
                sha256: record.sha256.clone(),
                size_bytes: record.size_bytes,
                kind: record.kind.clone(),
                media_type: record.media_type.clone(),
            });
        if record.state != "available" || &expected != evidence {
            return Err(SystemServiceError::InvalidInput(format!(
                "media input resource does not match its available record: {resource_id}"
            )));
        }
        let visible: bool = tx.query_row(
            "SELECT EXISTS(
                SELECT 1 FROM session_message AS message, json_tree(message.content_json) AS part
                 WHERE message.session_id = ?1
                   AND part.key = 'resourceId'
                   AND part.atom = ?2
             )",
            params![session_id, resource_id],
            |row| row.get(0),
        )?;
        if !visible {
            return Err(SystemServiceError::InvalidInput(format!(
                "media input resource is not part of this conversation: {resource_id}"
            )));
        }
    }
    Ok(())
}

pub(super) fn validate_frozen_media_route(
    execution_binding: &Value,
    descriptor: &Value,
    media_binding: &Value,
) -> Result<()> {
    let requirements = descriptor
        .get("requiredCapabilities")
        .and_then(Value::as_array)
        .ok_or_else(|| {
            SystemServiceError::Invariant(
                "deferred media tool has no frozen capability requirement".to_string(),
            )
        })?;
    if requirements.len() != 1 {
        return Err(SystemServiceError::Invariant(
            "deferred media tool must own exactly one capability requirement".to_string(),
        ));
    }
    let requirement = &requirements[0];
    let routes = execution_binding
        .get("capabilityRoutes")
        .and_then(Value::as_array)
        .ok_or_else(|| {
            SystemServiceError::Invariant(
                "turn execution binding has no capability routes".to_string(),
            )
        })?;
    let route = routes
        .iter()
        .find(|route| route.get("requirement") == Some(requirement))
        .ok_or_else(|| {
            SystemServiceError::Invariant(
                "deferred media tool requirement is not frozen into the turn".to_string(),
            )
        })?;

    let media = media_binding
        .as_object()
        .expect("validated media binding is an object");
    let mut endpoint = serde_json::Map::new();
    for key in [
        "endpointId",
        "endpointDigest",
        "connection",
        "protocol",
        "model",
    ] {
        endpoint.insert(
            key.to_string(),
            media
                .get(key)
                .expect("validated media endpoint field")
                .clone(),
        );
    }
    if route.get("modelEndpoint") != Some(&Value::Object(endpoint)) {
        return Err(SystemServiceError::Invariant(
            "deferred media binding endpoint is not the frozen capability route".to_string(),
        ));
    }

    let request = media
        .get("request")
        .and_then(Value::as_object)
        .expect("validated media request is an object");
    let requirement = requirement.as_object().ok_or_else(|| {
        SystemServiceError::Invariant("tool capability requirement is invalid".to_string())
    })?;
    if requirement.get("operation") != request.get("operation")
        || requirement.get("outputModalities")
            != Some(&Value::Array(vec![request
                .get("outputModality")
                .expect("validated media output modality")
                .clone()]))
        || requirement
            .get("features")
            .and_then(Value::as_array)
            .is_none_or(|features| !features.is_empty())
    {
        return Err(SystemServiceError::Invariant(
            "deferred media request does not match its frozen capability requirement".to_string(),
        ));
    }
    let mut actual_inputs = vec!["text"];
    for resource in request
        .get("inputResources")
        .and_then(Value::as_array)
        .expect("validated media input resources")
    {
        let modality = media_resource_input_modality(
            resource
                .as_object()
                .expect("validated media resource evidence"),
        )?;
        if !actual_inputs.contains(&modality) {
            actual_inputs.push(modality);
        }
    }
    let required_inputs = requirement
        .get("inputModalities")
        .and_then(Value::as_array)
        .ok_or_else(|| {
            SystemServiceError::Invariant(
                "tool capability input modalities are invalid".to_string(),
            )
        })?;
    // The tool declares minimum inputs. Optional reference inputs have already
    // been checked against this exact frozen endpoint during binding validation.
    if required_inputs.iter().any(|required| {
        required
            .as_str()
            .is_none_or(|input| !actual_inputs.contains(&input))
    }) {
        return Err(SystemServiceError::Invariant(
            "deferred media inputs do not match the frozen capability requirement".to_string(),
        ));
    }
    Ok(())
}

pub(super) fn validate_media_generation_binding(binding: &Value) -> Result<()> {
    let binding = binding.as_object().ok_or_else(|| {
        SystemServiceError::InvalidInput("media generation binding must be an object".to_string())
    })?;
    require_exact_media_keys(
        binding,
        &[
            "endpointId",
            "endpointDigest",
            "connection",
            "protocol",
            "model",
            "request",
            "requestDigest",
        ],
        "media generation binding",
    )?;
    let mut endpoint = serde_json::Map::new();
    for key in [
        "endpointId",
        "endpointDigest",
        "connection",
        "protocol",
        "model",
    ] {
        endpoint.insert(
            key.to_string(),
            binding
                .get(key)
                .expect("required media endpoint field")
                .clone(),
        );
    }
    crate::sessions::validate_capability_model_endpoint_binding(&endpoint)?;

    let request = binding
        .get("request")
        .and_then(Value::as_object)
        .ok_or_else(|| {
            SystemServiceError::InvalidInput(
                "media generation binding request must be an object".to_string(),
            )
        })?;
    require_exact_media_keys(
        request,
        &[
            "operation",
            "prompt",
            "outputModality",
            "inputResources",
            "options",
        ],
        "media generation binding request",
    )?;
    let operation = required_media_string(request, "operation")?;
    if operation == "image.generate" {
        crate::model_options::validate_values(
            endpoint
                .get("model")
                .and_then(|model| model.get("generationOptions")),
            request.get("options").expect("required media options"),
        )?;
    }
    if !matches!(
        operation,
        "image.generate" | "video.generate" | "audio.synthesize"
    ) {
        return Err(SystemServiceError::InvalidInput(
            "media generation operation is invalid".to_string(),
        ));
    }
    let output = required_media_string(request, "outputModality")?;
    let expected_output = match operation {
        "video.generate" => "video",
        "audio.synthesize" => "audio",
        _ => "image",
    };
    if output != expected_output {
        return Err(SystemServiceError::InvalidInput(format!(
            "{operation} requires {expected_output} output"
        )));
    }
    if required_media_string(request, "prompt")?.trim().is_empty() {
        return Err(SystemServiceError::InvalidInput(
            "media generation prompt must not be empty".to_string(),
        ));
    }
    let resources = request
        .get("inputResources")
        .and_then(Value::as_array)
        .ok_or_else(|| {
            SystemServiceError::InvalidInput(
                "media generation inputResources must be an array".to_string(),
            )
        })?;
    crate::sessions::validate_resource_bindings(resources)?;
    let mut inputs = vec!["text".to_string()];
    for resource in resources {
        let modality = media_resource_input_modality(
            resource
                .as_object()
                .expect("validated media input resource object"),
        )?;
        if !inputs.iter().any(|value| value == modality) {
            inputs.push(modality.to_string());
        }
    }
    crate::sessions::validate_endpoint_supports_requirement(
        &endpoint,
        operation,
        &inputs,
        &[output.to_string()],
        &[],
    )?;
    if let Some(limit) = endpoint
        .get("model")
        .and_then(Value::as_object)
        .and_then(|model| model.get("limits"))
        .and_then(Value::as_object)
        .and_then(|limits| limits.get("maxInputResources"))
        .and_then(Value::as_u64)
    {
        if resources.len() as u64 > limit {
            return Err(SystemServiceError::InvalidInput(
                "media generation input resources exceed model limit".to_string(),
            ));
        }
    }

    let request_digest = required_media_string(binding, "requestDigest")?;
    crate::sessions::validate_sha256(request_digest, "media generation binding requestDigest")?;
    let actual_request_digest =
        crate::util::hex_sha256(serde_json::to_string(&Value::Object(request.clone()))?.as_bytes());
    if actual_request_digest != request_digest {
        return Err(SystemServiceError::InvalidInput(
            "media generation requestDigest does not match its content".to_string(),
        ));
    }
    Ok(())
}

fn require_exact_media_keys(
    object: &serde_json::Map<String, Value>,
    allowed: &[&str],
    owner: &str,
) -> Result<()> {
    if object.len() != allowed.len() || object.keys().any(|key| !allowed.contains(&key.as_str())) {
        return Err(SystemServiceError::InvalidInput(format!(
            "{owner} contains missing or unknown fields"
        )));
    }
    Ok(())
}

fn required_media_string<'a>(
    object: &'a serde_json::Map<String, Value>,
    key: &str,
) -> Result<&'a str> {
    object
        .get(key)
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            SystemServiceError::InvalidInput(format!(
                "media generation {key} must be a non-empty string"
            ))
        })
}

fn media_resource_input_modality(
    resource: &serde_json::Map<String, Value>,
) -> Result<&'static str> {
    let kind = required_media_string(resource, "kind")?;
    match kind {
        "image" => return Ok("image"),
        "audio" => return Ok("audio"),
        "video" => return Ok("video"),
        "document" => return Ok("document"),
        _ => {}
    }
    let media_type = resource.get("mediaType").and_then(Value::as_str);
    if media_type.is_some_and(|value| value.starts_with("image/")) {
        return Ok("image");
    }
    if media_type.is_some_and(|value| value.starts_with("audio/")) {
        return Ok("audio");
    }
    if media_type.is_some_and(|value| value.starts_with("video/")) {
        return Ok("video");
    }
    if media_type.is_some_and(|value| value == "application/pdf" || value.starts_with("text/")) {
        return Ok("document");
    }
    Err(SystemServiceError::InvalidInput(
        "media generation input resource has no supported modality".to_string(),
    ))
}
