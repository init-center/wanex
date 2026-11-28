use super::{
    lifecycle::{require_session_revision, validate_session_revision},
    repository::{require_session_tx, session_has_unfinished_work_tx},
};
use crate::{Result, SessionStateTransition, SystemService, SystemServiceError};
use rusqlite::{params, OptionalExtension, Transaction};
use std::io::ErrorKind;

const PURGE_SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS session_deleted (
      id TEXT PRIMARY KEY,
      revision INTEGER NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS session_deleted_no_reuse BEFORE INSERT ON session
    WHEN NEW.id IN (SELECT id FROM session_deleted)
    BEGIN SELECT RAISE(ABORT, 'deleted session ID cannot be reused'); END;
    CREATE TRIGGER IF NOT EXISTS session_deleted_no_event BEFORE INSERT ON event_log
    WHEN NEW.scope_session_id IN (SELECT id FROM session_deleted)
    BEGIN SELECT RAISE(ABORT, 'deleted session cannot record events'); END;

    CREATE TABLE IF NOT EXISTS session_attachment_purge (
      session_id TEXT NOT NULL,
      expected_revision INTEGER NOT NULL,
      logical_path TEXT NOT NULL PRIMARY KEY
    );
    CREATE INDEX IF NOT EXISTS idx_session_attachment_purge_session
      ON session_attachment_purge(session_id, expected_revision);
";

fn deletion_initialized(conn: &rusqlite::Connection) -> Result<bool> {
    Ok(conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_attachment_purge')
            AND EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_deleted')",
        [],
        |row| row.get(0),
    )?)
}

impl SystemService {
    pub(crate) fn initialize_session_deletion(&self) -> Result<()> {
        let mut conn = self.connect()?;
        if !deletion_initialized(&conn)? {
            let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
            if !deletion_initialized(&tx)? {
                tx.execute_batch(PURGE_SCHEMA)?;
            }
            tx.commit()?;
        }
        drop(conn);
        // A previous process can stop after committing the database deletion.
        // Retain failed unlinks for a subsequent open or explicit retry.
        let _ = self.finish_session_attachment_purge(None);
        Ok(())
    }

    pub fn delete_archived_session(&self, request: &SessionStateTransition) -> Result<()> {
        let id = &request.session_id;
        validate_session_revision(id, request.expected_revision)?;
        let mut conn = self.connect()?;
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        if tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM session_deleted WHERE id = ? AND revision = ?)",
            params![id, request.expected_revision],
            |row| row.get::<_, bool>(0),
        )? {
            tx.commit()?;
            return self.finish_session_attachment_purge(Some(request));
        }
        let session = require_session_tx(&tx, id)?;
        require_session_revision(&session, request.expected_revision)?;
        if session.status != "archived" || session.kind != "agent" || session.scope.is_some() {
            return Err(SystemServiceError::Conflict(
                "only archived ordinary conversations can be deleted".into(),
            ));
        }
        tx.pragma_update(None, "defer_foreign_keys", "ON")?;
        tx.execute_batch(include_str!("delete.sql"))?;
        tx.execute("INSERT INTO deleting_sessions VALUES (?)", [id])?;
        tx.execute(
            "INSERT INTO deleting_graphs SELECT id FROM delegation_graph
             WHERE json_extract(metadata_json, '$.kind') = 'agent_tasks'
               AND json_extract(metadata_json, '$.parentSessionId') = ?",
            [id],
        )?;
        tx.execute(
            "INSERT INTO deleting_sessions SELECT id FROM session
             WHERE scope_kind = 'agent_task' AND scope_id IN deleting_graphs",
            [],
        )?;
        let sessions = identifiers(&tx, "SELECT id FROM deleting_sessions")?;
        for session_id in &sessions {
            if session_has_unfinished_work_tx(&tx, session_id)? {
                return Err(SystemServiceError::Conflict(
                    "conversation has unfinished work".into(),
                ));
            }
        }
        tx.execute_batch(
            "INSERT INTO deleting_jobs
               SELECT job_id FROM session_turn WHERE session_id IN deleting_sessions
               UNION SELECT job_id FROM session_attempt WHERE session_id IN deleting_sessions
               UNION SELECT job_id FROM context_epoch WHERE session_id IN deleting_sessions AND job_id IS NOT NULL
               UNION SELECT job_id FROM media_generation_operation WHERE session_id IN deleting_sessions
               UNION SELECT scheduler_job_id FROM delegation_graph_node WHERE graph_id IN deleting_graphs AND scheduler_job_id IS NOT NULL;",
        )?;
        if tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM scheduler_job WHERE id IN deleting_jobs
               AND state NOT IN ('succeeded', 'failed', 'cancelled'))",
            [],
            |row| row.get::<_, bool>(0),
        )? {
            return Err(SystemServiceError::Conflict(
                "conversation has unfinished jobs".into(),
            ));
        }
        collect_attachments(&tx)?;
        tx.execute_batch(include_str!("purge-events.sql"))?;
        tx.execute_batch(
            "INSERT INTO session_deleted SELECT id, revision FROM session WHERE id IN deleting_sessions;",
        )?;
        tx.execute_batch(include_str!("purge.sql"))?;
        if tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM deleting_resources)",
            [],
            |row| row.get(0),
        )? {
            keep_shared_attachments(&tx)?;
        }
        tx.execute(
            "INSERT INTO session_attachment_purge
             SELECT ?, ?, logical_path FROM resource WHERE id IN deleting_resources",
            params![id, request.expected_revision],
        )?;
        tx.execute_batch(
            "DELETE FROM event_log WHERE scope_resource_id IN deleting_resources;
             DELETE FROM resource_ticket WHERE resource_id IN deleting_resources;
             DELETE FROM resource_provenance WHERE resource_id IN deleting_resources;
             DELETE FROM resource WHERE id IN deleting_resources;
             DROP TABLE deleting_resources;
             DROP TABLE deleting_jobs;
             DROP TABLE deleting_graphs;
             DROP TABLE deleting_sessions;",
        )?;
        tx.commit()?;
        self.finish_session_attachment_purge(Some(request))
    }

    fn finish_session_attachment_purge(
        &self,
        session: Option<&SessionStateTransition>,
    ) -> Result<()> {
        let mut conn = self.connect()?;
        if !conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM session_attachment_purge
             WHERE (?1 IS NULL OR (session_id = ?1 AND expected_revision = ?2)))",
            params![
                session.map(|s| &s.session_id),
                session.map(|s| s.expected_revision)
            ],
            |row| row.get::<_, bool>(0),
        )? {
            return Ok(());
        }
        let tx = crate::db::begin_immediate_write_transaction(&mut conn)?;
        let mut query = tx.prepare(
            "SELECT logical_path FROM session_attachment_purge
             WHERE (?1 IS NULL OR (session_id = ?1 AND expected_revision = ?2))
             ORDER BY logical_path",
        )?;
        let paths = query
            .query_map(
                params![
                    session.map(|s| &s.session_id),
                    session.map(|s| s.expected_revision)
                ],
                |row| row.get::<_, String>(0),
            )?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        drop(query);
        let mut failure = None;
        for logical_path in paths {
            let reused = tx
                .query_row(
                    "SELECT 1 FROM resource WHERE logical_path = ?",
                    [&logical_path],
                    |_| Ok(()),
                )
                .optional()?
                .is_some();
            if !reused {
                if let Err(error) = self.unlink_session_attachment(&logical_path) {
                    failure.get_or_insert(error);
                    continue;
                }
            }
            tx.execute(
                "DELETE FROM session_attachment_purge WHERE logical_path = ?",
                [&logical_path],
            )?;
        }
        tx.commit()?;
        failure.map_or(Ok(()), Err)
    }

    fn unlink_session_attachment(&self, logical_path: &str) -> Result<()> {
        crate::util::validate_logical_path(logical_path)?;
        let path = self.root_dir.join("files").join(logical_path);
        // Only standard immutable ingestion paths are scheduled. Check any
        // resolved parent too, so an unexpected symlink cannot redirect unlink.
        let storage = self.root_dir.canonicalize()?.join("files");
        let expected = storage.join(logical_path);
        let Some(parent) = path.parent() else {
            return Err(SystemServiceError::Invariant(
                "attachment has no parent".into(),
            ));
        };
        match parent.canonicalize() {
            Ok(resolved) if Some(resolved.as_path()) == expected.parent() => {}
            Ok(_) => {
                return Err(SystemServiceError::Invariant(
                    "attachment path escaped storage".into(),
                ))
            }
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error.into()),
        }
        match std::fs::remove_file(&expected) {
            Ok(()) => {}
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
        crate::util::sync_parent_dir(&expected)
    }
}

fn identifiers(tx: &Transaction<'_>, sql: &str) -> Result<Vec<String>> {
    let mut query = tx.prepare(sql)?;
    let rows = query.query_map([], |row| row.get(0))?;
    rows.collect::<std::result::Result<_, _>>()
        .map_err(Into::into)
}

fn collect_attachments(tx: &Transaction<'_>) -> Result<()> {
    tx.execute_batch(
        "INSERT INTO deleting_resources
         WITH messages(value) AS (
           SELECT content_json FROM session_input WHERE session_id IN deleting_sessions
           UNION ALL SELECT content_json FROM session_message WHERE session_id IN deleting_sessions
           UNION ALL SELECT content_json FROM session_turn_control WHERE session_id IN deleting_sessions
         ), parts(value) AS (
           SELECT part.value FROM messages, json_each(messages.value) part WHERE part.type = 'object'
         ), content(value) AS (
           SELECT value FROM parts
           UNION ALL SELECT item.value FROM parts, json_each(parts.value, '$.content') item
             WHERE json_extract(parts.value, '$.type') = 'tool_result' AND item.type = 'object'
           UNION ALL SELECT item.value FROM tool_execution, json_each(content_json) item
             WHERE session_id IN deleting_sessions AND item.type = 'object'
         ), attached(id) AS (
           SELECT json_extract(value, '$.resourceId') FROM content WHERE json_extract(value, '$.type') = 'resource'
           UNION SELECT part.atom FROM media_generation_operation, json_each(output_resource_ids_json) part
             WHERE session_id IN deleting_sessions AND part.type = 'text'
         )
         SELECT r.id FROM attached JOIN resource r ON r.id = attached.id
         WHERE r.origin IN ('user_upload', 'model_output', 'tool_output')
           AND substr(r.id, 1, 4) = 'res_' AND length(r.id) = 68 AND substr(r.id, 5) NOT GLOB '*[^a-f0-9]*'
           AND r.logical_path = 'resources/' || r.kind || '/' || substr(r.id, 5);",
    )?;
    Ok(())
}

fn keep_shared_attachments(tx: &Transaction<'_>) -> Result<()> {
    // ID equality is deliberately conservative for data that can embed opaque
    // structured results. Membership is determined before deleting any bytes.
    tx.execute_batch(include_str!("shared-attachments.sql"))?;
    Ok(())
}
