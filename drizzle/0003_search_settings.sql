CREATE TABLE search_settings (
  id INTEGER PRIMARY KEY,
  provider TEXT NOT NULL DEFAULT 'keenable',
  keenable_key TEXT,
  exa_key TEXT,
  updated_at INTEGER NOT NULL
);
