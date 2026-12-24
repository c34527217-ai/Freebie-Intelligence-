DROP TABLE IF EXISTS entry_details;
--> statement-breakpoint
DROP TABLE IF EXISTS entries;
--> statement-breakpoint
CREATE TABLE deals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dedupe_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  benefit TEXT NOT NULL,
  category TEXT NOT NULL,
  grade TEXT NOT NULL,
  original_price TEXT,
  conditions TEXT,
  deadline_at INTEGER,
  is_permanent INTEGER NOT NULL DEFAULT 0,
  claim_url TEXT,
  source_url TEXT NOT NULL,
  source_name TEXT,
  need_card INTEGER,
  need_realname INTEGER,
  auto_renew INTEGER,
  region_limit TEXT,
  is_claimed INTEGER NOT NULL DEFAULT 0,
  claimed_at INTEGER,
  is_favorite INTEGER NOT NULL DEFAULT 0,
  is_archived INTEGER NOT NULL DEFAULT 0,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  verified_at INTEGER NOT NULL
);
