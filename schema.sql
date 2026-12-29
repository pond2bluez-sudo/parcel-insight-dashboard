-- Legacy hourly snapshots (kept as-is, read-only history; never dropped)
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

-- One row per uploaded data set, timed to the minute (Asia/Bangkok wall clock).
-- The Worker also creates this table on first API request, so a deploy without migrations still works.
CREATE TABLE IF NOT EXISTS report_uploads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL CHECK(category IN ('cod','return','movement')),
  aging_group TEXT NOT NULL DEFAULT '',          -- cod: 1 | 2-4 | 5 ; return: 1-4 | 5 | 6-7 | 8-14 | 15 ; movement (Shopee / TikTok): customer code 89759 | 191226 | 191227, 'R' + code = to send back ('' = old sets)
  report_date TEXT NOT NULL,                     -- YYYY-MM-DD report day
  data_at TEXT NOT NULL,                         -- YYYY-MM-DDTHH:MM data time (may be after midnight of the next day)
  uploaded_at TEXT NOT NULL,                     -- server time the set was saved (UTC ISO-8601)
  file_name TEXT NOT NULL DEFAULT '',
  count_mode TEXT NOT NULL DEFAULT 'quantity',   -- quantity = sum of จำนวน(ชิ้น); rowcount = old Movement sets without a quantity column
  total_qty INTEGER,
  total_amount REAL,                             -- COD money, stored separately from item counts
  row_count INTEGER NOT NULL DEFAULT 0,
  office_count INTEGER NOT NULL DEFAULT 0,
  warnings_json TEXT NOT NULL DEFAULT '[]',
  offices_json TEXT NOT NULL DEFAULT '[]',       -- [{code,name,qty,amount,lines}] aggregated per office code
  updated_by TEXT NOT NULL DEFAULT '',
  UNIQUE(category, aging_group, report_date, data_at)
);
CREATE INDEX IF NOT EXISTS idx_report_uploads_date ON report_uploads(report_date, data_at);

-- How the rounds of the Chrome extension went, one row per computer and round (words only, no report data). Kept for 31 days.
CREATE TABLE IF NOT EXISTS auto_rounds (
  machine_id TEXT NOT NULL,                      -- random id made by the extension
  round_at TEXT NOT NULL,                        -- YYYY-MM-DDTHH:MM (Asia/Bangkok)
  started_by TEXT NOT NULL,                      -- timer | user
  machine TEXT NOT NULL DEFAULT '',              -- the name given to the computer in the extension
  version TEXT NOT NULL DEFAULT '',
  site TEXT NOT NULL DEFAULT '',
  level TEXT NOT NULL,                           -- good | part | bad | idle (stood by for the main computer)
  summary TEXT NOT NULL DEFAULT '',
  ended TEXT NOT NULL DEFAULT '',
  next_at TEXT,                                  -- when this computer reads next; NULL = its timer or its sending is off
  items_json TEXT NOT NULL DEFAULT '[]',         -- [{name,state,qty,why}]
  reported_at TEXT NOT NULL,                     -- server time (UTC ISO-8601)
  PRIMARY KEY(machine_id, round_at, started_by)
);

-- Offices an admin added to the menus of one province office, on top of the lists in public/js/offices.mjs.
CREATE TABLE IF NOT EXISTS area_offices (
  area TEXT NOT NULL,                            -- ปจ.เชียงใหม่
  code TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  added_at TEXT NOT NULL,                        -- UTC ISO-8601
  PRIMARY KEY(area, code)
);

-- Offices that belong to that province office anyway: another name, or left out of its menus. Report data is not changed.
CREATE TABLE IF NOT EXISTS area_edits (
  area TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',                 -- '' = the name in the lists or in the report data
  hidden INTEGER NOT NULL DEFAULT 0,             -- 1 = deleted from the menus of the area
  updated_at TEXT NOT NULL,
  PRIMARY KEY(area, code)
);

-- Settings made on the website, for example main_machine: the name of the computer that reads QMS at the set times.
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Computers an admin allowed to send their own rounds without a sign-in. The key itself is only on that computer.
CREATE TABLE IF NOT EXISTS upload_keys (
  machine_id TEXT PRIMARY KEY,                   -- random id made by the extension
  machine TEXT NOT NULL DEFAULT '',
  key_hash TEXT NOT NULL UNIQUE,                 -- SHA-256 of the key
  created_at TEXT NOT NULL,                      -- UTC ISO-8601
  used_at TEXT
);

-- ParcelFlow menu: counts per post office for each vendor of a round. Kept 30 days; past days keep their newest complete round.
CREATE TABLE IF NOT EXISTS photo_rounds (
  report_date TEXT NOT NULL,                     -- YYYY-MM-DD, Bangkok
  round_at TEXT NOT NULL,                        -- YYYY-MM-DDTHH:MM, Bangkok
  vendor TEXT NOT NULL,
  rows INTEGER NOT NULL,                         -- parcels counted
  total INTEGER NOT NULL,                        -- total that ePOD gave right after
  unknown INTEGER NOT NULL DEFAULT 0,            -- parcels with a photo state that is not known
  auto INTEGER NOT NULL DEFAULT 0,               -- 1 = timed round
  offices_json TEXT NOT NULL,                    -- [[code, name, parcels, without photo]]
  read_at TEXT NOT NULL,                         -- UTC ISO-8601
  PRIMARY KEY (report_date, round_at, vendor)
);

-- The parcels without a photo of the newest complete round of a day: barcode, officer, phone number. Encrypted. Kept 30 days.
CREATE TABLE IF NOT EXISTS photo_items (
  report_date TEXT NOT NULL,
  round_at TEXT NOT NULL,
  vendor TEXT NOT NULL,
  items TEXT NOT NULL,                           -- AES-GCM of [[code, barcode, officer, phone]]; '' = none
  PRIMARY KEY (report_date, round_at, vendor)
);
