use super::json::json_from_column;
use crate::{
    TeamConversationRecord, TeamDelegationOperationRecord, TeamDelegationTaskRecord,
    TeamDeliveryRecord, TeamDiscussionRoundRecord, TeamMessageRecord, TeamParticipantRecord,
    TeamRoutingDecisionRecord,
};

pub(crate) fn row_to_team_conversation(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<TeamConversationRecord> {
    let metadata_json: Option<String> = row.get(6)?;
    let metadata = metadata_json
        .map(|raw| json_from_column(&raw, 6))
        .transpose()?;
    Ok(TeamConversationRecord {
        id: row.get(0)?,
        principal_id: row.get(1)?,
        title: row.get(2)?,
        mode: row.get(3)?,
        state: row.get(4)?,
        lead_participant_id: row.get(5)?,
        metadata,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
        closed_at: row.get(9)?,
    })
}

pub(crate) fn row_to_team_participant(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<TeamParticipantRecord> {
    let metadata_json: Option<String> = row.get(8)?;
    let metadata = metadata_json
        .map(|raw| json_from_column(&raw, 8))
        .transpose()?;
    Ok(TeamParticipantRecord {
        id: row.get(0)?,
        conversation_id: row.get(1)?,
        principal_id: row.get(2)?,
        kind: row.get(3)?,
        display_name: row.get(4)?,
        role: row.get(5)?,
        agent_session_id: row.get(6)?,
        state: row.get(7)?,
        metadata,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
    })
}

pub(crate) fn row_to_team_message(row: &rusqlite::Row<'_>) -> rusqlite::Result<TeamMessageRecord> {
    let targets_json: String = row.get(7)?;
    let content_json: String = row.get(8)?;
    let metadata_json: Option<String> = row.get(9)?;
    let targets = json_from_column(&targets_json, 7)?;
    let content = json_from_column(&content_json, 8)?;
    let metadata = metadata_json
        .map(|raw| json_from_column(&raw, 9))
        .transpose()?;
    Ok(TeamMessageRecord {
        id: row.get(0)?,
        conversation_id: row.get(1)?,
        author_participant_id: row.get(2)?,
        parent_message_id: row.get(3)?,
        discussion_round_id: row.get(4)?,
        kind: row.get(5)?,
        state: row.get(6)?,
        targets,
        content,
        metadata,
        idempotency_key: row.get(10)?,
        revision: row.get(11)?,
        created_at: row.get(12)?,
        updated_at: row.get(13)?,
        visible_at: row.get(14)?,
    })
}

pub(crate) fn row_to_team_routing_decision(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<TeamRoutingDecisionRecord> {
    let metadata_json: Option<String> = row.get(8)?;
    let metadata = metadata_json
        .map(|raw| json_from_column(&raw, 8))
        .transpose()?;
    Ok(TeamRoutingDecisionRecord {
        id: row.get(0)?,
        conversation_id: row.get(1)?,
        message_id: row.get(2)?,
        mode: row.get(3)?,
        outcome: row.get(4)?,
        lead_participant_id: row.get(5)?,
        actor_principal_id: row.get(6)?,
        reason: row.get(7)?,
        metadata,
        idempotency_key: row.get(9)?,
        created_at: row.get(10)?,
    })
}

pub(crate) fn row_to_team_discussion_round(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<TeamDiscussionRoundRecord> {
    let result_json: Option<String> = row.get(8)?;
    let result = result_json
        .map(|raw| json_from_column(&raw, 8))
        .transpose()?;
    Ok(TeamDiscussionRoundRecord {
        id: row.get(0)?,
        conversation_id: row.get(1)?,
        source_message_id: row.get(2)?,
        routing_decision_id: row.get(3)?,
        mode: row.get(4)?,
        state: row.get(5)?,
        expected_delivery_count: row.get(6)?,
        outcome: row.get(7)?,
        result,
        idempotency_key: row.get(9)?,
        created_at: row.get(10)?,
        updated_at: row.get(11)?,
        closed_at: row.get(12)?,
    })
}

pub(crate) fn row_to_team_delivery(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<TeamDeliveryRecord> {
    let last_error_json: Option<String> = row.get(18)?;
    let last_error = last_error_json
        .map(|raw| json_from_column(&raw, 18))
        .transpose()?;
    Ok(TeamDeliveryRecord {
        id: row.get(0)?,
        conversation_id: row.get(1)?,
        message_id: row.get(2)?,
        routing_decision_id: row.get(3)?,
        discussion_round_id: row.get(4)?,
        target_participant_id: row.get(5)?,
        role: row.get(6)?,
        trigger: row.get(7)?,
        state: row.get(8)?,
        target_session_id: row.get(9)?,
        dispatch_job_id: row.get(10)?,
        child_input_id: row.get(11)?,
        child_turn_id: row.get(12)?,
        child_turn_job_id: row.get(13)?,
        outcome_job_id: row.get(14)?,
        reply_message_id: row.get(15)?,
        participation_tool_execution_id: row.get(16)?,
        budget_grant_id: row.get(17)?,
        last_error,
        idempotency_key: row.get(19)?,
        created_at: row.get(20)?,
        updated_at: row.get(21)?,
        materialized_at: row.get(22)?,
        finished_at: row.get(23)?,
    })
}

pub(crate) fn row_to_team_delegation_operation(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<TeamDelegationOperationRecord> {
    Ok(TeamDelegationOperationRecord {
        id: row.get(0)?,
        conversation_id: row.get(1)?,
        source_delivery_id: row.get(2)?,
        source_routing_decision_id: row.get(3)?,
        source_discussion_round_id: row.get(4)?,
        lead_participant_id: row.get(5)?,
        parent_session_id: row.get(6)?,
        parent_input_id: row.get(7)?,
        parent_turn_id: row.get(8)?,
        parent_session_attempt_id: row.get(9)?,
        parent_session_job_id: row.get(10)?,
        parent_tool_execution_id: row.get(11)?,
        parent_tool_invocation_attempt_id: row.get(12)?,
        parent_tool_call_id: row.get(13)?,
        delegation_graph_id: row.get(14)?,
        state: row.get(15)?,
        idempotency_key: row.get(16)?,
        created_at: row.get(17)?,
        updated_at: row.get(18)?,
        finished_at: row.get(19)?,
    })
}

pub(crate) fn row_to_team_delegation_task(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<TeamDelegationTaskRecord> {
    let execution_binding_json: String = row.get(11)?;
    Ok(TeamDelegationTaskRecord {
        id: row.get(0)?,
        operation_id: row.get(1)?,
        graph_node_id: row.get(2)?,
        target_participant_id: row.get(3)?,
        target_session_id: row.get(4)?,
        prompt: row.get(5)?,
        child_input_id: row.get(6)?,
        child_turn_id: row.get(7)?,
        child_job_id: row.get(8)?,
        input_idempotency_key: row.get(9)?,
        job_idempotency_key: row.get(10)?,
        execution_binding: json_from_column(&execution_binding_json, 11)?,
        execution_binding_digest: row.get(12)?,
        max_steps: row.get(13)?,
        priority: row.get(14)?,
        materialized_at: row.get(15)?,
        created_at: row.get(16)?,
        updated_at: row.get(17)?,
    })
}
