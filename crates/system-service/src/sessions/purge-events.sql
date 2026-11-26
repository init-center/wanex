DELETE FROM event_log
WHERE scope_session_id IN deleting_sessions
   OR scope_turn_id IN (SELECT id FROM session_turn WHERE session_id IN deleting_sessions)
   OR scope_attempt_id IN (SELECT id FROM session_attempt WHERE session_id IN deleting_sessions)
   OR scope_input_id IN (SELECT id FROM session_input WHERE session_id IN deleting_sessions)
   OR scope_message_id IN (SELECT id FROM session_message WHERE session_id IN deleting_sessions)
   OR scope_objective_id IN (SELECT id FROM objective WHERE session_id IN deleting_sessions)
   OR scope_plan_proposal_id IN (SELECT id FROM plan_proposal WHERE source_session_id IN deleting_sessions)
   OR (event_type GLOB 'scheduler.*' AND json_extract(payload_json, '$.jobId') IN deleting_jobs)
   OR (event_type GLOB 'delegation.*' AND json_extract(payload_json, '$.graphId') IN deleting_graphs);
