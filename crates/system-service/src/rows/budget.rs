use crate::{BudgetAmount, BudgetGrantRecord, BudgetScopeRecord, BudgetUsageEntryRecord};

pub(crate) fn row_to_budget_scope(row: &rusqlite::Row<'_>) -> rusqlite::Result<BudgetScopeRecord> {
    let limit_json: String = row.get(3)?;
    let usage_json: String = row.get(4)?;
    let limit = budget_amount_from_json(&limit_json, 3)?;
    let usage = budget_amount_from_json(&usage_json, 4)?;
    Ok(BudgetScopeRecord {
        id: row.get(0)?,
        kind: row.get(1)?,
        owner_id: row.get(2)?,
        limit,
        usage,
        window_kind: row.get(5)?,
        state: row.get(6)?,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
    })
}

pub(crate) fn row_to_budget_grant(row: &rusqlite::Row<'_>) -> rusqlite::Result<BudgetGrantRecord> {
    let requested_json: String = row.get(4)?;
    let committed_json: Option<String> = row.get(5)?;
    let requested = budget_amount_from_json(&requested_json, 4)?;
    let committed = committed_json
        .map(|raw| budget_amount_from_json(&raw, 5))
        .transpose()?;
    Ok(BudgetGrantRecord {
        id: row.get(0)?,
        scope_id: row.get(1)?,
        principal_id: row.get(2)?,
        reason: row.get(3)?,
        requested,
        committed,
        state: row.get(6)?,
        idempotency_key: row.get(7)?,
        expires_at: row.get(8)?,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
    })
}

pub(crate) fn row_to_budget_usage_entry(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<BudgetUsageEntryRecord> {
    let usage_json: String = row.get(2)?;
    Ok(BudgetUsageEntryRecord {
        id: row.get(0)?,
        grant_id: row.get(1)?,
        usage: budget_amount_from_json(&usage_json, 2)?,
        source: row.get(3)?,
        source_id: row.get(4)?,
        idempotency_key: row.get(5)?,
        created_at: row.get(6)?,
    })
}

fn budget_amount_from_json(raw: &str, column: usize) -> rusqlite::Result<BudgetAmount> {
    serde_json::from_str(raw).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(
            column,
            rusqlite::types::Type::Text,
            Box::new(error),
        )
    })
}
