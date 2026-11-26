DELETE FROM deleting_resources WHERE id IN (
  WITH retained(value) AS (
    SELECT content_json FROM session_input
    UNION ALL SELECT execution_binding_json FROM session_turn
    UNION ALL SELECT result_json FROM session_turn
    UNION ALL SELECT content_json FROM session_message
    UNION ALL SELECT content_json FROM session_turn_control
    UNION ALL SELECT input_resources_json FROM provider_invocation
    UNION ALL SELECT response_checkpoint_json FROM provider_invocation
    UNION ALL SELECT input_json FROM tool_execution
    UNION ALL SELECT content_json FROM tool_execution
    UNION ALL SELECT content_json FROM tool_execution_recovery_decision
    UNION ALL SELECT output_resource_ids_json FROM media_generation_operation
    UNION ALL SELECT resource_ids_json FROM workspace_task_run
    UNION ALL SELECT changeset_json FROM workspace_changeset
    UNION ALL SELECT receipt_json FROM workspace_change_operation
    UNION ALL SELECT evidence_json FROM objective_verification
    UNION ALL SELECT planning_request_json FROM plan_proposal
    UNION ALL SELECT generation_output_json FROM plan_proposal
    UNION ALL SELECT content_json FROM plan_proposal_operation
    UNION ALL SELECT content_json FROM team_message
    UNION ALL SELECT payload_json FROM scheduler_job
    UNION ALL SELECT result_json FROM scheduler_job
    UNION ALL SELECT payload_json FROM channel_inbound_event
    UNION ALL SELECT payload_json FROM channel_delivery
    UNION ALL SELECT payload_json FROM event_log
      WHERE scope_resource_id IS NULL OR scope_resource_id NOT IN deleting_resources
    UNION ALL SELECT value_json FROM config_entry
    UNION ALL SELECT metadata_json FROM resource WHERE id NOT IN deleting_resources
  )
  SELECT part.atom FROM retained, json_tree(retained.value) part
  WHERE part.type = 'text' AND part.atom IN deleting_resources
  UNION SELECT reference_id FROM plan_proposal_reference WHERE reference_id IN deleting_resources
);

-- Keep the entire provenance chain of surviving resources, including surviving
-- candidates kept by a reference in the previous statement.
DELETE FROM deleting_resources WHERE id IN (
  WITH RECURSIVE retained(id) AS (
    SELECT id FROM resource WHERE id NOT IN deleting_resources
    UNION
    SELECT part.atom FROM retained
    JOIN resource_provenance p ON p.resource_id = retained.id,
      json_tree(p.input_resources_json) part
    WHERE part.type = 'text' AND part.atom IN deleting_resources
    UNION
    SELECT part.atom FROM retained JOIN resource r ON r.id = retained.id,
      json_tree(r.metadata_json) part
    WHERE part.type = 'text' AND part.atom IN deleting_resources
  )
  SELECT id FROM retained
);
