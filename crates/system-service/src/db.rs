use crate::{Result, SystemService, SystemServiceError, BASELINE_SCHEMA, CURRENT_SCHEMA_VERSION};
use rusqlite::{Connection, Transaction, TransactionBehavior};
use std::ops::{Deref, DerefMut};
use std::sync::Mutex;
use std::time::Duration;

const SQLITE_BUSY_TIMEOUT: Duration = Duration::from_secs(5);
const CURRENT_SCHEMA_NAME: &str = "baseline";
const MAX_IDLE_CONNECTIONS: usize = 4;

/// Reuse SQLite's connection/schema cache, never query results or transactions.
/// The pool mutex is released before any SQL, including nested service calls.
pub(crate) struct ServiceConnection<'a> {
    connection: Option<Connection>,
    busy_timeout: Duration,
    idle: &'a Mutex<Vec<(Connection, Duration)>>,
}

impl Deref for ServiceConnection<'_> {
    type Target = Connection;

    fn deref(&self) -> &Connection {
        self.connection.as_ref().expect("leased SQLite connection")
    }
}

impl DerefMut for ServiceConnection<'_> {
    fn deref_mut(&mut self) -> &mut Connection {
        self.connection.as_mut().expect("leased SQLite connection")
    }
}

impl Drop for ServiceConnection<'_> {
    fn drop(&mut self) {
        if let Some(connection) = self.connection.take() {
            // Dropping an unfinished transaction must close/roll back its
            // connection, never carry a snapshot or write lock to the next call.
            if std::thread::panicking() || !connection.is_autocommit() {
                return;
            }
            if let Ok(mut idle) = self.idle.lock() {
                if idle.len() < MAX_IDLE_CONNECTIONS {
                    idle.push((connection, self.busy_timeout));
                }
            }
        }
    }
}

impl SystemService {
    pub(crate) fn initialize_schema(&self) -> Result<()> {
        let conn = self.connect()?;
        if application_table_count(&conn)? != 0 {
            return validate_schema_marker(&conn);
        }

        conn.execute_batch("BEGIN IMMEDIATE")?;
        let initialize = (|| {
            if application_table_count(&conn)? == 0 {
                conn.execute_batch(BASELINE_SCHEMA)?;
            }
            Ok::<(), crate::SystemServiceError>(())
        })();
        match initialize {
            Ok(()) => conn.execute_batch("COMMIT")?,
            Err(error) => {
                let _ = conn.execute_batch("ROLLBACK");
                return Err(error);
            }
        }
        validate_schema_marker(&conn)
    }

    pub(crate) fn connect(&self) -> Result<ServiceConnection<'_>> {
        self.connect_with_busy_timeout(SQLITE_BUSY_TIMEOUT)
    }

    pub(crate) fn connect_with_busy_timeout(
        &self,
        timeout: Duration,
    ) -> Result<ServiceConnection<'_>> {
        let available = self
            .idle_connections
            .lock()
            .map_err(|_| SystemServiceError::Invariant("SQLite connection pool poisoned".into()))?
            .pop();
        // Do not wait for another borrower: service methods may nest and the
        // image worker may run alongside RPC. Only idle retention is bounded.
        let (conn, applied_timeout) = match available {
            Some((connection, previous_timeout)) => (connection, Some(previous_timeout)),
            None => {
                let connection = Connection::open(&self.db_path)?;
                connection.pragma_update(None, "foreign_keys", "ON")?;
                connection.pragma_update(None, "synchronous", "NORMAL")?;
                (connection, None)
            }
        };
        if applied_timeout != Some(timeout) {
            conn.busy_timeout(timeout)?;
        }
        Ok(ServiceConnection {
            connection: Some(conn),
            busy_timeout: timeout,
            idle: &self.idle_connections,
        })
    }
}

pub(crate) fn begin_write_transaction(conn: &mut Connection) -> Result<Transaction<'_>> {
    conn.transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(Into::into)
}

pub(crate) fn begin_immediate_write_transaction(conn: &mut Connection) -> Result<Transaction<'_>> {
    conn.transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(Into::into)
}

pub(crate) fn begin_read_transaction(conn: &mut Connection) -> Result<Transaction<'_>> {
    conn.transaction_with_behavior(TransactionBehavior::Deferred)
        .map_err(Into::into)
}

fn application_table_count(conn: &Connection) -> Result<i64> {
    conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master
         WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
        [],
        |row| row.get(0),
    )
    .map_err(Into::into)
}

fn validate_schema_marker(conn: &Connection) -> Result<()> {
    if !has_schema_marker_table(conn)? {
        return Err(unsupported_schema("current baseline marker is missing"));
    }

    let mut statement =
        conn.prepare("SELECT version, name FROM schema_metadata ORDER BY version")?;
    let rows = statement.query_map([], |row| {
        Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
    })?;
    let markers = rows.collect::<std::result::Result<Vec<_>, _>>()?;
    let expected = vec![(CURRENT_SCHEMA_VERSION, CURRENT_SCHEMA_NAME.to_string())];
    if markers != expected {
        return Err(unsupported_schema(&format!(
            "expected {expected:?}, found {markers:?}"
        )));
    }
    Ok(())
}

fn has_schema_marker_table(conn: &Connection) -> Result<bool> {
    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master
         WHERE type = 'table' AND name = 'schema_metadata'",
        [],
        |row| row.get(0),
    )?;
    Ok(count == 1)
}

fn unsupported_schema(detail: &str) -> crate::SystemServiceError {
    crate::SystemServiceError::Invariant(format!(
        "unsupported pre-release store schema: {detail}; recreate the store"
    ))
}

#[cfg(test)]
mod tests;
