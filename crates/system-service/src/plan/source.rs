use crate::{CreatePlanProposal, PlanProposalRecord, Result, SystemServiceError};
use rusqlite::{params, OptionalExtension};

pub(super) fn require_exact_source_head_tx(
    tx: &rusqlite::Transaction<'_>,
    request: &CreatePlanProposal,
) -> Result<()> {
    require_active_source_session_tx(tx, &request.source.session_id)?;
    let actual = canonical_session_head_tx(tx, &request.source.session_id)?;
    if actual
        != (
            request.source.head_sequence,
            request.source.head_message_id.clone(),
            request.source.head_turn_id.clone(),
        )
    {
        return Err(SystemServiceError::Conflict(format!(
            "plan source session head changed: {}",
            request.source.session_id
        )));
    }
    Ok(())
}

pub(super) fn require_exact_source_record_head_tx(
    tx: &rusqlite::Transaction<'_>,
    proposal: &PlanProposalRecord,
) -> Result<()> {
    require_active_source_session_tx(tx, &proposal.source.session_id)?;
    let actual = canonical_session_head_tx(tx, &proposal.source.session_id)?;
    if actual
        != (
            proposal.source.head_sequence,
            proposal.source.head_message_id.clone(),
            proposal.source.head_turn_id.clone(),
        )
    {
        return Err(SystemServiceError::Conflict(format!(
            "plan source session head changed: {}",
            proposal.source.session_id
        )));
    }
    Ok(())
}

fn require_active_source_session_tx(
    tx: &rusqlite::Transaction<'_>,
    session_id: &str,
) -> Result<()> {
    let status: Option<String> = tx
        .query_row(
            "SELECT status FROM session WHERE id = ?",
            params![session_id],
            |row| row.get(0),
        )
        .optional()?;
    match status.as_deref() {
        Some("active") => Ok(()),
        Some(_) => Err(SystemServiceError::Conflict(format!(
            "plan source session is not active: {session_id}"
        ))),
        None => Err(SystemServiceError::Invariant(format!(
            "plan source session does not exist: {session_id}"
        ))),
    }
}

fn canonical_session_head_tx(
    tx: &rusqlite::Transaction<'_>,
    session_id: &str,
) -> Result<(i64, Option<String>, Option<String>)> {
    let head = tx
        .query_row(
            "SELECT sequence, id, turn_id
             FROM session_message
             WHERE session_id = ?
             ORDER BY sequence DESC
             LIMIT 1",
            params![session_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?;
    Ok(match head {
        Some((sequence, message_id, turn_id)) => (sequence, Some(message_id), Some(turn_id)),
        None => (0, None, None),
    })
}
