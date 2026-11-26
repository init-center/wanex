mod agent_tasks;
mod atomic_file;
mod budget;
mod channel;
mod config;
mod connector;
mod context;
mod db;
mod delegation;
mod doctor;
mod error;
mod event_store;
mod events;
mod execution_environment;
mod media_generation;
mod messages;
mod model_options;
mod models;
mod objective;
mod plan;
mod plugin;
mod provider_invocations;
mod resources;
mod rows;
mod run_control;
mod turn_queue;
pub use turn_queue::{
    MutateSessionTurnQueue, MutateSessionTurnQueueReceipt, ReadSessionTurnQueue,
    SessionTurnQueueItem, SessionTurnQueueSnapshot,
};
mod scheduler;
mod secret_references;
mod session_accounting;
mod session_admission;
mod session_search;
pub use session_search::{SearchSessions, SessionSearchHit};
mod sessions;
mod team;
mod tools;
mod turns;
mod usage_summary;
pub use usage_summary::{
    ReadUsageSummary, UsageDayBreakdown, UsageModelBreakdown, UsageSummary, UsageTotals,
};
mod util;
mod workspace;
mod workspace_child;
mod workspace_file_attributes;
mod workspace_lock;
mod workspace_snapshot;
mod workspace_transaction;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub use error::{Result, SystemServiceError};
pub use models::*;
pub use workspace_child::run_workspace_child_helper;
pub use workspace_lock::run_workspace_lock_helper;
pub use workspace_snapshot::{run_workspace_snapshot_helper, WorkspaceSnapshotRootIdentity};
pub use workspace_transaction::{
    run_workspace_inspection_helper, run_workspace_transaction_helper,
};

pub const SERVICE_NAME: &str = "wanex-system-service";
pub const CURRENT_SCHEMA_VERSION: i64 = 28;
const BASELINE_SCHEMA: &str = include_str!("../schema.sql");

#[derive(Debug)]
pub struct SystemService {
    root_dir: PathBuf,
    db_path: PathBuf,
    idle_connections: Mutex<Vec<rusqlite::Connection>>,
    workspace_apply_claim_gate: Mutex<()>,
}

impl SystemService {
    pub fn open(root_dir: impl AsRef<Path>) -> Result<Self> {
        let root_dir = root_dir.as_ref().to_path_buf();
        fs::create_dir_all(&root_dir)?;
        fs::create_dir_all(root_dir.join("files"))?;
        let db_path = root_dir.join("state.db");
        let service = Self {
            root_dir,
            db_path,
            idle_connections: Mutex::new(Vec::new()),
            workspace_apply_claim_gate: Mutex::new(()),
        };
        service.initialize_schema()?;
        service.initialize_session_accounting()?;
        service.initialize_session_deletion()?;
        service.initialize_session_search()?;
        service.initialize_session_fork()?;
        service.reconcile_interrupted_team_responses_on_open()?;
        Ok(service)
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }
}
