use serde::Deserialize;
use serde_json::Value;

type ValidationResult<T> = std::result::Result<T, String>;

const FILE_EFFECTS: [&str; 4] = ["create", "read", "remove", "write"];
const MAX_SAFE_INT: u64 = 9_007_199_254_740_991;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct BindingWire {
    revision: u64,
    environment_id: String,
    provider_id: String,
    provider_revision: String,
    capabilities: CapabilitiesWire,
    capability_digest: String,
    policy: PolicyWire,
    policy_digest: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CapabilitiesWire {
    revision: u64,
    isolation: EnforcementWire,
    filesystem: FilesystemCapabilitiesWire,
    process: ProcessCapabilitiesWire,
    pty: SupportedFlagWire,
    network: EnforcementWire,
    secret_projection: SupportedFlagWire,
    artifact_export: SupportedFlagWire,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EnforcementWire {
    enforcement: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SupportedFlagWire {
    supported: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FilesystemCapabilitiesWire {
    enforcement: String,
    effects: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProcessCapabilitiesWire {
    one_shot: bool,
    managed: bool,
    cleanup: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PolicyWire {
    revision: u64,
    filesystem: FilesystemPolicyWire,
    process: ProcessPolicyWire,
    network: String,
    isolation: String,
    pty: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FilesystemPolicyWire {
    roots: Vec<FilesystemRootWire>,
    max_read_bytes: u64,
    max_directory_entries: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FilesystemRootWire {
    id: String,
    effects: Vec<String>,
    read_only_paths: Option<Vec<String>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProcessPolicyWire {
    one_shot: bool,
    managed: bool,
    cleanup: String,
    environment_variables: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ApplicationScopeWire {
    kind: String,
    id: String,
    digest: String,
    metadata: Value,
}

pub(crate) fn validate_binding(value: &Value, label: &str) -> ValidationResult<()> {
    let binding: BindingWire = serde_json::from_value(value.clone())
        .map_err(|err| format!("{label} is invalid: {err}"))?;
    check_revision(binding.revision, &format!("{label}.revision"))?;
    check_bounded(&binding.environment_id, &format!("{label}.environmentId"))?;
    check_bounded(&binding.provider_id, &format!("{label}.providerId"))?;
    check_bounded(
        &binding.provider_revision,
        &format!("{label}.providerRevision"),
    )?;
    validate_capabilities(&binding.capabilities, &format!("{label}.capabilities"))?;
    check_sha256(
        &binding.capability_digest,
        &format!("{label}.capabilityDigest"),
    )?;
    let raw_capabilities = value
        .get("capabilities")
        .ok_or_else(|| format!("{label}.capabilities is required"))?;
    if crate::util::digest_json(raw_capabilities) != binding.capability_digest {
        return Err(format!(
            "{label}.capabilityDigest does not match its content"
        ));
    }
    validate_policy(&binding.policy, &format!("{label}.policy"))?;
    check_sha256(&binding.policy_digest, &format!("{label}.policyDigest"))?;
    let raw_policy = value
        .get("policy")
        .ok_or_else(|| format!("{label}.policy is required"))?;
    if crate::util::digest_json(raw_policy) != binding.policy_digest {
        return Err(format!("{label}.policyDigest does not match its content"));
    }
    Ok(())
}

pub(crate) fn validate_application_scope(value: &Value, label: &str) -> ValidationResult<()> {
    let scope: ApplicationScopeWire = serde_json::from_value(value.clone())
        .map_err(|err| format!("{label} is invalid: {err}"))?;
    check_bounded(&scope.kind, &format!("{label}.kind"))?;
    check_bounded(&scope.id, &format!("{label}.id"))?;
    check_sha256(&scope.digest, &format!("{label}.digest"))?;
    let unsigned = serde_json::json!({
        "kind": scope.kind,
        "id": scope.id,
        "metadata": scope.metadata,
    });
    if crate::util::digest_json(&unsigned) != scope.digest {
        return Err(format!("{label}.digest does not match its content"));
    }
    Ok(())
}

fn validate_capabilities(caps: &CapabilitiesWire, label: &str) -> ValidationResult<()> {
    check_revision(caps.revision, &format!("{label}.revision"))?;
    check_allowed(
        &caps.isolation.enforcement,
        &["none", "os"],
        &format!("{label}.isolation.enforcement"),
    )?;
    check_allowed(
        &caps.filesystem.enforcement,
        &["library_guard", "os"],
        &format!("{label}.filesystem.enforcement"),
    )?;
    check_effects(
        &caps.filesystem.effects,
        &format!("{label}.filesystem.effects"),
    )?;
    if !caps.process.one_shot {
        return Err(format!("{label}.process.oneShot must be true"));
    }
    let _ = (
        caps.process.managed,
        caps.pty.supported,
        caps.secret_projection.supported,
        caps.artifact_export.supported,
    );
    check_allowed(
        &caps.process.cleanup,
        &["runtime_process_tree", "durable_supervisor"],
        &format!("{label}.process.cleanup"),
    )?;
    check_allowed(
        &caps.network.enforcement,
        &["none", "os"],
        &format!("{label}.network.enforcement"),
    )?;
    Ok(())
}

fn validate_policy(policy: &PolicyWire, label: &str) -> ValidationResult<()> {
    check_revision(policy.revision, &format!("{label}.revision"))?;
    let mut previous_root: Option<&str> = None;
    for (index, root) in policy.filesystem.roots.iter().enumerate() {
        let root_label = format!("{label}.filesystem.roots.{index}");
        check_bounded(&root.id, &format!("{root_label}.id"))?;
        if previous_root.is_some_and(|prev| prev >= root.id.as_str()) {
            return Err(format!("{label}.filesystem.roots must use canonical order"));
        }
        previous_root = Some(&root.id);
        check_effects(&root.effects, &format!("{root_label}.effects"))?;
        if let Some(paths) = &root.read_only_paths {
            if paths.len() > 64 {
                return Err(format!("{root_label}.readOnlyPaths is invalid"));
            }
            let mut prev: Option<&str> = None;
            for path in paths {
                if path.is_empty()
                    || path.len() > 4096
                    || path.contains('\\')
                    || path.split('/').any(|p| {
                        p.is_empty() || p == "." || p == ".." || p.chars().any(char::is_control)
                    })
                    || prev.is_some_and(|p| p >= path.as_str())
                {
                    return Err(format!("{root_label}.readOnlyPaths is invalid"));
                }
                prev = Some(path);
            }
        }
    }
    check_positive_int(
        policy.filesystem.max_read_bytes,
        &format!("{label}.filesystem.maxReadBytes"),
    )?;
    check_positive_int(
        policy.filesystem.max_directory_entries,
        &format!("{label}.filesystem.maxDirectoryEntries"),
    )?;
    let _ = (policy.process.one_shot, policy.process.managed, policy.pty);
    check_allowed(
        &policy.process.cleanup,
        &["runtime_process_tree", "durable_supervisor"],
        &format!("{label}.process.cleanup"),
    )?;
    check_canonical_strings(
        &policy.process.environment_variables,
        &format!("{label}.process.environmentVariables"),
    )?;
    check_allowed(
        &policy.network,
        &["unrestricted", "denied"],
        &format!("{label}.network"),
    )?;
    check_allowed(
        &policy.isolation,
        &["none", "os"],
        &format!("{label}.isolation"),
    )?;
    Ok(())
}

fn check_effects(values: &[String], label: &str) -> ValidationResult<()> {
    if values.is_empty() {
        return Err(format!("{label} must contain unique effects"));
    }
    let mut previous: Option<&str> = None;
    for effect in values {
        if !FILE_EFFECTS.contains(&effect.as_str()) {
            return Err(format!("{label} contains an invalid effect"));
        }
        if previous.is_some_and(|prev| prev >= effect.as_str()) {
            return Err(format!("{label} must use canonical order"));
        }
        previous = Some(effect);
    }
    Ok(())
}

fn check_canonical_strings(values: &[String], label: &str) -> ValidationResult<()> {
    let mut previous: Option<&str> = None;
    for item in values {
        check_bounded(item, label)?;
        if previous.is_some_and(|prev| prev >= item.as_str()) {
            return Err(format!("{label} must use canonical order"));
        }
        previous = Some(item);
    }
    Ok(())
}

fn check_revision(value: u64, label: &str) -> ValidationResult<()> {
    if value != 1 {
        return Err(format!("{label} must be 1"));
    }
    Ok(())
}

fn check_bounded(value: &str, label: &str) -> ValidationResult<()> {
    let len = value.chars().count();
    if len == 0 || len > 256 {
        return Err(format!(
            "{label} must be a non-empty string of at most 256 characters"
        ));
    }
    Ok(())
}

fn check_allowed(value: &str, allowed: &[&str], label: &str) -> ValidationResult<()> {
    if !allowed.contains(&value) {
        return Err(format!("{label} is invalid"));
    }
    Ok(())
}

fn check_positive_int(value: u64, label: &str) -> ValidationResult<()> {
    if value == 0 || value > MAX_SAFE_INT {
        return Err(format!("{label} must be a positive safe integer"));
    }
    Ok(())
}

fn check_sha256(value: &str, label: &str) -> ValidationResult<()> {
    if value.len() != 64
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        return Err(format!("{label} must be a lowercase SHA-256 digest"));
    }
    Ok(())
}
