use super::model_reasoning::validate_model_reasoning;
use super::validation::{
    binding_object, binding_string, require_allowed_keys, require_exact_keys, validate_sha256,
};
use crate::{Result, SystemServiceError};

pub(super) fn execution_binding_semantically_equal(
    existing: &serde_json::Value,
    requested: &serde_json::Value,
) -> bool {
    let (Some(existing), Some(requested)) = (existing.as_object(), requested.as_object()) else {
        return false;
    };
    let mut existing = existing.clone();
    let mut requested = requested.clone();
    existing.remove("digest");
    existing.remove("createdAt");
    requested.remove("digest");
    requested.remove("createdAt");
    existing == requested
}

pub(crate) fn execution_binding_digest(binding: &serde_json::Value) -> Result<String> {
    let object = binding.as_object().ok_or_else(|| {
        SystemServiceError::InvalidJobRequest("execution_binding must be an object".to_string())
    })?;
    let allowed_binding_keys = [
        "digest",
        "createdAt",
        "modelEndpoint",
        "completion",
        "capabilityRoutes",
        "resources",
        "recovery",
        "contextEvidence",
        "admissionConditions",
        "toolSnapshot",
        "permissionSnapshot",
        "executionEnvironment",
        "workspaceRoots",
        "applicationScope",
    ];
    if object
        .keys()
        .any(|key| !allowed_binding_keys.contains(&key.as_str()))
    {
        return Err(SystemServiceError::InvalidJobRequest(
            "execution_binding contains an unknown field".to_string(),
        ));
    }
    if object
        .get("createdAt")
        .and_then(serde_json::Value::as_i64)
        .is_none()
    {
        return Err(SystemServiceError::InvalidJobRequest(
            "execution_binding.createdAt must be an integer".to_string(),
        ));
    }
    let digest = binding_string(object, "digest")?;
    validate_sha256(digest, "execution_binding.digest")?;
    let model_endpoint = object
        .get("modelEndpoint")
        .and_then(serde_json::Value::as_object)
        .ok_or_else(|| {
            SystemServiceError::InvalidJobRequest(
                "execution_binding.modelEndpoint must be an object".to_string(),
            )
        })?;
    validate_model_endpoint_binding(model_endpoint)?;
    let completion = object
        .get("completion")
        .and_then(serde_json::Value::as_object)
        .ok_or_else(|| {
            SystemServiceError::InvalidJobRequest(
                "execution_binding.completion must be an object".to_string(),
            )
        })?;
    validate_completion_binding(completion)?;
    let capability_routes = object
        .get("capabilityRoutes")
        .and_then(serde_json::Value::as_array)
        .ok_or_else(|| {
            SystemServiceError::InvalidJobRequest(
                "execution_binding.capabilityRoutes must be an array".to_string(),
            )
        })?;
    validate_capability_route_bindings(capability_routes)?;
    let resources = object
        .get("resources")
        .and_then(serde_json::Value::as_array)
        .ok_or_else(|| {
            SystemServiceError::InvalidJobRequest(
                "execution_binding.resources must be an array".to_string(),
            )
        })?;
    validate_resource_bindings(resources)?;
    let recovery = object
        .get("recovery")
        .and_then(serde_json::Value::as_object)
        .ok_or_else(|| {
            SystemServiceError::InvalidJobRequest(
                "execution_binding.recovery must be an object".to_string(),
            )
        })?;
    validate_recovery_binding(recovery)?;
    if let Some(context_evidence) = object.get("contextEvidence") {
        validate_context_evidence(context_evidence)?;
    }
    if let Some(value) = object.get("workspaceRoots") {
        let roots = value
            .as_array()
            .filter(|roots| roots.len() <= 32)
            .ok_or_else(|| {
                SystemServiceError::InvalidJobRequest("invalid workspace roots".into())
            })?;
        let mut ids = std::collections::HashSet::new();
        for root in roots {
            let root = root.as_object().ok_or_else(|| {
                SystemServiceError::InvalidJobRequest("invalid workspace root".into())
            })?;
            require_exact_keys(root, &["workspaceId", "rootIdentity"], "workspace root")?;
            let id = binding_string(root, "workspaceId")?;
            if id.is_empty() || id.len() > 1024 || !ids.insert(id) {
                return Err(SystemServiceError::InvalidJobRequest(
                    "invalid workspace root identity".into(),
                ));
            }
            let identity = binding_object(root, "rootIdentity", "workspace root")?;
            require_exact_keys(
                identity,
                &["hostId", "generationKey", "rootId", "device", "inode"],
                "workspace root identity",
            )?;
            for key in ["hostId", "generationKey", "rootId", "device", "inode"] {
                let value = binding_string(identity, key)?;
                if value.is_empty() || value.len() > 1024 || value.chars().any(char::is_control) {
                    return Err(SystemServiceError::InvalidJobRequest(
                        "invalid workspace root identity".into(),
                    ));
                }
            }
        }
    }
    crate::session_admission::validate_admission_conditions(binding)?;
    if let Some(execution_environment) = object.get("executionEnvironment") {
        crate::execution_environment::validate_binding(
            execution_environment,
            "execution_binding.executionEnvironment",
        )
        .map_err(SystemServiceError::InvalidJobRequest)?;
    }
    if let Some(application_scope) = object.get("applicationScope") {
        crate::execution_environment::validate_application_scope(
            application_scope,
            "execution_binding.applicationScope",
        )
        .map_err(SystemServiceError::InvalidJobRequest)?;
    }

    let mut unsigned = object.clone();
    unsigned.remove("digest");
    let actual = crate::util::hex_sha256(
        serde_json::to_string(&serde_json::Value::Object(unsigned))?.as_bytes(),
    );
    if actual != digest {
        return Err(SystemServiceError::InvalidJobRequest(
            "execution_binding.digest does not match its content".to_string(),
        ));
    }
    Ok(digest.to_string())
}

fn validate_completion_binding(
    completion: &serde_json::Map<String, serde_json::Value>,
) -> Result<()> {
    if completion.is_empty() {
        return Ok(());
    }
    require_exact_keys(
        completion,
        &["maxOutputTokens"],
        "execution_binding.completion",
    )?;
    if completion
        .get("maxOutputTokens")
        .and_then(serde_json::Value::as_i64)
        .is_none_or(|value| value <= 0)
    {
        return Err(SystemServiceError::InvalidJobRequest(
            "execution_binding.completion.maxOutputTokens must be a positive integer".to_string(),
        ));
    }
    Ok(())
}

fn validate_recovery_binding(recovery: &serde_json::Map<String, serde_json::Value>) -> Result<()> {
    let allowed_keys = ["providerMaxAttempts", "idempotentToolMaxAttempts"];
    if recovery
        .keys()
        .any(|key| !allowed_keys.contains(&key.as_str()))
        || recovery.len() != allowed_keys.len()
    {
        return Err(SystemServiceError::InvalidJobRequest(
            "execution_binding.recovery contains missing or unknown fields".to_string(),
        ));
    }
    for key in allowed_keys {
        if recovery
            .get(key)
            .and_then(serde_json::Value::as_i64)
            .is_none_or(|value| value <= 0)
        {
            return Err(SystemServiceError::InvalidJobRequest(format!(
                "execution_binding.recovery.{key} must be a positive integer"
            )));
        }
    }
    Ok(())
}

fn validate_context_evidence(value: &serde_json::Value) -> Result<()> {
    let evidence = value.as_object().ok_or_else(|| {
        SystemServiceError::InvalidJobRequest(
            "execution_binding.contextEvidence must be an object".to_string(),
        )
    })?;
    let allowed_keys = ["revision", "instructions", "skills"];
    if evidence
        .keys()
        .any(|key| !allowed_keys.contains(&key.as_str()))
        || evidence.get("revision").is_none()
    {
        return Err(SystemServiceError::InvalidJobRequest(
            "execution_binding.contextEvidence contains missing or unknown fields".to_string(),
        ));
    }
    if evidence.get("revision").and_then(serde_json::Value::as_i64) != Some(1) {
        return Err(SystemServiceError::InvalidJobRequest(
            "execution_binding.contextEvidence.revision must be 1".to_string(),
        ));
    }
    for (name, source) in [
        ("instructions", evidence.get("instructions")),
        ("skills", evidence.get("skills")),
    ] {
        let Some(source) = source else { continue };
        let source = source.as_object().ok_or_else(|| {
            SystemServiceError::InvalidJobRequest(format!(
                "execution_binding.contextEvidence.{name} must be an object"
            ))
        })?;
        require_exact_keys(
            source,
            &["state", "sourceCount", "digest"],
            &format!("execution_binding.contextEvidence.{name}"),
        )?;
        let state = source
            .get("state")
            .and_then(serde_json::Value::as_str)
            .filter(|value| matches!(*value, "available" | "unavailable"));
        if state.is_none() {
            return Err(SystemServiceError::InvalidJobRequest(format!(
                "execution_binding.contextEvidence.{name}.state is invalid"
            )));
        }
        let source_count = source
            .get("sourceCount")
            .and_then(serde_json::Value::as_i64)
            .filter(|value| (0..=4096).contains(value));
        if source_count.is_none() {
            return Err(SystemServiceError::InvalidJobRequest(format!(
                "execution_binding.contextEvidence.{name}.sourceCount is invalid"
            )));
        }
        let digest = source
            .get("digest")
            .and_then(serde_json::Value::as_str)
            .filter(|value| {
                value.len() == 64
                    && value
                        .bytes()
                        .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
            });
        if digest.is_none() {
            return Err(SystemServiceError::InvalidJobRequest(format!(
                "execution_binding.contextEvidence.{name}.digest is invalid"
            )));
        }
    }
    Ok(())
}

fn validate_model_endpoint_binding(
    endpoint: &serde_json::Map<String, serde_json::Value>,
) -> Result<()> {
    validate_model_endpoint_binding_for_usage(endpoint, true)
}

pub(crate) fn validate_capability_model_endpoint_binding(
    endpoint: &serde_json::Map<String, serde_json::Value>,
) -> Result<()> {
    validate_model_endpoint_binding_for_usage(endpoint, false)
}

fn validate_model_endpoint_binding_for_usage(
    endpoint: &serde_json::Map<String, serde_json::Value>,
    require_conversation: bool,
) -> Result<()> {
    require_allowed_keys(
        endpoint,
        &[
            "endpointId",
            "endpointDigest",
            "connection",
            "protocol",
            "model",
            "reasoningOptionId",
        ],
        5,
        "execution_binding.modelEndpoint",
    )?;
    let endpoint_id = binding_string(endpoint, "endpointId")?;
    let endpoint_digest = binding_string(endpoint, "endpointDigest")?;
    validate_sha256(
        endpoint_digest,
        "execution_binding.modelEndpoint.endpointDigest",
    )?;
    let connection = binding_object(endpoint, "connection", "modelEndpoint")?;
    require_allowed_keys(
        connection,
        &["id", "providerId", "baseUrl", "secretRef"],
        2,
        "execution_binding.modelEndpoint.connection",
    )?;
    for key in ["id", "providerId"] {
        binding_string(connection, key)?;
    }
    for key in ["baseUrl", "secretRef"] {
        validate_optional_binding_string(connection, key, "modelEndpoint.connection")?;
    }
    let protocol = binding_object(endpoint, "protocol", "modelEndpoint")?;
    require_allowed_keys(
        protocol,
        &["id", "version"],
        1,
        "execution_binding.modelEndpoint.protocol",
    )?;
    binding_string(protocol, "id")?;
    validate_optional_binding_string(protocol, "version", "modelEndpoint.protocol")?;
    let model = binding_object(endpoint, "model", "modelEndpoint")?;
    validate_model_descriptor(model, require_conversation)?;
    validate_model_reasoning(model, protocol, endpoint.get("reasoningOptionId"))?;

    let mut normalized_endpoint = serde_json::Map::new();
    normalized_endpoint.insert(
        "id".to_string(),
        serde_json::Value::String(endpoint_id.to_string()),
    );
    for key in ["connection", "protocol", "model"] {
        normalized_endpoint.insert(
            key.to_string(),
            endpoint
                .get(key)
                .expect("required endpoint field was validated")
                .clone(),
        );
    }
    if let Some(selection) = endpoint.get("reasoningOptionId") {
        normalized_endpoint.insert("reasoningOptionId".into(), selection.clone());
    }
    let actual = crate::util::hex_sha256(
        serde_json::to_string(&serde_json::Value::Object(normalized_endpoint))?.as_bytes(),
    );
    if actual != endpoint_digest {
        return Err(SystemServiceError::InvalidJobRequest(
            "execution_binding.modelEndpoint.endpointDigest does not match its content".to_string(),
        ));
    }
    Ok(())
}

fn validate_model_descriptor(
    model: &serde_json::Map<String, serde_json::Value>,
    require_conversation: bool,
) -> Result<()> {
    require_allowed_keys(
        model,
        &[
            "id",
            "operations",
            "inputModalities",
            "outputModalities",
            "features",
            "limits",
            "behavior",
            "generationOptions",
            "reasoning",
            "catalog",
        ],
        6,
        "execution_binding.modelEndpoint.model",
    )?;
    binding_string(model, "id")?;
    let operations = descriptor_strings(
        model,
        "operations",
        &[
            "conversation",
            "image.generate",
            "video.generate",
            "audio.transcribe",
            "audio.synthesize",
        ],
        false,
    )?;
    let inputs = descriptor_strings(
        model,
        "inputModalities",
        &["text", "image", "audio", "video", "document"],
        false,
    )?;
    let outputs = descriptor_strings(
        model,
        "outputModalities",
        &["text", "image", "audio", "video"],
        false,
    )?;
    let features = descriptor_strings(
        model,
        "features",
        &["tool_calling", "parallel_tool_calls", "reasoning"],
        true,
    )?;
    if require_conversation
        && (!operations.iter().any(|value| value == "conversation")
            || !inputs.iter().any(|value| value == "text")
            || !outputs.iter().any(|value| value == "text"))
    {
        return Err(SystemServiceError::InvalidJobRequest(
            "turn model descriptor requires conversation with text input and output".to_string(),
        ));
    }
    if features.iter().any(|value| value == "parallel_tool_calls")
        && !features.iter().any(|value| value == "tool_calling")
    {
        return Err(SystemServiceError::InvalidJobRequest(
            "parallel_tool_calls requires tool_calling".to_string(),
        ));
    }
    validate_model_limits(model.get("limits"))?;
    if let Some(options) = model.get("generationOptions") {
        if !operations
            .iter()
            .any(|operation| operation == "image.generate")
        {
            return Err(SystemServiceError::InvalidJobRequest(
                "generationOptions requires image.generate".to_string(),
            ));
        }
        crate::model_options::validate_descriptors(options)?;
    }
    validate_model_behavior(model.get("behavior"), &features)?;
    let catalog = model
        .get("catalog")
        .and_then(serde_json::Value::as_object)
        .ok_or_else(|| {
            SystemServiceError::InvalidJobRequest(
                "execution_binding.modelEndpoint.model.catalog must be an object".to_string(),
            )
        })?;
    require_exact_keys(
        catalog,
        &["source", "catalogId", "revision"],
        "execution_binding.modelEndpoint.model.catalog",
    )?;
    let source = binding_string(catalog, "source")?;
    if !matches!(source, "builtin" | "provider" | "custom") {
        return Err(SystemServiceError::InvalidJobRequest(
            "model catalog source is invalid".to_string(),
        ));
    }
    binding_string(catalog, "catalogId")?;
    binding_string(catalog, "revision")?;
    Ok(())
}

fn validate_capability_route_bindings(routes: &[serde_json::Value]) -> Result<()> {
    if routes.len() > 64 {
        return Err(SystemServiceError::InvalidJobRequest(
            "execution_binding.capabilityRoutes exceeds 64 entries".to_string(),
        ));
    }
    let mut keys = std::collections::HashSet::new();
    let mut previous_key: Option<String> = None;
    for route in routes {
        let route = route.as_object().ok_or_else(|| {
            SystemServiceError::InvalidJobRequest(
                "execution_binding.capabilityRoutes must contain objects".to_string(),
            )
        })?;
        require_exact_keys(
            route,
            &["requirement", "source", "modelEndpoint"],
            "execution_binding.capabilityRoutes[]",
        )?;
        let source = binding_string(route, "source")?;
        if !matches!(source, "configured" | "single_candidate") {
            return Err(SystemServiceError::InvalidJobRequest(
                "capability route source is invalid".to_string(),
            ));
        }
        let requirement = binding_object(route, "requirement", "capabilityRoutes[]")?;
        require_exact_keys(
            requirement,
            &[
                "operation",
                "inputModalities",
                "outputModalities",
                "features",
            ],
            "execution_binding.capabilityRoutes[].requirement",
        )?;
        let operation = binding_string(requirement, "operation")?;
        // A `conversation` route is only the auxiliary image-understanding
        // endpoint for a text-only conversation model; the Turn's own
        // conversation endpoint is never a route.
        let image_understanding = operation == "conversation"
            && serde_json::Value::Object(requirement.clone())
                == serde_json::json!({
                    "operation": "conversation",
                    "inputModalities": ["text", "image"],
                    "outputModalities": ["text"],
                    "features": []
                });
        if !image_understanding
            && ![
                "image.generate",
                "video.generate",
                "audio.transcribe",
                "audio.synthesize",
            ]
            .contains(&operation)
        {
            return Err(SystemServiceError::InvalidJobRequest(
                "capability route operation is invalid".to_string(),
            ));
        }
        let inputs = capability_requirement_values(
            requirement,
            "inputModalities",
            &["text", "image", "audio", "video", "document"],
        )?;
        let outputs = capability_requirement_values(
            requirement,
            "outputModalities",
            &["text", "image", "audio", "video"],
        )?;
        let features = capability_requirement_values(
            requirement,
            "features",
            &["tool_calling", "parallel_tool_calls", "reasoning"],
        )?;
        let endpoint = binding_object(route, "modelEndpoint", "capabilityRoutes[]")?;
        validate_capability_model_endpoint_binding(endpoint)?;
        validate_endpoint_supports_requirement(endpoint, operation, &inputs, &outputs, &features)?;

        let key = serde_json::to_string(&serde_json::Value::Object(requirement.clone()))?;
        if !keys.insert(key.clone()) {
            return Err(SystemServiceError::InvalidJobRequest(
                "execution_binding.capabilityRoutes contains a duplicate requirement".to_string(),
            ));
        }
        if previous_key
            .as_ref()
            .is_some_and(|previous| previous >= &key)
        {
            return Err(SystemServiceError::InvalidJobRequest(
                "execution_binding.capabilityRoutes must use canonical order".to_string(),
            ));
        }
        previous_key = Some(key);
    }
    Ok(())
}

fn capability_requirement_values(
    requirement: &serde_json::Map<String, serde_json::Value>,
    key: &str,
    allowed: &[&str],
) -> Result<Vec<String>> {
    let values = requirement
        .get(key)
        .and_then(serde_json::Value::as_array)
        .ok_or_else(|| {
            SystemServiceError::InvalidJobRequest(format!(
                "execution_binding capability requirement {key} must be an array"
            ))
        })?;
    let mut result = Vec::with_capacity(values.len());
    let mut previous_index: Option<usize> = None;
    for value in values {
        let value = value.as_str().ok_or_else(|| {
            SystemServiceError::InvalidJobRequest(format!(
                "execution_binding capability requirement {key} must contain strings"
            ))
        })?;
        let index = allowed
            .iter()
            .position(|candidate| candidate == &value)
            .ok_or_else(|| {
                SystemServiceError::InvalidJobRequest(format!(
                    "execution_binding capability requirement {key} contains an invalid value"
                ))
            })?;
        if previous_index.is_some_and(|previous| previous >= index) {
            return Err(SystemServiceError::InvalidJobRequest(format!(
                "execution_binding capability requirement {key} must use canonical order"
            )));
        }
        previous_index = Some(index);
        result.push(value.to_string());
    }
    Ok(result)
}

pub(crate) fn validate_endpoint_supports_requirement(
    endpoint: &serde_json::Map<String, serde_json::Value>,
    operation: &str,
    inputs: &[String],
    outputs: &[String],
    features: &[String],
) -> Result<()> {
    let model = binding_object(endpoint, "model", "capabilityRoutes[].modelEndpoint")?;
    if !model_values_contain(model, "operations", operation) {
        return Err(SystemServiceError::InvalidJobRequest(
            "capability route endpoint does not satisfy its requirement".to_string(),
        ));
    }
    for (key, required) in [
        ("inputModalities", inputs),
        ("outputModalities", outputs),
        ("features", features),
    ] {
        let supported = model
            .get(key)
            .and_then(serde_json::Value::as_array)
            .expect("validated model descriptor field");
        if required.iter().any(|required| {
            !supported
                .iter()
                .any(|value| value.as_str() == Some(required.as_str()))
        }) {
            return Err(SystemServiceError::InvalidJobRequest(
                "capability route endpoint does not satisfy its requirement".to_string(),
            ));
        }
    }
    Ok(())
}

fn model_values_contain(
    model: &serde_json::Map<String, serde_json::Value>,
    key: &str,
    required: &str,
) -> bool {
    model
        .get(key)
        .and_then(serde_json::Value::as_array)
        .is_some_and(|supported| {
            supported
                .iter()
                .any(|value| value.as_str() == Some(required))
        })
}

fn descriptor_strings(
    model: &serde_json::Map<String, serde_json::Value>,
    key: &str,
    allowed: &[&str],
    allow_empty: bool,
) -> Result<Vec<String>> {
    let values = model
        .get(key)
        .and_then(serde_json::Value::as_array)
        .filter(|values| allow_empty || !values.is_empty())
        .ok_or_else(|| {
            SystemServiceError::InvalidJobRequest(format!(
                "execution_binding.modelEndpoint.model.{key} must be an array"
            ))
        })?;
    let mut result = Vec::with_capacity(values.len());
    let mut previous_index: Option<usize> = None;
    for value in values {
        let value = value.as_str().ok_or_else(|| {
            SystemServiceError::InvalidJobRequest(format!(
                "execution_binding.modelEndpoint.model.{key} must contain strings"
            ))
        })?;
        let index = allowed
            .iter()
            .position(|candidate| candidate == &value)
            .ok_or_else(|| {
                SystemServiceError::InvalidJobRequest(format!(
                    "execution_binding.modelEndpoint.model.{key} contains an invalid value"
                ))
            })?;
        if previous_index.is_some_and(|previous| previous >= index) {
            return Err(SystemServiceError::InvalidJobRequest(format!(
                "execution_binding.modelEndpoint.model.{key} must use canonical order"
            )));
        }
        previous_index = Some(index);
        result.push(value.to_string());
    }
    Ok(result)
}

fn validate_model_limits(value: Option<&serde_json::Value>) -> Result<()> {
    let Some(value) = value else {
        return Ok(());
    };
    let limits = value.as_object().ok_or_else(|| {
        SystemServiceError::InvalidJobRequest("model limits must be an object".to_string())
    })?;
    require_allowed_keys(
        limits,
        &[
            "contextWindowTokens",
            "maxInputTokens",
            "maxOutputTokens",
            "maxInputResources",
        ],
        0,
        "execution_binding.modelEndpoint.model.limits",
    )?;
    for (key, value) in limits {
        if value.as_i64().is_none_or(|value| value <= 0) {
            return Err(SystemServiceError::InvalidJobRequest(format!(
                "model limit {key} must be a positive integer"
            )));
        }
    }
    Ok(())
}

fn validate_model_behavior(value: Option<&serde_json::Value>, features: &[String]) -> Result<()> {
    let Some(value) = value else {
        return Ok(());
    };
    let behavior = value.as_object().ok_or_else(|| {
        SystemServiceError::InvalidJobRequest("model behavior must be an object".to_string())
    })?;
    require_allowed_keys(
        behavior,
        &["reasoningReplay"],
        0,
        "execution_binding.modelEndpoint.model.behavior",
    )?;
    if let Some(replay) = behavior.get("reasoningReplay") {
        let replay = replay.as_str().ok_or_else(|| {
            SystemServiceError::InvalidJobRequest(
                "model reasoningReplay must be a string".to_string(),
            )
        })?;
        if !matches!(replay, "optional" | "required" | "forbidden") {
            return Err(SystemServiceError::InvalidJobRequest(
                "model reasoningReplay is invalid".to_string(),
            ));
        }
        if !features.iter().any(|value| value == "reasoning") {
            return Err(SystemServiceError::InvalidJobRequest(
                "model reasoningReplay requires reasoning".to_string(),
            ));
        }
    }
    Ok(())
}

fn validate_optional_binding_string(
    object: &serde_json::Map<String, serde_json::Value>,
    key: &str,
    owner: &str,
) -> Result<()> {
    if object.contains_key(key) {
        object
            .get(key)
            .and_then(serde_json::Value::as_str)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| {
                SystemServiceError::InvalidJobRequest(format!(
                    "execution_binding.{owner}.{key} must be a non-empty string"
                ))
            })?;
    }
    Ok(())
}

pub(crate) fn validate_resource_bindings(resources: &[serde_json::Value]) -> Result<()> {
    let mut resource_ids = std::collections::HashSet::new();
    for resource in resources {
        let object = resource.as_object().ok_or_else(|| {
            SystemServiceError::InvalidJobRequest(
                "execution_binding.resources must contain objects".to_string(),
            )
        })?;
        let allowed_keys = ["resourceId", "sha256", "sizeBytes", "kind", "mediaType"];
        if object
            .keys()
            .any(|key| !allowed_keys.contains(&key.as_str()))
            || !(4..=5).contains(&object.len())
        {
            return Err(SystemServiceError::InvalidJobRequest(
                "execution_binding resource contains missing or unknown fields".to_string(),
            ));
        }
        let resource_id = binding_string(object, "resourceId")?;
        if !resource_ids.insert(resource_id.to_string()) {
            return Err(SystemServiceError::InvalidJobRequest(
                "execution_binding resources contain a duplicate resourceId".to_string(),
            ));
        }
        validate_sha256(
            binding_string(object, "sha256")?,
            "execution_binding.resources.sha256",
        )?;
        if object
            .get("sizeBytes")
            .and_then(serde_json::Value::as_i64)
            .is_none_or(|value| value <= 0)
        {
            return Err(SystemServiceError::InvalidJobRequest(
                "execution_binding.resources.sizeBytes must be a positive integer".to_string(),
            ));
        }
        if !matches!(
            binding_string(object, "kind")?,
            "file"
                | "image"
                | "video"
                | "audio"
                | "document"
                | "artifact"
                | "log"
                | "patch"
                | "url"
        ) {
            return Err(SystemServiceError::InvalidJobRequest(
                "execution_binding.resources.kind is invalid".to_string(),
            ));
        }
        if let Some(media_type) = object.get("mediaType") {
            if media_type.as_str().is_none_or(str::is_empty) {
                return Err(SystemServiceError::InvalidJobRequest(
                    "execution_binding.resources.mediaType must be a non-empty string".to_string(),
                ));
            }
        }
    }
    Ok(())
}
