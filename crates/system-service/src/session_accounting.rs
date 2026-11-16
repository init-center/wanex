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
        let tx = conn.transaction()?;
        let (revision, context_revision, reset_revision) = source_revisions(&tx, session_id)?;
        let mut result = json!({
            "sessionId":session_id,"revision":revision,"contextRevision":context_revision,
            "resetRevision":reset_revision,
            "hasUsage":tx.query_row("SELECT EXISTS(SELECT 1 FROM session_accounting_change WHERE session_id=? AND kind IN ('invocation','call'))",[session_id],|row|row.get::<_,bool>(0))?,
        });
        let checkpoint = tx.query_row(
            "SELECT revision,context_revision,summary_json,CASE WHEN ? AND revision <> ? THEN state_json ELSE NULL END
             FROM session_accounting_checkpoint WHERE session_id=? AND version=?",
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
            let mut query=tx.prepare("SELECT revision,kind,source_id FROM session_accounting_change WHERE session_id=? AND revision>? ORDER BY revision LIMIT ?")?;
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
            let mut through = after;
            let mut values = Vec::new();
            for (seq, kind, id) in rows.iter().take(PAGE_SIZE) {
                through = *seq;
                if let Some(value) = source_value(&tx, session_id, kind, id)? {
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
    conn.query_row("SELECT COALESCE((SELECT revision FROM session_accounting_change WHERE session_id=?1 ORDER BY revision DESC LIMIT 1),0),COALESCE((SELECT revision FROM session_accounting_change WHERE session_id=?1 AND kind='context' AND source_id='_'),0),COALESCE((SELECT revision FROM session_accounting_change WHERE session_id=?1 AND kind='reset' AND source_id='_'),0)",[session_id],|row|Ok((row.get(0)?,row.get(1)?,row.get(2)?))).map_err(Into::into)
}

fn source_value(
    conn: &Connection,
    session_id: &str,
    kind: &str,
    id: &str,
) -> Result<Option<Value>> {
    let sql=match kind {
        "turn"=>"SELECT json_object('id',id,'sessionId',session_id,'executionBinding',json_object('digest',execution_binding_digest,'modelEndpoint',json_object('protocol',json(json_extract(execution_binding_json,'$.modelEndpoint.protocol'))))) FROM session_turn WHERE session_id=? AND id=?",
        "invocation" => include_str!("session_accounting/invocation.sql"),
        "tool"=>"SELECT json_object('id',id,'sessionId',session_id,'createdAt',created_at,'finishedAt',finished_at) FROM tool_execution WHERE session_id=? AND id=?",
        "call"=>"SELECT json_object('id',id,'type',event_type,'scope',json_object('sessionId',scope_session_id,'turnId',scope_turn_id),'payload',json(payload_json),'occurredAt',occurred_at) FROM event_log WHERE scope_session_id=? AND id=? AND event_type='provider.call.accounted'",
        _=>return Ok(None),
    };
    let raw: Option<String> = conn
        .query_row(sql, params![session_id, id], |row| row.get(0))
        .optional()?;
    raw.map(|raw| serde_json::from_str(&raw).map_err(Into::into))
        .transpose()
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
