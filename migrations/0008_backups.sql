-- One line for every backup made. The copies themselves are in KV and Google Drive.
CREATE TABLE backups (
  id TEXT PRIMARY KEY, started_at TEXT NOT NULL, finished_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('running','ok','partial','failed')),
  made_by TEXT NOT NULL DEFAULT '', rows INTEGER NOT NULL DEFAULT 0,
  parts TEXT NOT NULL DEFAULT '[]', drive TEXT NOT NULL DEFAULT '[]', error TEXT NOT NULL DEFAULT ''
);
CREATE INDEX backups_started ON backups(started_at);
