//! Team owns admission provenance for a member's private temporary children.
use super::*;
use serde_json::json;

pub(crate) fn validate_private_child_parent_tx(
    tx: &rusqlite::Transaction<'_>,
    owner: &crate::tools::DeferredToolOwner,
) -> Result<()> {
    let fail =
        || SystemServiceError::Invariant("private child parent is not active Team work".into());
    let input = crate::sessions::get_input_tx(tx, &owner.turn.primary_input_id)?;
    let scope: Option<String> = tx
        .query_row(
            "SELECT scope_id FROM session WHERE id=? AND scope_kind='team' AND status='active'",
            params![owner.turn.session_id],
            |r| r.get(0),
        )
        .optional()?
        .flatten();
    let conversation_id = scope.ok_or_else(fail)?;
    let (delivery, member_id, expected_origin) = if let Some(delivery) =
        get_delivery_by_child_turn_job_tx(tx, &owner.session_job.id)?
    {
        let participant =
            get_participant_tx(tx, &delivery.target_participant_id)?.ok_or_else(fail)?;
        let message = get_message_tx(tx, &delivery.message_id)?.ok_or_else(fail)?;
        if delivery.child_turn_id.as_deref() != Some(owner.turn.id.as_str())
            || delivery.child_input_id.as_deref() != Some(input.id.as_str())
            || delivery.target_session_id != owner.turn.session_id
        {
            return Err(fail());
        }
        let origin = materialization::build_child_plan(&participant, &message, &delivery).origin;
        (delivery, participant.id, origin)
    } else {
        let task = tx
            .query_row(
                &format!(
                    "{} WHERE child_job_id=? AND materialized_at IS NOT NULL",
                    delegation::TASK_SELECT
                ),
                params![owner.session_job.id],
                crate::rows::row_to_team_delegation_task,
            )
            .optional()?
            .ok_or_else(fail)?;
        let operation = delegation::get_operation_tx(tx, &task.operation_id)?.ok_or_else(fail)?;
        let delivery = get_delivery_tx(tx, &operation.source_delivery_id)?.ok_or_else(fail)?;
        let node = crate::delegation::get_node_tx(tx, &task.graph_node_id)?.ok_or_else(fail)?;
        if operation.state != "running"
            || operation.conversation_id != conversation_id
            || task.target_session_id != owner.turn.session_id
            || task.child_input_id != input.id
            || task.child_turn_id != owner.turn.id
            || task.execution_binding_digest != owner.turn.execution_binding_digest
            || node.graph_id != operation.delegation_graph_id
            || node.state != "running"
            || node.scheduler_job_id.as_deref() != Some(owner.session_job.id.as_str())
            || operation.source_routing_decision_id != delivery.routing_decision_id
            || operation.source_discussion_round_id != delivery.discussion_round_id
            || operation.lead_participant_id != delivery.target_participant_id
        {
            return Err(fail());
        }
        let conversation = get_conversation_tx(tx, &conversation_id)?.ok_or_else(fail)?;
        let lead = get_participant_tx(tx, &operation.lead_participant_id)?.ok_or_else(fail)?;
        if lead.kind != "agent"
            || lead.state != "active"
            || lead.conversation_id != conversation_id
            || lead.agent_session_id.as_deref() != Some(operation.parent_session_id.as_str())
            || delivery.child_input_id.as_deref() != Some(operation.parent_input_id.as_str())
            || delivery.child_turn_id.as_deref() != Some(operation.parent_turn_id.as_str())
            || delivery.child_turn_job_id.as_deref()
                != Some(operation.parent_session_job_id.as_str())
            || conversation.mode != "orchestrated"
            || conversation.lead_participant_id.as_deref()
                != Some(operation.lead_participant_id.as_str())
        {
            return Err(fail());
        }
        let origin = json!({"kind":"agent","sourceRef":operation.source_delivery_id,"parentRef":operation.id,"metadata":{
            "teamConversationId":operation.conversation_id,"teamDelegationOperationId":operation.id,"teamDelegationTaskId":task.id,
            "sourceTeamDeliveryId":operation.source_delivery_id,"targetParticipantId":task.target_participant_id,"leadParticipantId":operation.lead_participant_id
        }});
        (delivery, task.target_participant_id, origin)
    };
    let conversation = get_conversation_tx(tx, &conversation_id)?.ok_or_else(fail)?;
    let member = get_participant_tx(tx, &member_id)?.ok_or_else(fail)?;
    let round = get_discussion_round_tx(tx, &delivery.discussion_round_id)?.ok_or_else(fail)?;
    let routing = get_routing_decision_tx(tx, &delivery.routing_decision_id)?.ok_or_else(fail)?;
    if conversation.state != "open"
        || delivery.conversation_id != conversation_id
        || delivery.state != "dispatched"
        || member.conversation_id != conversation_id
        || member.state != "active"
        || member.kind != "agent"
        || member.agent_session_id.as_deref() != Some(owner.turn.session_id.as_str())
        || member.principal_id != owner.session_job.principal_id
        || input.principal_id != member.principal_id
        || input.session_id != owner.turn.session_id
        || input.origin.as_ref() != Some(&expected_origin)
        || round.conversation_id != conversation_id
        || round.state != "open"
        || round.routing_decision_id != routing.id
        || routing.conversation_id != conversation_id
        || routing.message_id != delivery.message_id
        || routing.outcome != "deliver"
    {
        return Err(fail());
    }
    Ok(())
}
