CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL, name_ar TEXT NOT NULL, name_en TEXT NOT NULL,
  client_ar TEXT NOT NULL, client_en TEXT NOT NULL,
  start_date TEXT NOT NULL, end_date TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  name_ar TEXT NOT NULL, name_en TEXT NOT NULL,
  role_ar TEXT NOT NULL, role_en TEXT NOT NULL,
  scope_ar TEXT NOT NULL, scope_en TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  lang TEXT NOT NULL DEFAULT 'ar' CHECK (lang IN ('ar','en')),
  is_coordinator INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS workstreams (
  id INTEGER PRIMARY KEY, name_ar TEXT NOT NULL, name_en TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  title_ar TEXT NOT NULL, title_en TEXT NOT NULL,
  done_ar TEXT NOT NULL DEFAULT '', done_en TEXT NOT NULL DEFAULT '',
  workstream_id INTEGER NOT NULL REFERENCES workstreams(id),
  assignee_id INTEGER NOT NULL REFERENCES members(id),
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('critical','high','medium','low')),
  status TEXT NOT NULL CHECK (status IN ('todo','in_progress','blocked','done')),
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  start_date TEXT NOT NULL, due_date TEXT NOT NULL,
  effort_days INTEGER NOT NULL DEFAULT 3,
  depends_on INTEGER REFERENCES tasks(id),
  blocker_ar TEXT, blocker_en TEXT, blocked_at TEXT, completed_at TEXT
);
-- one row per task per day something changed; gaps are forward-filled when charting
CREATE TABLE IF NOT EXISTS task_history (
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  day TEXT NOT NULL, status TEXT NOT NULL, progress INTEGER NOT NULL,
  PRIMARY KEY (task_id, day)
);
CREATE TABLE IF NOT EXISTS blockers (
  id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  opened_at TEXT NOT NULL, resolved_at TEXT
);
CREATE TABLE IF NOT EXISTS emails (
  id INTEGER PRIMARY KEY,
  direction TEXT NOT NULL DEFAULT 'out' CHECK (direction IN ('out','in')),
  member_id INTEGER NOT NULL REFERENCES members(id),
  kind TEXT NOT NULL,
  subject_ar TEXT NOT NULL, subject_en TEXT NOT NULL,
  body TEXT NOT NULL,
  delivery TEXT NOT NULL DEFAULT 'simulated',
  task_id INTEGER REFERENCES tasks(id),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS magic_links (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  member_id INTEGER NOT NULL REFERENCES members(id),
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  email_id INTEGER REFERENCES emails(id),
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
  opened_at TEXT, used_at TEXT, revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS meetings (
  id INTEGER PRIMARY KEY,
  title_ar TEXT NOT NULL, title_en TEXT NOT NULL,
  source TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL, processed_at TEXT
);
CREATE TABLE IF NOT EXISTS meeting_lines (
  id INTEGER PRIMARY KEY,
  meeting_id INTEGER NOT NULL REFERENCES meetings(id),
  member_id INTEGER REFERENCES members(id),
  speaker TEXT NOT NULL,
  text_ar TEXT NOT NULL, text_en TEXT NOT NULL,
  quarantined INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS meeting_items (
  id INTEGER PRIMARY KEY,
  meeting_id INTEGER NOT NULL REFERENCES meetings(id),
  kind TEXT NOT NULL CHECK (kind IN ('decision','action')),
  text_ar TEXT NOT NULL, text_en TEXT NOT NULL,
  owner_id INTEGER REFERENCES members(id),
  due_date TEXT, task_id INTEGER REFERENCES tasks(id)
);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, lang TEXT NOT NULL,
  title_ar TEXT NOT NULL, title_en TEXT NOT NULL,
  payload TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY,
  role TEXT NOT NULL, text_ar TEXT NOT NULL, text_en TEXT NOT NULL,
  trace TEXT NOT NULL DEFAULT '[]', report_id INTEGER, blocked INTEGER NOT NULL DEFAULT 0,
  actor TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, role TEXT NOT NULL, expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS webhook_deliveries (
  delivery_id TEXT PRIMARY KEY, received_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  seq INTEGER PRIMARY KEY,
  ts TEXT NOT NULL,
  actor TEXT NOT NULL, actor_type TEXT NOT NULL,
  event TEXT NOT NULL, severity TEXT NOT NULL,
  target TEXT NOT NULL, detail TEXT NOT NULL,
  prev_hash TEXT NOT NULL, hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_head (
  id INTEGER PRIMARY KEY CHECK (id = 1), seq INTEGER NOT NULL, mac TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE INDEX IF NOT EXISTS idx_links_task ON magic_links(task_id);
CREATE INDEX IF NOT EXISTS idx_emails_member ON emails(member_id, created_at);
