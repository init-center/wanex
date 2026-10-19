use crate::{
    rows::row_to_media_generation_operation, GetMediaGenerationOperation,
    ListMediaGenerationOperations, MediaGenerationOperationRecord, Result, SystemService,
    SystemServiceError,
};
use rusqlite::{params, OptionalExtension};

const OPERATION_SELECT: &str = "SELECT id, job_id, principal_id, idempotency_key,
    session_id, turn_id, source_message_id, tool_execution_id, tool_call_id,
    state, binding_json, dispatch_attempt, external_operation_id,
    provider_checkpoint_json, poll_count, consecutive_poll_failures, next_poll_at,
    last_poll_error_json, output_references_json, output_resource_ids_json,
    progress_json, error_json, cancel_requested_at, cancel_reason,
    created_at, updated_at, finished_at FROM media_generation_operation";

pub(super) fn get_operation_tx(
    tx: &rusqlite::Transaction<'_>,
    operation_id: &str,
) -> Result<MediaGenerationOperationRecord> {
    get_optional_operation_tx(tx, operation_id)?.ok_or_else(|| {
        SystemServiceError::Invariant(format!(
            "media generation operation not found: {operation_id}"
        ))
    })
}

pub(super) fn get_optional_operation_tx(
    tx: &rusqlite::Transaction<'_>,
    operation_id: &str,
) -> Result<Option<MediaGenerationOperationRecord>> {
    tx.query_row(
        &format!("{OPERATION_SELECT} WHERE id = ?"),
        params![operation_id],
        row_to_media_generation_operation,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn find_by_idempotency_tx(
    tx: &rusqlite::Transaction<'_>,
    idempotency_key: &str,
) -> Result<Option<MediaGenerationOperationRecord>> {
    tx.query_row(
        &format!("{OPERATION_SELECT} WHERE idempotency_key = ?"),
        params![idempotency_key],
        row_to_media_generation_operation,
    )
    .optional()
    .map_err(Into::into)
}

pub(super) fn find_by_tool_execution_tx(
    tx: &rusqlite::Transaction<'_>,
    tool_execution_id: &str,
) -> Result<Option<MediaGenerationOperationRecord>> {
    tx.query_row(
        &format!("{OPERATION_SELECT} WHERE tool_execution_id = ?"),
        params![tool_execution_id],
        row_to_media_generation_operation,
    )
    .optional()
    .map_err(Into::into)
}

impl SystemService {
    pub fn get_media_generation(
        &self,
        request: &GetMediaGenerationOperation,
    ) -> Result<Option<MediaGenerationOperationRecord>> {
        let conn = self.connect()?;
        conn.query_row(
            &format!("{OPERATION_SELECT} WHERE id = ?"),
            params![request.operation_id],
            row_to_media_generation_operation,
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn list_media_generations(
        &self,
        request: &ListMediaGenerationOperations,
    ) -> Result<Vec<MediaGenerationOperationRecord>> {
        let conn = self.connect()?;
        let limit = request.limit.unwrap_or(100).clamp(1, 1000);
        let mut statement = conn.prepare(&format!(
            "{OPERATION_SELECT} WHERE (?1 IS NULL OR principal_id = ?1)
             AND (?2 IS NULL OR state = ?2)
             ORDER BY updated_at DESC, id ASC LIMIT ?3"
        ))?;
        let rows = statement.query_map(
            params![request.principal_id, request.state, limit],
            row_to_media_generation_operation,
        )?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(Into::into)
    }
}
