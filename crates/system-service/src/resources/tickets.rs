use crate::{
    CleanupExpiredResourceTickets, EventScope, ResourceCapability, ResourceTicket,
    ResourceTicketCleanupReceipt, Result, RuntimeEvent, SystemService,
};
use rusqlite::params;
use uuid::Uuid;

impl SystemService {
    pub fn create_resource_ticket(
        &self,
        principal_id: &str,
        resource_id: &str,
        capability: ResourceCapability,
        expires_at: i64,
    ) -> Result<ResourceTicket> {
        let ticket = ResourceTicket {
            id: format!("rt_{}", Uuid::now_v7()),
            principal_id: principal_id.to_string(),
            resource_id: resource_id.to_string(),
            capability,
            expires_at,
            revoked_at: None,
        };

        let conn = self.connect()?;
        conn.execute(
            "INSERT INTO resource_ticket (
                id, principal_id, resource_id, capability,
                expires_at, revoked_at, created_at
             ) VALUES (?, ?, ?, ?, ?, NULL, ?)",
            params![
                ticket.id,
                ticket.principal_id,
                ticket.resource_id,
                ticket.capability.as_str(),
                ticket.expires_at,
                crate::util::now_ms(),
            ],
        )?;

        Ok(ticket)
    }

    pub fn cleanup_expired_resource_tickets(
        &self,
        request: &CleanupExpiredResourceTickets,
    ) -> Result<ResourceTicketCleanupReceipt> {
        let now_ms = request.now_ms.unwrap_or_else(crate::util::now_ms);
        let limit = request.limit.unwrap_or(1_000).clamp(1, 10_000);

        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let revoked_ticket_ids = {
            let mut statement = tx.prepare(
                "SELECT id
                 FROM resource_ticket
                 WHERE revoked_at IS NULL
                   AND expires_at <= ?
                 ORDER BY expires_at ASC, id ASC
                 LIMIT ?",
            )?;
            let rows =
                statement.query_map(params![now_ms, limit], |row| row.get::<_, String>(0))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };

        for ticket_id in &revoked_ticket_ids {
            tx.execute(
                "UPDATE resource_ticket
                 SET revoked_at = ?
                 WHERE id = ?
                   AND revoked_at IS NULL",
                params![now_ms, ticket_id],
            )?;
        }

        tx.commit()?;

        let receipt = ResourceTicketCleanupReceipt {
            revoked_count: revoked_ticket_ids.len() as u32,
            revoked_ticket_ids,
            now_ms,
        };

        if receipt.revoked_count > 0 {
            self.append_event(&RuntimeEvent {
                id: format!("evt_{}", Uuid::now_v7()),
                event_type: "resource.ticket.cleanup".to_string(),
                scope: EventScope::default(),
                payload: serde_json::to_value(&receipt)?,
                occurred_at: now_ms,
            })?;
        }

        Ok(receipt)
    }
}
