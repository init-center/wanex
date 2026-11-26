use crate::{Result, SystemService, SystemServiceError};
use rusqlite::{params_from_iter, types::Value as SqlValue};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};

const MAX_MODEL_ROWS: usize = 100;
const MAX_DAY_ROWS: usize = 90;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ReadUsageSummary {
    pub since_ms: Option<i64>,
    pub until_ms: Option<i64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct UsageTotals {
    pub requests: u64,
    pub sessions: u64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub total_tokens: u64,
    pub cache_read_tokens: u64,
    pub cache_write_tokens: u64,
    pub reasoning_tokens: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UsageModelBreakdown {
    pub provider_id: String,
    pub model_id: String,
    pub requests: u64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub total_tokens: u64,
    pub cache_read_tokens: u64,
    pub cache_write_tokens: u64,
    pub reasoning_tokens: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UsageDayBreakdown {
    pub day: String,
    pub requests: u64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub total_tokens: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UsageSummary {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub since_ms: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub until_ms: Option<i64>,
    pub totals: UsageTotals,
    pub by_model: Vec<UsageModelBreakdown>,
    pub by_day: Vec<UsageDayBreakdown>,
}

#[derive(Default)]
struct Counts {
    input_tokens: u64,
    output_tokens: u64,
    total_tokens: u64,
    cache_read_tokens: u64,
    cache_write_tokens: u64,
    reasoning_tokens: u64,
}

struct FoldedCall {
    sequence: i64,
    started_at: i64,
    session_id: Option<String>,
    provider_id: String,
    model_id: String,
    counts: Counts,
}

impl SystemService {
    pub fn read_usage_summary(&self, request: &ReadUsageSummary) -> Result<UsageSummary> {
        if let (Some(since), Some(until)) = (request.since_ms, request.until_ms) {
            if since > until {
                return Err(SystemServiceError::InvalidInput(
                    "usage summary since_ms cannot exceed until_ms".into(),
                ));
            }
        }

        let conn = self.connect()?;
        let mut totals = UsageTotals::default();
        let mut sessions = HashSet::<String>::new();
        let mut by_model = HashMap::<(String, String), UsageModelBreakdown>::new();
        let mut by_day = BTreeMap::<String, UsageDayBreakdown>::new();

        let mut add_record = |session_id: Option<&str>,
                              started_at: i64,
                              provider_id: String,
                              model_id: String,
                              counts: Counts| {
            totals.requests = totals.requests.saturating_add(1);
            totals.input_tokens = totals.input_tokens.saturating_add(counts.input_tokens);
            totals.output_tokens = totals.output_tokens.saturating_add(counts.output_tokens);
            totals.total_tokens = totals.total_tokens.saturating_add(counts.total_tokens);
            totals.cache_read_tokens = totals
                .cache_read_tokens
                .saturating_add(counts.cache_read_tokens);
            totals.cache_write_tokens = totals
                .cache_write_tokens
                .saturating_add(counts.cache_write_tokens);
            totals.reasoning_tokens = totals
                .reasoning_tokens
                .saturating_add(counts.reasoning_tokens);
            if let Some(sid) = session_id {
                if !sid.is_empty() {
                    sessions.insert(sid.to_string());
                }
            }

            let model_entry = by_model
                .entry((provider_id.clone(), model_id.clone()))
                .or_insert_with(|| UsageModelBreakdown {
                    provider_id,
                    model_id,
                    requests: 0,
                    input_tokens: 0,
                    output_tokens: 0,
                    total_tokens: 0,
                    cache_read_tokens: 0,
                    cache_write_tokens: 0,
                    reasoning_tokens: 0,
                });
            model_entry.requests = model_entry.requests.saturating_add(1);
            model_entry.input_tokens = model_entry.input_tokens.saturating_add(counts.input_tokens);
            model_entry.output_tokens = model_entry
                .output_tokens
                .saturating_add(counts.output_tokens);
            model_entry.total_tokens = model_entry.total_tokens.saturating_add(counts.total_tokens);
            model_entry.cache_read_tokens = model_entry
                .cache_read_tokens
                .saturating_add(counts.cache_read_tokens);
            model_entry.cache_write_tokens = model_entry
                .cache_write_tokens
                .saturating_add(counts.cache_write_tokens);
            model_entry.reasoning_tokens = model_entry
                .reasoning_tokens
                .saturating_add(counts.reasoning_tokens);

            let day = utc_day_from_ms(started_at);
            let day_entry = by_day
                .entry(day.clone())
                .or_insert_with(|| UsageDayBreakdown {
                    day,
                    requests: 0,
                    input_tokens: 0,
                    output_tokens: 0,
                    total_tokens: 0,
                });
            day_entry.requests = day_entry.requests.saturating_add(1);
            day_entry.input_tokens = day_entry.input_tokens.saturating_add(counts.input_tokens);
            day_entry.output_tokens = day_entry.output_tokens.saturating_add(counts.output_tokens);
            day_entry.total_tokens = day_entry.total_tokens.saturating_add(counts.total_tokens);
        };

        // 1. Main conversation provider invocations joined with immutable turn execution bindings.
        let mut clauses = vec!["pi.response_checkpoint_json IS NOT NULL"];
        let mut values: Vec<SqlValue> = Vec::new();
        if let Some(since) = request.since_ms {
            clauses.push("pi.started_at >= ?");
            values.push(SqlValue::Integer(since));
        }
        if let Some(until) = request.until_ms {
            clauses.push("pi.started_at <= ?");
            values.push(SqlValue::Integer(until));
        }
        let inv_sql = format!(
            "SELECT pi.session_id,
                    pi.started_at,
                    COALESCE(json_extract(st.execution_binding_json, '$.modelEndpoint.connection.providerId'), 'unknown'),
                    COALESCE(json_extract(st.execution_binding_json, '$.modelEndpoint.model.id'), 'unknown'),
                    pi.response_checkpoint_json
             FROM provider_invocation pi
             JOIN session_turn st ON st.id = pi.turn_id
             WHERE {}",
            clauses.join(" AND ")
        );
        {
            let mut stmt = conn.prepare(&inv_sql)?;
            let rows = stmt.query_map(params_from_iter(values), |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                ))
            })?;
            for row in rows {
                let (session_id, started_at, provider_id, model_id, checkpoint_json) = row?;
                if let Some(counts) = parse_checkpoint_usage(&checkpoint_json) {
                    add_record(Some(&session_id), started_at, provider_id, model_id, counts);
                }
            }
        }

        // 2. Auxiliary accounted provider calls (side queries, compaction, titles, image understanding).
        // Fold latest sequence per callId so repeated streaming checkpoints never double-count.
        let mut folded_calls = HashMap::<String, FoldedCall>::new();
        {
            let mut stmt = conn.prepare(
                "SELECT scope_session_id, occurred_at, payload_json
                 FROM event_log
                 WHERE event_type = 'provider.call.accounted'",
            )?;
            let rows = stmt.query_map([], |row| {
                Ok((
                    row.get::<_, Option<String>>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })?;
            for row in rows {
                let (session_id, occurred_at, payload_json) = row?;
                let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&payload_json) else {
                    continue;
                };
                let Some(call_id) = map.get("callId").and_then(Value::as_str) else {
                    continue;
                };
                let sequence = map.get("sequence").and_then(Value::as_i64).unwrap_or(0);
                let started_at = map
                    .get("startedAt")
                    .and_then(Value::as_i64)
                    .unwrap_or(occurred_at);
                let provider_id = map
                    .get("providerId")
                    .and_then(Value::as_str)
                    .unwrap_or("unknown")
                    .to_string();
                let model_id = map
                    .get("modelId")
                    .and_then(Value::as_str)
                    .unwrap_or("unknown")
                    .to_string();
                let counts = map
                    .get("counts")
                    .map(extract_counts_value)
                    .unwrap_or_default();

                let replace = folded_calls
                    .get(call_id)
                    .is_none_or(|prev| sequence >= prev.sequence);
                if replace {
                    folded_calls.insert(
                        call_id.to_string(),
                        FoldedCall {
                            sequence,
                            started_at,
                            session_id,
                            provider_id,
                            model_id,
                            counts,
                        },
                    );
                }
            }
        }

        for call in folded_calls.into_values() {
            if request
                .since_ms
                .is_some_and(|since| call.started_at < since)
            {
                continue;
            }
            if request
                .until_ms
                .is_some_and(|until| call.started_at > until)
            {
                continue;
            }
            add_record(
                call.session_id.as_deref(),
                call.started_at,
                call.provider_id,
                call.model_id,
                call.counts,
            );
        }

        totals.sessions = sessions.len() as u64;

        let mut model_rows: Vec<UsageModelBreakdown> = by_model.into_values().collect();
        model_rows.sort_by(|a, b| {
            b.total_tokens
                .cmp(&a.total_tokens)
                .then_with(|| b.requests.cmp(&a.requests))
                .then_with(|| a.provider_id.cmp(&b.provider_id))
                .then_with(|| a.model_id.cmp(&b.model_id))
        });
        model_rows.truncate(MAX_MODEL_ROWS);

        let mut day_rows: Vec<UsageDayBreakdown> = by_day.into_values().collect();
        if day_rows.len() > MAX_DAY_ROWS {
            day_rows = day_rows.split_off(day_rows.len() - MAX_DAY_ROWS);
        }

        Ok(UsageSummary {
            since_ms: request.since_ms,
            until_ms: request.until_ms,
            totals,
            by_model: model_rows,
            by_day: day_rows,
        })
    }
}

fn parse_checkpoint_usage(checkpoint_json: &str) -> Option<Counts> {
    let parsed: Value = serde_json::from_str(checkpoint_json).ok()?;
    let usage = parsed.get("usage")?;
    if !usage.is_object() {
        return None;
    }
    Some(extract_counts_value(usage))
}

fn read_u64(map: &serde_json::Map<String, Value>, keys: &[&str]) -> u64 {
    for key in keys {
        if let Some(value) = map.get(*key).and_then(Value::as_u64) {
            return value;
        }
    }
    0
}

fn extract_counts_value(value: &Value) -> Counts {
    let Some(map) = value.as_object() else {
        return Counts::default();
    };
    let input_tokens = read_u64(map, &["inputTokens", "promptTokens", "input_tokens"]);
    let output_tokens = read_u64(map, &["outputTokens", "completionTokens", "output_tokens"]);
    let cache_read_tokens = read_u64(
        map,
        &[
            "cacheReadTokens",
            "cacheReadInputTokens",
            "cachedInputTokens",
            "cache_read_input_tokens",
        ],
    );
    let cache_write_tokens = read_u64(
        map,
        &[
            "cacheWriteTokens",
            "cacheCreationInputTokens",
            "cache_creation_input_tokens",
        ],
    );
    let reasoning_tokens = read_u64(map, &["reasoningTokens", "reasoning_tokens"]);
    let explicit_total = read_u64(map, &["totalTokens", "total_tokens"]);
    let total_tokens = if explicit_total > 0 {
        explicit_total
    } else {
        input_tokens.saturating_add(output_tokens)
    };
    Counts {
        input_tokens,
        output_tokens,
        total_tokens,
        cache_read_tokens,
        cache_write_tokens,
        reasoning_tokens,
    }
}

/// Converts epoch milliseconds to UTC `YYYY-MM-DD` (Howard Hinnant's civil-from-days algorithm).
fn utc_day_from_ms(epoch_ms: i64) -> String {
    let days = epoch_ms.div_euclid(86_400_000);
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let mut y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    if m <= 2 {
        y += 1;
    }
    format!("{y:04}-{m:02}-{d:02}")
}
