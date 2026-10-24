use crate::{Result, SessionTurnRecord};
use rusqlite::params;
use serde_json::{json, Value};

// Eligibility for a new user-requested turn, never permission to replay an attempt.
pub(super) fn has_blocking_effects_tx(
    tx: &rusqlite::Transaction<'_>,
    source: &SessionTurnRecord,
) -> Result<bool> {
    let mut query = tx.prepare(
        "SELECT descriptor_json, state, tool_name FROM tool_execution
         WHERE turn_id=? AND attempt_count>0",
    )?;
    let mut rows = query.query(params![source.id])?;
    while let Some(row) = rows.next()? {
        let descriptor: Value = serde_json::from_str(&row.get::<_, String>(0)?)?;
        if descriptor["risk"] == "read_only" {
            continue;
        }
        let state: String = row.get(1)?;
        let name: String = row.get(2)?;
        if !is_completed_authorization(&descriptor, &state, &name, &source.execution_binding) {
            return Ok(true);
        }
    }
    Ok(false)
}

fn is_completed_authorization(
    descriptor: &Value,
    state: &str,
    name: &str,
    execution_binding: &Value,
) -> bool {
    if state != "succeeded"
        || descriptor["risk"] != "mutating"
        || descriptor["effectScope"] != "authorization"
        || descriptor["idempotent"] != true
        || descriptor["concurrency"] != "exclusive"
        || descriptor["resultMode"] != "immediate"
        || descriptor["name"] != name
    {
        return false;
    }
    let runtime_binding = &descriptor["runtimeBinding"];
    if ["implementationId", "implementationRevision"]
        .iter()
        .any(|key| {
            runtime_binding[key]
                .as_str()
                .is_none_or(|value| value.trim().is_empty())
        })
    {
        return false;
    }
    let Some(tools) = execution_binding["toolSnapshot"]["tools"].as_array() else {
        return false;
    };
    let mut declared = descriptor.clone();
    let Some(object) = declared.as_object_mut() else {
        return false;
    };
    object.remove("runtimeBinding");
    let expected = json!({"descriptor": declared, "runtimeBinding": runtime_binding});
    tools.contains(&expected)
}
