use crate::event_store::insert_event;
use crate::rows::{collect_events, row_to_event};
use crate::{QueryEvents, Result, RuntimeEvent, SystemService};
use rusqlite::{params_from_iter, types::Value};

const EVENT_SELECT: &str = "SELECT id, event_type, scope_session_id, scope_turn_id,
        scope_attempt_id, scope_input_id, scope_message_id, scope_resource_id,
        scope_plan_proposal_id, scope_objective_id, payload_json, occurred_at
 FROM event_log
 WHERE (occurred_at > ? OR (? != '' AND occurred_at = ? AND id > ?))";

impl SystemService {
    pub fn append_event(&self, event: &RuntimeEvent) -> Result<()> {
        if event.event_type == "session.history.revised" {
            return Err(crate::SystemServiceError::InvalidInput(
                "session history revisions require atomic turn admission".into(),
            ));
        }
        let conn = self.connect()?;
        insert_event(
            &conn,
            &event.id,
            &event.event_type,
            &event.scope,
            &event.payload,
            event.occurred_at,
        )
    }

    pub fn query_events(&self, query: QueryEvents) -> Result<Vec<RuntimeEvent>> {
        let conn = self.connect()?;
        let limit = i64::from(query.limit.unwrap_or(100).min(1000));
        let after = query.after_occurred_at.unwrap_or(i64::MIN);
        let after_event_id = query.after_event_id.unwrap_or_default();

        let mut sql = EVENT_SELECT.to_string();
        let mut values = vec![
            Value::Integer(after),
            Value::Text(after_event_id.clone()),
            Value::Integer(after),
            Value::Text(after_event_id),
        ];
        for (column, value) in [
            ("scope_session_id", &query.session_id),
            ("scope_plan_proposal_id", &query.plan_proposal_id),
            ("scope_objective_id", &query.objective_id),
            ("event_type", &query.event_type),
        ] {
            if let Some(value) = value {
                sql.push_str(&format!(" AND {column} = ?"));
                values.push(Value::Text(value.clone()));
            }
        }
        if let Some(ids) = &query.source_message_ids {
            let unique: std::collections::HashSet<_> = ids.iter().collect();
            if query.session_id.is_none()
                || ids.is_empty()
                || ids.len() > 200
                || unique.len() != ids.len()
                || ids.iter().any(|id| id.is_empty())
            {
                return Err(crate::SystemServiceError::InvalidInput(
                    "event source filter requires a Session and 1 to 200 unique message IDs"
                        .to_string(),
                ));
            }
            sql.push_str(&format!(
                " AND scope_message_id IN ({})",
                vec!["?"; ids.len()].join(",")
            ));
            values.extend(ids.iter().cloned().map(Value::Text));
        }
        sql.push_str(" ORDER BY occurred_at ASC, id ASC LIMIT ?");
        values.push(Value::Integer(limit));

        if query.source_message_ids.is_none() {
            let mut stmt = conn.prepare_cached(&sql)?;
            let events = collect_events(stmt.query_map(params_from_iter(values), row_to_event)?);
            events
        } else {
            let mut stmt = conn.prepare(&sql)?;
            let events = collect_events(stmt.query_map(params_from_iter(values), row_to_event)?);
            events
        }
    }
}
