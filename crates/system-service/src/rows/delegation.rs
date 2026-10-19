use super::json::json_from_column;
use crate::{DelegationGraphDependencyRecord, DelegationGraphNodeRecord, DelegationGraphRecord};

pub(crate) fn row_to_delegation_graph(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<DelegationGraphRecord> {
    let metadata_json: Option<String> = row.get(4)?;
    let metadata = metadata_json
        .map(|raw| json_from_column(&raw, 4))
        .transpose()?;
    Ok(DelegationGraphRecord {
        id: row.get(0)?,
        principal_id: row.get(1)?,
        title: row.get(2)?,
        state: row.get(3)?,
        metadata,
        created_at: row.get(5)?,
        updated_at: row.get(6)?,
        closed_at: row.get(7)?,
    })
}

pub(crate) fn row_to_delegation_graph_node(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<DelegationGraphNodeRecord> {
    let payload_json: String = row.get(5)?;
    let metadata_json: Option<String> = row.get(7)?;
    let payload = json_from_column(&payload_json, 5)?;
    let metadata = metadata_json
        .map(|raw| json_from_column(&raw, 7))
        .transpose()?;
    Ok(DelegationGraphNodeRecord {
        id: row.get(0)?,
        graph_id: row.get(1)?,
        kind: row.get(2)?,
        principal_id: row.get(3)?,
        state: row.get(4)?,
        payload,
        scheduler_job_id: row.get(6)?,
        metadata,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
        started_at: row.get(10)?,
        finished_at: row.get(11)?,
    })
}

pub(crate) fn row_to_delegation_graph_dependency(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<DelegationGraphDependencyRecord> {
    Ok(DelegationGraphDependencyRecord {
        id: row.get(0)?,
        graph_id: row.get(1)?,
        from_node_id: row.get(2)?,
        to_node_id: row.get(3)?,
        kind: row.get(4)?,
        created_at: row.get(5)?,
    })
}
