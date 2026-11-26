DELETE FROM objective_verification WHERE review_id IN (
  SELECT review.id FROM objective_attempt_review review
  JOIN objective_attempt attempt ON attempt.id = review.attempt_id
  JOIN objective ON objective.id = attempt.objective_id
  WHERE objective.session_id IN deleting_sessions);
DELETE FROM objective_attempt_review WHERE attempt_id IN (
  SELECT attempt.id FROM objective_attempt attempt JOIN objective ON objective.id = attempt.objective_id
  WHERE objective.session_id IN deleting_sessions);
DELETE FROM objective_attempt WHERE objective_id IN (SELECT id FROM objective WHERE session_id IN deleting_sessions);
DELETE FROM objective_state_command WHERE objective_id IN (SELECT id FROM objective WHERE session_id IN deleting_sessions);
DELETE FROM objective WHERE session_id IN deleting_sessions;

DELETE FROM plan_proposal_operation WHERE proposal_id IN (
  SELECT id FROM plan_proposal WHERE source_session_id IN deleting_sessions);
DELETE FROM plan_proposal WHERE source_session_id IN deleting_sessions;

DELETE FROM delegation_graph_dependency WHERE graph_id IN deleting_graphs;
DELETE FROM delegation_graph_node WHERE graph_id IN deleting_graphs;
DELETE FROM delegation_graph WHERE id IN deleting_graphs;

DELETE FROM context_epoch WHERE session_id IN deleting_sessions;
DELETE FROM media_generation_operation WHERE session_id IN deleting_sessions;
DELETE FROM provider_invocation WHERE session_id IN deleting_sessions;

DELETE FROM tool_execution_attempt WHERE execution_id IN (
  SELECT id FROM tool_execution WHERE session_id IN deleting_sessions);
DELETE FROM tool_execution_approval_decision WHERE execution_id IN (
  SELECT id FROM tool_execution WHERE session_id IN deleting_sessions);
DELETE FROM tool_execution_recovery_decision WHERE execution_id IN (
  SELECT id FROM tool_execution WHERE session_id IN deleting_sessions);
DELETE FROM tool_execution WHERE session_id IN deleting_sessions;

DELETE FROM session_turn_control WHERE session_id IN deleting_sessions;
DELETE FROM session_message WHERE session_id IN deleting_sessions;
DELETE FROM session_attempt WHERE session_id IN deleting_sessions;
DELETE FROM session_turn WHERE session_id IN deleting_sessions;
DELETE FROM session_input WHERE session_id IN deleting_sessions;
DELETE FROM scheduler_job WHERE id IN deleting_jobs;
DELETE FROM session_accounting_change WHERE session_id IN deleting_sessions;
DELETE FROM session_accounting_checkpoint WHERE session_id IN deleting_sessions;
DELETE FROM budget_scope WHERE kind = 'session' AND owner_id IN deleting_sessions
  AND NOT EXISTS(SELECT 1 FROM budget_grant WHERE scope_id = budget_scope.id);
DELETE FROM config_entry WHERE key IN (SELECT 'session.title.' || id FROM deleting_sessions);
DELETE FROM session_fork WHERE session_id IN deleting_sessions;
DELETE FROM session WHERE id IN deleting_sessions;
