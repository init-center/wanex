-- Disposable derived data. Source records and their transactions remain authoritative.
CREATE TABLE IF NOT EXISTS session_accounting_format (version INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS session_accounting_change (
 revision INTEGER PRIMARY KEY AUTOINCREMENT,
 session_id TEXT NOT NULL,
 kind TEXT NOT NULL,
 source_id TEXT NOT NULL,
 UNIQUE(session_id,kind,source_id)
);
CREATE INDEX IF NOT EXISTS idx_session_accounting_change_session
 ON session_accounting_change(session_id,revision);
CREATE TABLE IF NOT EXISTS session_accounting_checkpoint (
 session_id TEXT PRIMARY KEY,
 version INTEGER NOT NULL,
 revision INTEGER NOT NULL,
 context_revision INTEGER NOT NULL,
 summary_json TEXT NOT NULL,
 state_json TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS accounting_session_turn_insert AFTER INSERT ON session_turn BEGIN
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (NEW.session_id,'turn',NEW.id);
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (NEW.session_id,'context','_');
END;
CREATE TRIGGER IF NOT EXISTS accounting_session_turn_update AFTER UPDATE OF execution_binding_json,execution_binding_digest ON session_turn BEGIN
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (NEW.session_id,'turn',NEW.id);
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (NEW.session_id,'context','_');
END;
CREATE TRIGGER IF NOT EXISTS accounting_session_turn_delete AFTER DELETE ON session_turn BEGIN
DELETE FROM session_accounting_change WHERE session_id=OLD.session_id AND kind='turn' AND source_id=OLD.id;
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (OLD.session_id,'reset','_');
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (OLD.session_id,'context','_');
END;
CREATE TRIGGER IF NOT EXISTS accounting_provider_invocation_insert AFTER INSERT ON provider_invocation BEGIN
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (NEW.session_id,'invocation',NEW.id);
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (NEW.session_id,'context','_');
END;
CREATE TRIGGER IF NOT EXISTS accounting_provider_invocation_update AFTER UPDATE OF response_checkpoint_json,state,started_at,finished_at,execution_binding_digest,assistant_message_id ON provider_invocation BEGIN
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (NEW.session_id,'invocation',NEW.id);
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (NEW.session_id,'context','_');
END;
CREATE TRIGGER IF NOT EXISTS accounting_provider_invocation_delete AFTER DELETE ON provider_invocation BEGIN
DELETE FROM session_accounting_change WHERE session_id=OLD.session_id AND kind='invocation' AND source_id=OLD.id;
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (OLD.session_id,'reset','_');
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (OLD.session_id,'context','_');
END;
CREATE TRIGGER IF NOT EXISTS accounting_tool_execution_insert AFTER INSERT ON tool_execution BEGIN
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (NEW.session_id,'tool',NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS accounting_tool_execution_update AFTER UPDATE OF created_at,finished_at ON tool_execution BEGIN
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (NEW.session_id,'tool',NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS accounting_tool_execution_delete AFTER DELETE ON tool_execution BEGIN
DELETE FROM session_accounting_change WHERE session_id=OLD.session_id AND kind='tool' AND source_id=OLD.id;
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (OLD.session_id,'reset','_');
END;
CREATE TRIGGER IF NOT EXISTS accounting_session_message_insert AFTER INSERT ON session_message BEGIN
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (NEW.session_id,'context','_');
END;
CREATE TRIGGER IF NOT EXISTS accounting_session_message_update AFTER UPDATE OF sequence,content_json,role,execution_binding_digest,turn_id,created_at,status ON session_message BEGIN
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (NEW.session_id,'context','_');
END;
CREATE TRIGGER IF NOT EXISTS accounting_session_message_delete AFTER DELETE ON session_message BEGIN
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (OLD.session_id,'context','_');
END;
CREATE TRIGGER IF NOT EXISTS accounting_context_epoch_insert AFTER INSERT ON context_epoch BEGIN
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (NEW.session_id,'context','_');
END;
CREATE TRIGGER IF NOT EXISTS accounting_context_epoch_update AFTER UPDATE OF state,summary,summary_digest,activated_at ON context_epoch BEGIN
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (NEW.session_id,'context','_');
END;
CREATE TRIGGER IF NOT EXISTS accounting_context_epoch_delete AFTER DELETE ON context_epoch BEGIN
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) VALUES (OLD.session_id,'context','_');
END;
CREATE TRIGGER IF NOT EXISTS accounting_event_insert AFTER INSERT ON event_log WHEN NEW.scope_session_id IS NOT NULL AND NEW.event_type IN ('provider.call.accounted','session.history.revised') BEGIN
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) SELECT NEW.scope_session_id,'call',NEW.id WHERE NEW.event_type='provider.call.accounted' AND NEW.scope_session_id IS NOT NULL;
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) SELECT NEW.scope_session_id,'context','_' WHERE NEW.event_type='session.history.revised' AND NEW.scope_session_id IS NOT NULL;

END;
CREATE TRIGGER IF NOT EXISTS accounting_event_update AFTER UPDATE ON event_log WHEN (NEW.scope_session_id IS NOT NULL AND NEW.event_type IN ('provider.call.accounted','session.history.revised')) OR (OLD.scope_session_id IS NOT NULL AND OLD.event_type IN ('provider.call.accounted','session.history.revised')) BEGIN
DELETE FROM session_accounting_change WHERE session_id=OLD.scope_session_id AND kind='call' AND source_id=OLD.id;
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) SELECT OLD.scope_session_id,'reset','_' WHERE OLD.scope_session_id IS NOT NULL;
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) SELECT OLD.scope_session_id,'context','_' WHERE OLD.scope_session_id IS NOT NULL;
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) SELECT NEW.scope_session_id,'call',NEW.id WHERE NEW.event_type='provider.call.accounted' AND NEW.scope_session_id IS NOT NULL;
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) SELECT NEW.scope_session_id,'context','_' WHERE NEW.event_type='session.history.revised' AND NEW.scope_session_id IS NOT NULL;

END;
CREATE TRIGGER IF NOT EXISTS accounting_event_delete AFTER DELETE ON event_log WHEN OLD.scope_session_id IS NOT NULL AND OLD.event_type IN ('provider.call.accounted','session.history.revised') BEGIN
DELETE FROM session_accounting_change WHERE session_id=OLD.scope_session_id AND kind='call' AND source_id=OLD.id;
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) SELECT OLD.scope_session_id,'reset','_' WHERE OLD.scope_session_id IS NOT NULL;
INSERT OR REPLACE INTO session_accounting_change(session_id,kind,source_id) SELECT OLD.scope_session_id,'context','_' WHERE OLD.scope_session_id IS NOT NULL;

END;
INSERT OR IGNORE INTO session_accounting_change(session_id,kind,source_id) SELECT session_id,'turn',id FROM session_turn;
INSERT OR IGNORE INTO session_accounting_change(session_id,kind,source_id) SELECT session_id,'invocation',id FROM provider_invocation;
INSERT OR IGNORE INTO session_accounting_change(session_id,kind,source_id) SELECT session_id,'tool',id FROM tool_execution;
INSERT OR IGNORE INTO session_accounting_change(session_id,kind,source_id) SELECT scope_session_id,'call',id FROM event_log WHERE event_type='provider.call.accounted' AND scope_session_id IS NOT NULL;
INSERT OR IGNORE INTO session_accounting_change(session_id,kind,source_id) SELECT id,'context','_' FROM session;
INSERT INTO session_accounting_format(version) VALUES(1);
