CREATE TABLE IF NOT EXISTS snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL CHECK(category IN ('return','movement','cod')),
  snapshot_date TEXT NOT NULL,
  hour INTEGER NOT NULL CHECK(hour >= 0 AND hour <= 23),
  headers_json TEXT NOT NULL,
  office_field TEXT NOT NULL DEFAULT '',
  status_field TEXT NOT NULL DEFAULT '',
  date_field TEXT NOT NULL DEFAULT '',
  row_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  UNIQUE(category, snapshot_date, hour)
);
CREATE INDEX IF NOT EXISTS idx_snapshots_date_hour ON snapshots(snapshot_date, hour);
CREATE TABLE IF NOT EXISTS snapshot_chunks (
  snapshot_id INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  rows_json TEXT NOT NULL,
  PRIMARY KEY(snapshot_id, chunk_index)
);
CREATE TABLE IF NOT EXISTS auth_attempts (
  ip_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  failed_count INTEGER NOT NULL DEFAULT 0
);
