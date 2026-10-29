use super::*;
use crate::ProvisionTeamConversation;

impl SystemService {
    pub fn provision_team_conversation(
        &self,
        request: &ProvisionTeamConversation,
    ) -> Result<TeamConversationRecord> {
        let id = request
            .conversation
            .id
            .as_ref()
            .filter(|id| !id.is_empty())
            .ok_or_else(|| {
                SystemServiceError::Invariant(
                    "provisioning requires an exact conversation identity".into(),
                )
            })?;
        if request.participants.is_empty()
            || request.participants.len() > MAX_TEAM_TARGETS
            || request.admission_conditions.len() > MAX_TEAM_TARGETS
        {
            return Err(SystemServiceError::Invariant(
                "invalid initial membership count".into(),
            ));
        }
        let mut ids = HashSet::new();
        for participant in &request.participants {
            let participant_id = participant
                .id
                .as_ref()
                .filter(|id| !id.is_empty())
                .ok_or_else(|| {
                    SystemServiceError::Invariant(
                        "initial membership needs an exact identity".into(),
                    )
                })?;
            if participant.conversation_id != *id
                || !ids.insert(participant_id)
                || !matches!(participant.kind.as_str(), "user" | "agent")
                || (participant.kind == "agent" && participant.agent_session_id.is_none())
            {
                return Err(SystemServiceError::Invariant(
                    "invalid initial membership".into(),
                ));
            }
        }
        if let Some(lead) = &request.lead_participant_id {
            if !request.participants.iter().any(|participant| {
                participant.id.as_ref() == Some(lead) && participant.kind == "agent"
            }) || request.conversation.mode.as_deref() == Some("peer")
            {
                return Err(SystemServiceError::Invariant(
                    "invalid initial team lead".into(),
                ));
            }
        }
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let existed = get_conversation_tx(&tx, id)?.is_some();
        if !existed {
            for condition in &request.admission_conditions {
                let revision: Option<i64> = tx
                    .query_row(
                        "SELECT revision FROM config_entry WHERE key = ?",
                        params![condition.key],
                        |row| row.get(0),
                    )
                    .optional()?;
                if condition.expected_revision < 1 || revision != Some(condition.expected_revision)
                {
                    return Err(SystemServiceError::Conflict(
                        "team source configuration changed".into(),
                    ));
                }
            }
        } else {
            for participant in &request.participants {
                if get_participant_tx(&tx, participant.id.as_deref().expect("validated identity"))?
                    .is_none()
                {
                    return Err(SystemServiceError::Conflict(
                        "initial team membership changed".into(),
                    ));
                }
            }
        }
        let conversation =
            super::conversation::put_team_conversation_tx(&tx, &request.conversation)?;
        for participant in &request.participants {
            super::participant::put_team_participant_tx(
                &tx,
                participant,
                participant.kind == "agent",
            )?;
        }
        if !existed {
            if let Some(lead) = &request.lead_participant_id {
                tx.execute(
                    "UPDATE team_conversation SET lead_participant_id = ? WHERE id = ?",
                    params![lead, id],
                )?;
                append_team_event_tx(
                    &tx,
                    "team.conversation.lead_changed",
                    &serde_json::json!({"conversationId": id, "leadParticipantId": lead}),
                    crate::util::now_ms(),
                )?;
            }
        }
        let record = get_conversation_tx(&tx, &conversation.id)?.ok_or_else(|| {
            SystemServiceError::Invariant("provisioned conversation is missing".into())
        })?;
        tx.commit()?;
        Ok(record)
    }
}
