-- Project evidence fields only. Provider-specific normalization remains in Runtime.
SELECT json_object(
  'id', id, 'sessionId', session_id, 'turnId', turn_id, 'step', step,
  'invocationNumber', invocation_number, 'assistantMessageId', assistant_message_id,
  'executionBindingDigest', execution_binding_digest, 'state', state,
  'startedAt', started_at, 'updatedAt', updated_at, 'finishedAt', finished_at,
  'responseCheckpoint', json_object(
    'usage', json(json_extract(response_checkpoint_json, '$.usage')),
    'metrics', json(json_extract(response_checkpoint_json, '$.metrics')),
    'contextUsage', json(json_extract(response_checkpoint_json, '$.contextUsage'))
  )
)
FROM provider_invocation WHERE session_id = ? AND id = ?
