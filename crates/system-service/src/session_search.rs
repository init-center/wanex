use crate::{Result, SystemService, SystemServiceError};
use rusqlite::{params, types::Value as SqlValue, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

const MAX_QUERY_CHARS: usize = 200;
const MAX_FILTER_ID_CHARS: usize = 200;
const MAX_QUERY_TERMS: usize = 8;
const DEFAULT_LIMIT: usize = 20;
const MAX_LIMIT: usize = 50;
const SNIPPET_RADIUS_CHARS: usize = 56;
const MAX_SNIPPET_CHARS: usize = 160;
const SEARCH_FORMAT_VERSION: i64 = 2;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct SearchSessions {
    pub query: String,
    #[serde(default)]
    pub include_archived: bool,
    #[serde(default)]
    pub archived_only: Option<bool>,
    pub limit: Option<u32>,
    #[serde(default)]
    pub role: Option<String>,
    #[serde(default)]
    pub since_ms: Option<i64>,
    #[serde(default)]
    pub until_ms: Option<i64>,
    #[serde(default)]
    pub assistant_id: Option<String>,
    #[serde(default)]
    pub source_kind: Option<String>,
    #[serde(default)]
    pub channel_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SessionSearchHit {
    pub session_id: String,
    pub title: String,
    pub status: String,
    pub revision: i64,
    pub updated_at: i64,
    pub matched_in: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snippet: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message_role: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message_sequence: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message_created_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub assistant_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channel_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub match_count: Option<u32>,
}

struct NormalizedFilters {
    archived_only: bool,
    include_archived: bool,
    role: Option<String>,
    since_ms: Option<i64>,
    until_ms: Option<i64>,
    assistant_id: Option<String>,
    source_kind: Option<String>,
    channel_id: Option<String>,
}

impl NormalizedFilters {
    fn has_any(&self) -> bool {
        self.archived_only
            || self.role.is_some()
            || self.since_ms.is_some()
            || self.until_ms.is_some()
            || self.assistant_id.is_some()
            || self.source_kind.is_some()
            || self.channel_id.is_some()
    }

    fn status_clause(&self, alias: &str) -> String {
        if self.archived_only {
            format!("{alias}status = 'archived'")
        } else if self.include_archived {
            format!("{alias}status IN ('active', 'archived')")
        } else {
            format!("{alias}status = 'active'")
        }
    }

    fn push_meta_clauses(&self, clauses: &mut Vec<String>, sql_params: &mut Vec<SqlValue>) {
        if let Some(assistant_id) = &self.assistant_id {
            if assistant_id == "default" {
                clauses.push("m.assistant_id IS NULL".into());
            } else {
                clauses.push("m.assistant_id = ?".into());
                sql_params.push(SqlValue::Text(assistant_id.clone()));
            }
        }
        if let Some(source_kind) = &self.source_kind {
            if source_kind == "desktop" {
                clauses.push("COALESCE(m.source_kind, 'desktop') = 'desktop'".into());
            } else {
                clauses.push("m.source_kind = ?".into());
                sql_params.push(SqlValue::Text(source_kind.clone()));
            }
        }
        if let Some(channel_id) = &self.channel_id {
            clauses.push("m.channel_id = ?".into());
            sql_params.push(SqlValue::Text(channel_id.clone()));
        }
    }

    fn push_time_clauses(
        &self,
        column: &str,
        clauses: &mut Vec<String>,
        sql_params: &mut Vec<SqlValue>,
    ) {
        if let Some(since_ms) = self.since_ms {
            clauses.push(format!("{column} >= ?"));
            sql_params.push(SqlValue::Integer(since_ms));
        }
        if let Some(until_ms) = self.until_ms {
            clauses.push(format!("{column} <= ?"));
            sql_params.push(SqlValue::Integer(until_ms));
        }
    }
}

struct MessageMatchRow {
    session_id: String,
    title: String,
    status: String,
    revision: i64,
    updated_at: i64,
    assistant_id: Option<String>,
    source_kind: Option<String>,
    channel_id: Option<String>,
    message_id: String,
    role: String,
    sequence: i64,
    created_at: i64,
    plain_text: String,
}

struct SessionRow {
    session_id: String,
    title: String,
    status: String,
    revision: i64,
    updated_at: i64,
    assistant_id: Option<String>,
    source_kind: Option<String>,
    channel_id: Option<String>,
}

struct SessionMeta {
    assistant_id: Option<String>,
    source_kind: String,
    channel_id: Option<String>,
}

impl SystemService {
    /// Additive, disposable SQLite FTS5 index. Never bumps authoritative schema version.
    pub(crate) fn initialize_session_search(&self) -> Result<()> {
        let mut conn = self.connect()?;
        if search_initialized(&conn)? {
            return Ok(());
        }
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        if !search_initialized(&tx)? {
            tx.execute_batch(include_str!("session_search/schema.sql"))?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn search_sessions(&self, request: &SearchSessions) -> Result<Vec<SessionSearchHit>> {
        let trimmed = request.query.trim();
        let char_count = trimmed.chars().count();
        if char_count > MAX_QUERY_CHARS {
            return Err(SystemServiceError::InvalidInput(
                "session search query must contain 1 to 200 characters".into(),
            ));
        }
        if request.limit == Some(0) {
            return Err(SystemServiceError::InvalidInput(
                "session search limit must be positive".into(),
            ));
        }
        let filters = normalize_filters(request)?;
        if char_count == 0 && !filters.has_any() {
            return Err(SystemServiceError::InvalidInput(
                "session search query must contain 1 to 200 characters".into(),
            ));
        }

        let limit = request
            .limit
            .map(|value| (value as usize).min(MAX_LIMIT))
            .unwrap_or(DEFAULT_LIMIT);

        self.sync_dirty_session_search()?;

        let conn = self.connect()?;
        let scan_limit = (limit * 6).clamp(60, 300) as i64;

        if char_count == 0 {
            return query_filtered_browse(&conn, &filters, limit, scan_limit);
        }

        let terms = parse_search_terms(trimmed);
        let lower_terms: Vec<String> = terms.iter().map(|term| term.to_lowercase()).collect();

        let title_matches = if filters.role.is_some() {
            Vec::new()
        } else {
            query_title_matches(&conn, &lower_terms, &filters, scan_limit)?
        };
        let message_matches =
            query_message_matches(&conn, &terms, &lower_terms, &filters, scan_limit)?;

        let mut merged: HashMap<String, (u8, SessionSearchHit)> = HashMap::new();

        for row in title_matches {
            merged.insert(
                row.session_id.clone(),
                (
                    1,
                    SessionSearchHit {
                        session_id: row.session_id,
                        title: row.title,
                        status: row.status,
                        revision: row.revision,
                        updated_at: row.updated_at,
                        matched_in: "title".into(),
                        snippet: None,
                        message_id: None,
                        message_role: None,
                        message_sequence: None,
                        message_created_at: None,
                        assistant_id: row.assistant_id,
                        source_kind: row.source_kind,
                        channel_id: row.channel_id,
                        match_count: None,
                    },
                ),
            );
        }

        for row in message_matches {
            if let Some((rank, existing)) = merged.get_mut(&row.session_id) {
                if existing.message_id.is_none() {
                    let snippet = extract_snippet(&row.plain_text, &terms);
                    *rank = 0;
                    existing.matched_in = "both".into();
                    existing.snippet = Some(snippet);
                    existing.message_id = Some(row.message_id);
                    existing.message_role = Some(row.role);
                    existing.message_sequence = Some(row.sequence);
                    existing.message_created_at = Some(row.created_at);
                    existing.match_count = Some(1);
                } else {
                    existing.match_count =
                        Some(existing.match_count.unwrap_or(1).saturating_add(1));
                }
            } else {
                let snippet = extract_snippet(&row.plain_text, &terms);
                merged.insert(
                    row.session_id.clone(),
                    (
                        2,
                        SessionSearchHit {
                            session_id: row.session_id,
                            title: row.title,
                            status: row.status,
                            revision: row.revision,
                            updated_at: row.updated_at,
                            matched_in: "message".into(),
                            snippet: Some(snippet),
                            message_id: Some(row.message_id),
                            message_role: Some(row.role),
                            message_sequence: Some(row.sequence),
                            message_created_at: Some(row.created_at),
                            assistant_id: row.assistant_id,
                            source_kind: row.source_kind,
                            channel_id: row.channel_id,
                            match_count: Some(1),
                        },
                    ),
                );
            }
        }

        let mut results: Vec<(u8, SessionSearchHit)> = merged.into_values().collect();
        results.sort_by(|(rank_a, hit_a), (rank_b, hit_b)| {
            let active_a = u8::from(hit_a.status != "active");
            let active_b = u8::from(hit_b.status != "active");
            active_a
                .cmp(&active_b)
                .then_with(|| rank_a.cmp(rank_b))
                .then_with(|| hit_b.updated_at.cmp(&hit_a.updated_at))
                .then_with(|| hit_a.session_id.cmp(&hit_b.session_id))
        });

        Ok(results
            .into_iter()
            .take(limit)
            .map(|(_, hit)| hit)
            .collect())
    }

    fn sync_dirty_session_search(&self) -> Result<()> {
        let mut conn = self.connect()?;
        let has_dirty: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM session_search_dirty)",
            [],
            |row| row.get(0),
        )?;
        if !has_dirty {
            return Ok(());
        }
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        let dirty_ids: Vec<String> = {
            let mut stmt = tx.prepare("SELECT session_id FROM session_search_dirty")?;
            let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
            rows.collect::<std::result::Result<Vec<_>, _>>()?
        };
        for session_id in dirty_ids {
            tx.execute(
                "DELETE FROM session_search_doc WHERE session_id = ?",
                params![session_id],
            )?;
            tx.execute(
                "DELETE FROM session_search_meta WHERE session_id = ?",
                params![session_id],
            )?;
            let eligible: bool = tx
                .query_row(
                    "SELECT kind = 'agent' AND scope_kind IS NULL FROM session WHERE id = ?",
                    params![session_id],
                    |row| row.get(0),
                )
                .optional()?
                .unwrap_or(false);
            if eligible {
                let meta = extract_session_meta(&tx, &session_id)?;
                tx.execute(
                    "INSERT INTO session_search_meta (session_id, assistant_id, source_kind, channel_id)
                     VALUES (?, ?, ?, ?)",
                    params![session_id, meta.assistant_id, meta.source_kind, meta.channel_id],
                )?;

                let current_filter =
                    crate::sessions::history::current_message_filter(&tx, &session_id)?;
                let sql = format!(
                    "SELECT id, role, sequence, created_at, content_json
                     FROM session_message
                     WHERE session_id = ?
                       AND role IN ('user', 'assistant')
                       AND {current_filter}
                     ORDER BY sequence ASC"
                );
                let mut rows_to_insert = Vec::new();
                {
                    let mut stmt = tx.prepare(&sql)?;
                    let rows = stmt.query_map(params![session_id], |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, i64>(2)?,
                            row.get::<_, i64>(3)?,
                            row.get::<_, String>(4)?,
                        ))
                    })?;
                    for row in rows {
                        let (message_id, role, sequence, created_at, content_json) = row?;
                        let plain_text = extract_plain_text(&content_json);
                        if !plain_text.is_empty() {
                            rows_to_insert
                                .push((message_id, role, sequence, created_at, plain_text));
                        }
                    }
                }
                let mut insert = tx.prepare(
                    "INSERT INTO session_search_doc
                        (message_id, session_id, role, sequence, created_at, plain_text)
                     VALUES (?, ?, ?, ?, ?, ?)",
                )?;
                for (message_id, role, sequence, created_at, plain_text) in rows_to_insert {
                    insert.execute(params![
                        message_id, session_id, role, sequence, created_at, plain_text
                    ])?;
                }
            }
            tx.execute(
                "DELETE FROM session_search_dirty WHERE session_id = ?",
                params![session_id],
            )?;
        }
        tx.commit()?;
        Ok(())
    }
}

fn normalize_filters(request: &SearchSessions) -> Result<NormalizedFilters> {
    let role = match request.role.as_deref().map(str::trim) {
        None | Some("") => None,
        Some("user") => Some("user".to_string()),
        Some("assistant") => Some("assistant".to_string()),
        Some(_) => {
            return Err(SystemServiceError::InvalidInput(
                "session search role must be 'user' or 'assistant'".into(),
            ));
        }
    };
    let source_kind = match request.source_kind.as_deref().map(str::trim) {
        None | Some("") => None,
        Some("desktop") => Some("desktop".to_string()),
        Some("channel") => Some("channel".to_string()),
        Some(_) => {
            return Err(SystemServiceError::InvalidInput(
                "session search source_kind must be 'desktop' or 'channel'".into(),
            ));
        }
    };
    if let (Some(since_ms), Some(until_ms)) = (request.since_ms, request.until_ms) {
        if since_ms > until_ms {
            return Err(SystemServiceError::InvalidInput(
                "session search since_ms must not exceed until_ms".into(),
            ));
        }
    }
    let assistant_id = normalize_optional_filter_id(
        request.assistant_id.as_deref(),
        "session search assistant_id",
    )?;
    let channel_id =
        normalize_optional_filter_id(request.channel_id.as_deref(), "session search channel_id")?;

    Ok(NormalizedFilters {
        archived_only: request.archived_only.unwrap_or(false),
        include_archived: request.include_archived,
        role,
        since_ms: request.since_ms,
        until_ms: request.until_ms,
        assistant_id,
        source_kind,
        channel_id,
    })
}

fn normalize_optional_filter_id(raw: Option<&str>, label: &str) -> Result<Option<String>> {
    let Some(value) = raw else {
        return Ok(None);
    };
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.chars().count() > MAX_FILTER_ID_CHARS {
        return Err(SystemServiceError::InvalidInput(format!(
            "{label} must be at most {MAX_FILTER_ID_CHARS} characters"
        )));
    }
    Ok(Some(trimmed.to_string()))
}

fn extract_session_meta(tx: &Connection, session_id: &str) -> Result<SessionMeta> {
    let mut stmt = tx.prepare(
        "SELECT principal_id, origin_json
         FROM session_input
         WHERE session_id = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT 32",
    )?;
    let rows = stmt.query_map(params![session_id], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
    })?;

    let mut assistant_resolved = false;
    let mut assistant_id: Option<String> = None;
    let mut source_kind = "desktop".to_string();
    let mut channel_id: Option<String> = None;

    for row in rows {
        let (principal_id, origin_json) = row?;
        if channel_id.is_none() {
            if let Some(parsed_channel_id) = parse_channel_id(&principal_id) {
                source_kind = "channel".to_string();
                channel_id = Some(parsed_channel_id);
            }
        }
        if !assistant_resolved {
            if let Some(raw_origin) = origin_json.as_deref() {
                if let Ok(Value::Object(origin_obj)) = serde_json::from_str::<Value>(raw_origin) {
                    if let Some(Value::Object(metadata)) = origin_obj.get("metadata") {
                        if let Some(value) = metadata.get("assistantId") {
                            assistant_resolved = true;
                            assistant_id = value
                                .as_str()
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                                .map(ToOwned::to_owned);
                        }
                    }
                }
            }
        }
        if assistant_resolved && channel_id.is_some() {
            break;
        }
    }

    Ok(SessionMeta {
        assistant_id,
        source_kind,
        channel_id,
    })
}

fn parse_channel_id(principal_id: &str) -> Option<String> {
    let rest = principal_id.strip_prefix("channel:")?;
    let channel_id = rest.split(':').next()?.trim();
    if channel_id.is_empty() {
        None
    } else {
        Some(channel_id.to_string())
    }
}

fn search_initialized(conn: &Connection) -> Result<bool> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_search_format')",
        [],
        |row| row.get(0),
    )?;
    if !exists {
        return Ok(false);
    }
    let version: Option<i64> = conn
        .query_row(
            "SELECT MAX(version) FROM session_search_format",
            [],
            |row| row.get(0),
        )
        .optional()?
        .flatten();
    Ok(version == Some(SEARCH_FORMAT_VERSION))
}

fn parse_search_terms(query: &str) -> Vec<String> {
    let mut terms: Vec<String> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    let chars: Vec<char> = query.chars().collect();
    let mut idx = 0;

    let push_term = |raw: String, terms: &mut Vec<String>, seen: &mut Vec<String>| {
        let cleaned = raw.trim();
        if cleaned.is_empty() || terms.len() >= MAX_QUERY_TERMS {
            return;
        }
        let lower = cleaned.to_lowercase();
        if !seen.contains(&lower) {
            seen.push(lower);
            terms.push(cleaned.to_string());
        }
    };

    while idx < chars.len() && terms.len() < MAX_QUERY_TERMS {
        while idx < chars.len() && chars[idx].is_whitespace() {
            idx += 1;
        }
        if idx >= chars.len() {
            break;
        }
        if chars[idx] == '"' {
            if let Some(rel_end) = chars[idx + 1..].iter().position(|&c| c == '"') {
                let phrase: String = chars[idx + 1..idx + 1 + rel_end].iter().collect();
                push_term(phrase, &mut terms, &mut seen);
                idx = idx + rel_end + 2;
                continue;
            }
        }
        let start = idx;
        while idx < chars.len() && !chars[idx].is_whitespace() {
            idx += 1;
        }
        let token: String = chars[start..idx].iter().collect();
        push_term(token, &mut terms, &mut seen);
    }

    if terms.is_empty() {
        let trimmed = query.trim();
        if !trimmed.is_empty() {
            terms.push(trimmed.to_string());
        }
    }
    terms
}

fn query_filtered_browse(
    conn: &Connection,
    filters: &NormalizedFilters,
    limit: usize,
    scan_limit: i64,
) -> Result<Vec<SessionSearchHit>> {
    if filters.role.is_some() {
        let mut clauses = vec![
            "s.kind = 'agent'".to_string(),
            "s.scope_kind IS NULL".to_string(),
            filters.status_clause("s."),
        ];
        let mut sql_params: Vec<SqlValue> = Vec::new();
        if let Some(role) = &filters.role {
            clauses.push("d.role = ?".into());
            sql_params.push(SqlValue::Text(role.clone()));
        }
        filters.push_meta_clauses(&mut clauses, &mut sql_params);
        filters.push_time_clauses("d.created_at", &mut clauses, &mut sql_params);
        sql_params.push(SqlValue::Integer(scan_limit));

        let sql = format!(
            "SELECT s.id, COALESCE(s.title, ''), s.status, s.revision, s.updated_at,
                    m.assistant_id, COALESCE(m.source_kind, 'desktop'), m.channel_id,
                    d.message_id, d.role, d.sequence, d.created_at, d.plain_text
             FROM session_search_doc d
             JOIN session s ON s.id = d.session_id
             LEFT JOIN session_search_meta m ON m.session_id = s.id
             WHERE {}
             ORDER BY d.created_at DESC, d.sequence DESC
             LIMIT ?",
            clauses.join(" AND ")
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt
            .query_map(
                rusqlite::params_from_iter(sql_params),
                map_message_match_row,
            )?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        let mut merged: HashMap<String, SessionSearchHit> = HashMap::new();
        let mut order: Vec<String> = Vec::new();
        for row in rows {
            if let Some(existing) = merged.get_mut(&row.session_id) {
                existing.match_count = Some(existing.match_count.unwrap_or(1).saturating_add(1));
            } else {
                let snippet = extract_snippet(&row.plain_text, &[]);
                order.push(row.session_id.clone());
                merged.insert(
                    row.session_id.clone(),
                    SessionSearchHit {
                        session_id: row.session_id,
                        title: row.title,
                        status: row.status,
                        revision: row.revision,
                        updated_at: row.updated_at,
                        matched_in: "message".into(),
                        snippet: Some(snippet),
                        message_id: Some(row.message_id),
                        message_role: Some(row.role),
                        message_sequence: Some(row.sequence),
                        message_created_at: Some(row.created_at),
                        assistant_id: row.assistant_id,
                        source_kind: row.source_kind,
                        channel_id: row.channel_id,
                        match_count: Some(1),
                    },
                );
            }
        }
        return Ok(order
            .into_iter()
            .filter_map(|id| merged.remove(&id))
            .take(limit)
            .collect());
    }

    let mut clauses = vec![
        "s.kind = 'agent'".to_string(),
        "s.scope_kind IS NULL".to_string(),
        filters.status_clause("s."),
    ];
    let mut sql_params: Vec<SqlValue> = Vec::new();
    filters.push_meta_clauses(&mut clauses, &mut sql_params);
    filters.push_time_clauses("s.updated_at", &mut clauses, &mut sql_params);
    sql_params.push(SqlValue::Integer(limit as i64));

    let sql = format!(
        "SELECT s.id, COALESCE(s.title, ''), s.status, s.revision, s.updated_at,
                m.assistant_id, COALESCE(m.source_kind, 'desktop'), m.channel_id,
                d.message_id, d.role, d.sequence, d.created_at, d.plain_text
         FROM session s
         LEFT JOIN session_search_meta m ON m.session_id = s.id
         LEFT JOIN session_search_doc d ON d.id = (
             SELECT d2.id FROM session_search_doc d2
             WHERE d2.session_id = s.id
             ORDER BY d2.sequence DESC
             LIMIT 1
         )
         WHERE {}
         ORDER BY CASE WHEN s.status = 'active' THEN 0 ELSE 1 END, s.updated_at DESC, s.id ASC
         LIMIT ?",
        clauses.join(" AND ")
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt
        .query_map(rusqlite::params_from_iter(sql_params), |row| {
            let plain_text: Option<String> = row.get(12)?;
            let message_id: Option<String> = row.get(8)?;
            Ok(SessionSearchHit {
                session_id: row.get(0)?,
                title: row.get(1)?,
                status: row.get(2)?,
                revision: row.get(3)?,
                updated_at: row.get(4)?,
                matched_in: if message_id.is_some() {
                    "message".into()
                } else {
                    "title".into()
                },
                snippet: plain_text.map(|text| extract_snippet(&text, &[])),
                message_id,
                message_role: row.get(9)?,
                message_sequence: row.get(10)?,
                message_created_at: row.get(11)?,
                assistant_id: row.get(5)?,
                source_kind: row.get(6)?,
                channel_id: row.get(7)?,
                match_count: None,
            })
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    Ok(rows)
}

fn query_title_matches(
    conn: &Connection,
    lower_terms: &[String],
    filters: &NormalizedFilters,
    limit: i64,
) -> Result<Vec<SessionRow>> {
    let mut clauses = vec![
        "s.kind = 'agent'".to_string(),
        "s.scope_kind IS NULL".to_string(),
        filters.status_clause("s."),
        "s.title IS NOT NULL".to_string(),
    ];
    let mut sql_params: Vec<SqlValue> = Vec::new();
    for term in lower_terms {
        clauses.push("instr(lower(s.title), ?) > 0".into());
        sql_params.push(SqlValue::Text(term.clone()));
    }
    filters.push_meta_clauses(&mut clauses, &mut sql_params);
    filters.push_time_clauses("s.updated_at", &mut clauses, &mut sql_params);
    sql_params.push(SqlValue::Integer(limit));

    let sql = format!(
        "SELECT s.id, COALESCE(s.title, ''), s.status, s.revision, s.updated_at,
                m.assistant_id, COALESCE(m.source_kind, 'desktop'), m.channel_id
         FROM session s
         LEFT JOIN session_search_meta m ON m.session_id = s.id
         WHERE {}
         ORDER BY s.updated_at DESC, s.id ASC
         LIMIT ?",
        clauses.join(" AND ")
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(rusqlite::params_from_iter(sql_params), |row| {
        Ok(SessionRow {
            session_id: row.get(0)?,
            title: row.get(1)?,
            status: row.get(2)?,
            revision: row.get(3)?,
            updated_at: row.get(4)?,
            assistant_id: row.get(5)?,
            source_kind: row.get(6)?,
            channel_id: row.get(7)?,
        })
    })?;
    rows.collect::<std::result::Result<Vec<_>, _>>()
        .map_err(Into::into)
}

fn fts5_phrase_literal(term: &str) -> String {
    format!("\"{}\"", term.replace('"', "\"\""))
}

fn query_message_matches(
    conn: &Connection,
    terms: &[String],
    lower_terms: &[String],
    filters: &NormalizedFilters,
    limit: i64,
) -> Result<Vec<MessageMatchRow>> {
    let fts_terms: Vec<String> = terms
        .iter()
        .filter(|term| term.chars().count() >= 3)
        .map(|term| fts5_phrase_literal(term))
        .collect();
    let short_terms: Vec<&String> = lower_terms
        .iter()
        .filter(|term| term.chars().count() < 3)
        .collect();

    let mut clauses = vec![
        "s.kind = 'agent'".to_string(),
        "s.scope_kind IS NULL".to_string(),
        filters.status_clause("s."),
    ];
    let mut sql_params: Vec<SqlValue> = Vec::new();

    if !fts_terms.is_empty() {
        clauses.insert(0, "session_search_fts MATCH ?".into());
        sql_params.push(SqlValue::Text(fts_terms.join(" AND ")));
    }
    for short in short_terms {
        clauses.push("instr(lower(d.plain_text), ?) > 0".into());
        sql_params.push(SqlValue::Text(short.clone()));
    }
    if let Some(role) = &filters.role {
        clauses.push("d.role = ?".into());
        sql_params.push(SqlValue::Text(role.clone()));
    }
    filters.push_meta_clauses(&mut clauses, &mut sql_params);
    filters.push_time_clauses("d.created_at", &mut clauses, &mut sql_params);
    sql_params.push(SqlValue::Integer(limit));

    let sql = if !fts_terms.is_empty() {
        format!(
            "SELECT s.id, COALESCE(s.title, ''), s.status, s.revision, s.updated_at,
                    m.assistant_id, COALESCE(m.source_kind, 'desktop'), m.channel_id,
                    d.message_id, d.role, d.sequence, d.created_at, d.plain_text
             FROM session_search_fts f
             JOIN session_search_doc d ON d.id = f.rowid
             JOIN session s ON s.id = d.session_id
             LEFT JOIN session_search_meta m ON m.session_id = s.id
             WHERE {}
             ORDER BY bm25(session_search_fts), s.updated_at DESC, d.sequence DESC
             LIMIT ?",
            clauses.join(" AND ")
        )
    } else {
        format!(
            "SELECT s.id, COALESCE(s.title, ''), s.status, s.revision, s.updated_at,
                    m.assistant_id, COALESCE(m.source_kind, 'desktop'), m.channel_id,
                    d.message_id, d.role, d.sequence, d.created_at, d.plain_text
             FROM session_search_doc d
             JOIN session s ON s.id = d.session_id
             LEFT JOIN session_search_meta m ON m.session_id = s.id
             WHERE {}
             ORDER BY s.updated_at DESC, d.sequence DESC
             LIMIT ?",
            clauses.join(" AND ")
        )
    };

    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(
        rusqlite::params_from_iter(sql_params),
        map_message_match_row,
    )?;
    rows.collect::<std::result::Result<Vec<_>, _>>()
        .map_err(Into::into)
}

fn map_message_match_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<MessageMatchRow> {
    Ok(MessageMatchRow {
        session_id: row.get(0)?,
        title: row.get(1)?,
        status: row.get(2)?,
        revision: row.get(3)?,
        updated_at: row.get(4)?,
        assistant_id: row.get(5)?,
        source_kind: row.get(6)?,
        channel_id: row.get(7)?,
        message_id: row.get(8)?,
        role: row.get(9)?,
        sequence: row.get(10)?,
        created_at: row.get(11)?,
        plain_text: row.get(12)?,
    })
}

fn extract_plain_text(content_json: &str) -> String {
    let Ok(Value::Array(parts)) = serde_json::from_str::<Value>(content_json) else {
        return String::new();
    };
    let mut chunks = Vec::new();
    for part in parts {
        if part.get("type").and_then(Value::as_str) != Some("text") {
            continue;
        }
        if let Some(text) = part.get("text").and_then(Value::as_str) {
            let trimmed = text.trim();
            if !trimmed.is_empty() {
                chunks.push(trimmed.to_string());
            }
        }
    }
    chunks.join("\n")
}

fn extract_snippet(plain_text: &str, terms: &[String]) -> String {
    let normalized = collapse_whitespace(plain_text);
    let chars: Vec<char> = normalized.chars().collect();
    if chars.len() <= MAX_SNIPPET_CHARS {
        return normalized;
    }
    let mut lower_chars: Vec<char> = Vec::with_capacity(chars.len());
    let mut lower_to_orig: Vec<usize> = Vec::with_capacity(chars.len());
    for (orig_idx, ch) in chars.iter().enumerate() {
        for lower_ch in ch.to_lowercase() {
            lower_chars.push(lower_ch);
            lower_to_orig.push(orig_idx);
        }
    }
    let match_start = terms
        .iter()
        .filter_map(|term| {
            let needle: Vec<char> = term.chars().flat_map(|c| c.to_lowercase()).collect();
            find_subslice(&lower_chars, &needle).and_then(|idx| lower_to_orig.get(idx).copied())
        })
        .min()
        .unwrap_or(0);
    let start = match_start.saturating_sub(SNIPPET_RADIUS_CHARS);
    let end = (start + MAX_SNIPPET_CHARS).min(chars.len());
    let mut out = String::new();
    if start > 0 {
        out.push('…');
    }
    for ch in &chars[start..end] {
        out.push(*ch);
    }
    if end < chars.len() {
        out.push('…');
    }
    out
}

fn find_subslice(haystack: &[char], needle: &[char]) -> Option<usize> {
    if needle.is_empty() || needle.len() > haystack.len() {
        return None;
    }
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn collapse_whitespace(input: &str) -> String {
    let mut out = String::with_capacity(input.len().min(512));
    let mut prev_space = false;
    for ch in input.chars() {
        if ch.is_whitespace() || ch.is_control() {
            if !prev_space && !out.is_empty() {
                out.push(' ');
                prev_space = true;
            }
        } else {
            out.push(ch);
            prev_space = false;
        }
    }
    if out.ends_with(' ') {
        out.pop();
    }
    out
}
