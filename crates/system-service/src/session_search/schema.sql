-- Disposable derived full-text search index (format v2). Authoritative sessions and messages remain untouched.
CREATE TABLE IF NOT EXISTS session_search_format (version INTEGER PRIMARY KEY);

CREATE TABLE IF NOT EXISTS session_search_meta (
  session_id TEXT PRIMARY KEY,
  assistant_id TEXT,
  source_kind TEXT NOT NULL DEFAULT 'desktop',
  channel_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_session_search_meta_filters
  ON session_search_meta(source_kind, channel_id, assistant_id);

CREATE TABLE IF NOT EXISTS session_search_doc (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id TEXT NOT NULL UNIQUE,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  plain_text TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_session_search_doc_session
  ON session_search_doc(session_id, sequence);

CREATE INDEX IF NOT EXISTS idx_session_search_doc_created
  ON session_search_doc(created_at DESC, session_id);

CREATE VIRTUAL TABLE IF NOT EXISTS session_search_fts USING fts5(
  plain_text,
  content='session_search_doc',
  content_rowid='id',
  tokenize='trigram'
);

CREATE TRIGGER IF NOT EXISTS session_search_doc_ai AFTER INSERT ON session_search_doc BEGIN
  INSERT INTO session_search_fts(rowid, plain_text) VALUES (NEW.id, NEW.plain_text);
END;

CREATE TRIGGER IF NOT EXISTS session_search_doc_ad AFTER DELETE ON session_search_doc BEGIN
  INSERT INTO session_search_fts(session_search_fts, rowid, plain_text)
  VALUES ('delete', OLD.id, OLD.plain_text);
END;

CREATE TRIGGER IF NOT EXISTS session_search_doc_au AFTER UPDATE ON session_search_doc BEGIN
  INSERT INTO session_search_fts(session_search_fts, rowid, plain_text)
  VALUES ('delete', OLD.id, OLD.plain_text);
  INSERT INTO session_search_fts(rowid, plain_text) VALUES (NEW.id, NEW.plain_text);
END;

CREATE TABLE IF NOT EXISTS session_search_dirty (
  session_id TEXT PRIMARY KEY
);

CREATE TRIGGER IF NOT EXISTS session_search_session_insert AFTER INSERT ON session
WHEN NEW.kind = 'agent' AND NEW.scope_kind IS NULL BEGIN
  INSERT OR IGNORE INTO session_search_dirty(session_id) VALUES (NEW.id);
END;

CREATE TRIGGER IF NOT EXISTS session_search_input_insert AFTER INSERT ON session_input BEGIN
  INSERT OR IGNORE INTO session_search_dirty(session_id) VALUES (NEW.session_id);
END;

CREATE TRIGGER IF NOT EXISTS session_search_message_insert AFTER INSERT ON session_message BEGIN
  INSERT OR IGNORE INTO session_search_dirty(session_id) VALUES (NEW.session_id);
END;

CREATE TRIGGER IF NOT EXISTS session_search_message_update
AFTER UPDATE OF content_json, role, sequence, status ON session_message BEGIN
  INSERT OR IGNORE INTO session_search_dirty(session_id) VALUES (NEW.session_id);
END;

CREATE TRIGGER IF NOT EXISTS session_search_message_delete AFTER DELETE ON session_message BEGIN
  DELETE FROM session_search_doc WHERE message_id = OLD.id;
END;

DROP TRIGGER IF EXISTS session_search_session_delete;
CREATE TRIGGER session_search_session_delete AFTER DELETE ON session BEGIN
  DELETE FROM session_search_doc WHERE session_id = OLD.id;
  DELETE FROM session_search_meta WHERE session_id = OLD.id;
  DELETE FROM session_search_dirty WHERE session_id = OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS session_search_event_insert AFTER INSERT ON event_log
WHEN NEW.scope_session_id IS NOT NULL AND NEW.event_type = 'session.history.revised' BEGIN
  INSERT OR IGNORE INTO session_search_dirty(session_id) VALUES (NEW.scope_session_id);
END;

INSERT OR IGNORE INTO session_search_dirty(session_id)
  SELECT id FROM session WHERE kind = 'agent' AND scope_kind IS NULL;

DELETE FROM session_search_format;
INSERT INTO session_search_format(version) VALUES (2);
