use crate::{EventScope, Result, RuntimeEvent};

pub(crate) fn row_to_event(row: &rusqlite::Row<'_>) -> rusqlite::Result<RuntimeEvent> {
    let payload_json: String = row.get(10)?;
    let payload = serde_json::from_str(&payload_json).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(10, rusqlite::types::Type::Text, Box::new(error))
    })?;

    Ok(RuntimeEvent {
        id: row.get(0)?,
        event_type: row.get(1)?,
        scope: EventScope {
            session_id: row.get(2)?,
            turn_id: row.get(3)?,
            attempt_id: row.get(4)?,
            input_id: row.get(5)?,
            message_id: row.get(6)?,
            resource_id: row.get(7)?,
            plan_proposal_id: row.get(8)?,
            objective_id: row.get(9)?,
        },
        payload,
        occurred_at: row.get(11)?,
    })
}

pub(crate) fn collect_events(
    rows: impl Iterator<Item = rusqlite::Result<RuntimeEvent>>,
) -> Result<Vec<RuntimeEvent>> {
    let mut events = Vec::new();
    for row in rows {
        events.push(row?);
    }
    Ok(events)
}
