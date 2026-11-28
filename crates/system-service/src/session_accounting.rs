use crate::{Result, SystemService, SystemServiceError};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

const PAGE_SIZE: usize = 256;

impl SystemService {
    /// An additive, disposable cache has its own format. It never changes the
    /// authoritative store version or asks a user to recreate conversation data.
    pub(crate) fn initialize_session_accounting(&self) -> Result<()> {
        let mut conn = self.connect()?;
        if accounting_initialized(&conn)? {
            return Ok(());
        }
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        if !accounting_initialized(&tx)? {
            tx.execute_batch(include_str!("session_accounting/schema.sql"))?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn read_session_accounting(
        &self,
        session_id: &str,
        version: i64,
        changes: bool,
        after_revision: Option<i64>,
        expected_revision: Option<i64>,
    ) -> Result<Value> {
        validate_coordinates(session_id, version)?;
        if after_revision.is_some_and(|value| value < 0)
            || expected_revision.is_some_and(|value| value < 0)
        {
            return Err(invalid("invalid accounting revision"));
        }
        let mut conn = self.connect()?;
        let tx = crate::db::begin_read_transaction(&mut conn)?;
        let (revision, context_revision, reset_revision) = source_revisions(&tx, session_id)?;
        let mut result = json!({
            "sessionId":session_id,"revision":revision,"contextRevision":context_revision,
            "resetRevision":reset_revision,
            "hasUsage":tx.prepare_cached("SELECT EXISTS(SELECT 1 FROM session_accounting_change WHERE session_id=? AND kind IN ('invocation','call'))")?.query_row([session_id],|row|row.get::<_,bool>(0))?,
        });
        let checkpoint = tx.prepare_cached(
            "SELECT revision,context_revision,summary_json,CASE WHEN ? AND revision <> ? THEN state_json ELSE NULL END
             FROM session_accounting_checkpoint WHERE session_id=? AND version=?",
        )?.query_row(
            params![changes && after_revision.is_none(),revision,session_id,version],
            |row|Ok((row.get::<_,i64>(0)?,row.get::<_,i64>(1)?,row.get::<_,String>(2)?,row.get::<_,Option<String>>(3)?)),
        ).optional()?;
        let mut base_revision = 0;
        if let Some((saved_revision, saved_context, summary, state)) = checkpoint {
            // Bad derived JSON is a cache miss; authoritative sources are intact.
            if let (Ok(summary), Ok(state)) = (
                serde_json::from_str::<Value>(&summary),
                state
                    .map(|raw| serde_json::from_str::<Value>(&raw))
                    .transpose(),
            ) {
                if saved_revision <= revision && saved_revision >= reset_revision {
                    let mut saved = json!({"revision":saved_revision,"contextRevision":saved_context,"summary":summary});
                    if let Some(state) = state {
                        saved["state"] = state;
                    }
                    result["checkpoint"] = saved;
                    base_revision = saved_revision;
                }
            }
        }
        if changes && expected_revision.is_none_or(|expected| expected == revision) {
            let after = after_revision.unwrap_or(base_revision);
            if after > revision {
                return Err(invalid("accounting cursor exceeds source revision"));
            }
            let mut query=tx.prepare_cached("SELECT revision,kind,source_id FROM session_accounting_change WHERE session_id=? AND revision>? ORDER BY revision LIMIT ?")?;
            let rows = query
                .query_map(params![session_id, after, (PAGE_SIZE + 1) as i64], |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                    ))
                })?
                .collect::<std::result::Result<Vec<_>, _>>()?;
            let has_more = rows.len() > PAGE_SIZE;
            let page = &rows[..rows.len().min(PAGE_SIZE)];
            let through = page.last().map_or(after, |(seq, _, _)| *seq);
            let source_values = load_source_values_batch(&tx, session_id, page)?;
            let mut values = Vec::with_capacity(page.len());
            for (seq, kind, id) in page {
                if let Some(value) = source_values.get(&(kind.as_str(), id.as_str())) {
                    values.push(json!({"revision":seq,"kind":kind,"id":id,"value":value}));
                }
            }
            result["changes"] = json!(values);
            result["hasMore"] = json!(has_more);
            result["throughRevision"] = json!(if has_more { through } else { revision });
        }
        tx.commit()?;
        Ok(result)
    }

    pub fn checkpoint_session_accounting(
        &self,
        session_id: &str,
        version: i64,
        expected_revision: i64,
        context_revision: i64,
        summary: &Value,
        state: &Value,
    ) -> Result<bool> {
        validate_coordinates(session_id, version)?;
        let summary = serde_json::to_string(summary)?;
        let state = serde_json::to_string(state)?;
        if summary.len() > 32_768
            || state.len() > 16 * 1024 * 1024
            || expected_revision < 0
            || context_revision < 0
        {
            return Err(invalid("invalid accounting checkpoint"));
        }
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        let (revision, current_context, _) = source_revisions(&tx, session_id)?;
        if revision != expected_revision || current_context != context_revision {
            return Ok(false);
        }
        // A reader using an older algorithm cannot replace a newer format.
        let newer:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM session_accounting_checkpoint WHERE session_id=? AND version>?)",params![session_id,version],|row|row.get(0))?;
        if newer {
            return Ok(false);
        }
        tx.execute("INSERT INTO session_accounting_checkpoint(session_id,version,revision,context_revision,summary_json,state_json) VALUES (?,?,?,?,?,?) ON CONFLICT(session_id) DO UPDATE SET version=excluded.version,revision=excluded.revision,context_revision=excluded.context_revision,summary_json=excluded.summary_json,state_json=excluded.state_json",params![session_id,version,revision,context_revision,summary,state])?;
        tx.commit()?;
        Ok(true)
    }
}

fn accounting_initialized(conn: &Connection) -> Result<bool> {
    let exists:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='session_accounting_format')",[],|row|row.get(0))?;
    if !exists {
        return Ok(false);
    }
    Ok(conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM session_accounting_format WHERE version=1)",
        [],
        |row| row.get(0),
    )?)
}

fn source_revisions(conn: &Connection, session_id: &str) -> Result<(i64, i64, i64)> {
    conn.prepare_cached("SELECT COALESCE((SELECT revision FROM session_accounting_change WHERE session_id=?1 ORDER BY revision DESC LIMIT 1),0),COALESCE((SELECT revision FROM session_accounting_change WHERE session_id=?1 AND kind='context' AND source_id='_'),0),COALESCE((SELECT revision FROM session_accounting_change WHERE session_id=?1 AND kind='reset' AND source_id='_'),0)")?
        .query_row([session_id],|row|Ok((row.get(0)?,row.get(1)?,row.get(2)?)))
        .map_err(Into::into)
}

fn load_source_values_batch<'a>(
    conn: &Connection,
    session_id: &str,
    page: &'a [(i64, String, String)],
) -> Result<std::collections::HashMap<(&'a str, &'a str), Value>> {
    use rusqlite::{params_from_iter, types::Value as SqlValue};
    use std::collections::{HashMap, HashSet};

    let mut ids_by_kind: HashMap<&'a str, Vec<&'a str>> = HashMap::new();
    let mut seen: HashSet<(&'a str, &'a str)> = HashSet::new();
    for (_, kind, id) in page {
        let k = kind.as_str();
        if matches!(k, "turn" | "invocation" | "tool" | "call") && seen.insert((k, id.as_str())) {
            ids_by_kind.entry(k).or_default().push(id.as_str());
        }
    }

    let mut results: HashMap<(&'a str, &'a str), Value> = HashMap::with_capacity(seen.len());
    for (kind, ids) in ids_by_kind {
        let placeholders = vec!["?"; ids.len()].join(",");
        let sql = match kind {
            "turn" => format!(
                "SELECT id, json_object('id',id,'sessionId',session_id,'executionBinding',json_object('digest',execution_binding_digest,'modelEndpoint',json_object('protocol',json(json_extract(execution_binding_json,'$.modelEndpoint.protocol'))))) FROM session_turn WHERE session_id=? AND id IN ({placeholders})"
            ),
            "invocation" => format!(
                "SELECT id, json_object('id', id, 'sessionId', session_id, 'turnId', turn_id, 'step', step, 'invocationNumber', invocation_number, 'assistantMessageId', assistant_message_id, 'executionBindingDigest', execution_binding_digest, 'state', state, 'startedAt', started_at, 'updatedAt', updated_at, 'finishedAt', finished_at, 'responseCheckpoint', json_object('usage', json(json_extract(response_checkpoint_json, '$.usage')), 'metrics', json(json_extract(response_checkpoint_json, '$.metrics')), 'contextUsage', json(json_extract(response_checkpoint_json, '$.contextUsage')))) FROM provider_invocation WHERE session_id=? AND id IN ({placeholders})"
            ),
            "tool" => format!(
                "SELECT id, json_object('id',id,'sessionId',session_id,'createdAt',created_at,'finishedAt',finished_at) FROM tool_execution WHERE session_id=? AND id IN ({placeholders})"
            ),
            "call" => format!(
                "SELECT id, json_object('id',id,'type',event_type,'scope',json_object('sessionId',scope_session_id,'turnId',scope_turn_id),'payload',json(payload_json),'occurredAt',occurred_at) FROM event_log WHERE scope_session_id=? AND event_type='provider.call.accounted' AND id IN ({placeholders})"
            ),
            _ => continue,
        };
        let mut sql_params = Vec::with_capacity(1 + ids.len());
        sql_params.push(SqlValue::Text(session_id.to_string()));
        let mut id_lookup: HashMap<&str, &'a str> = HashMap::with_capacity(ids.len());
        for id in ids {
            id_lookup.insert(id, id);
            sql_params.push(SqlValue::Text(id.to_string()));
        }
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(params_from_iter(sql_params), |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        for row in rows {
            let (id, raw) = row?;
            if let Some(&key_id) = id_lookup.get(id.as_str()) {
                results.insert((kind, key_id), serde_json::from_str(&raw)?);
            }
        }
    }
    Ok(results)
}

fn validate_coordinates(session_id: &str, version: i64) -> Result<()> {
    if session_id.is_empty() || session_id.len() > 512 || version < 1 {
        return Err(invalid("invalid accounting coordinates"));
    }
    Ok(())
}
fn invalid(message: &str) -> SystemServiceError {
    SystemServiceError::InvalidInput(message.into())
}

#[cfg(test)]
mod tests;
