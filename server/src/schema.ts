import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const CATEGORIES = [
  "ai_member",
  "api_token",
  "server_cloud",
  "domain_hosting",
  "software_license",
  "platform_member",
  "game",
  "hidden_deal",
  // 游戏版本前瞻直播兑换码（原神/星穹铁道/绝区零/鸣潮/崩坏3 等），
  // 与 hidden_deal 并列的独立类别，不再混在隐藏优惠里。
  "preview_code",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const GRADES = ["S", "A", "B", "C"] as const;
export type Grade = (typeof GRADES)[number];

// Pluggable search providers. "builtin" is the built-in web search (no key
// needed, always available as fallback); "keenable" and "exa" call the
// provider's API with a key the user enters in the space settings. Keys
// live only in this table on the server — never in code, never returned
// to the client (only a masked hint is shown).
export const SEARCH_PROVIDERS = ["builtin", "keenable", "exa"] as const;
export type SearchProvider = (typeof SEARCH_PROVIDERS)[number];

export const searchSettings = sqliteTable("search_settings", {
  id: integer("id").primaryKey(),
  provider: text("provider", { enum: SEARCH_PROVIDERS })
    .notNull()
    .default("keenable"),
  keenableKey: text("keenable_key"),
  exaKey: text("exa_key"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

// Outcome of the most recent search round (singleton row, id = 1). The
// page renders this server-side record — success summary or failure —
// instead of trusting the local mutation result, so a round that wrote
// data server-side (scheduled run, or a manual round whose response was
// lost) clears any earlier failure notice instead of leaving it stale.
export const lastRefresh = sqliteTable("last_refresh", {
  id: integer("id").primaryKey(),
  status: text("status", { enum: ["success", "failed"] }).notNull(),
  finishedAt: integer("finished_at", { mode: "timestamp_ms" }).notNull(),
  added: integer("added").notNull().default(0),
  updated: integer("updated").notNull().default(0),
  archived: integer("archived").notNull().default(0),
  // JSON array of { id, name } for deals first seen this round (capped).
  newDeals: text("new_deals").notNull().default("[]"),
  searchProvider: text("search_provider", { enum: SEARCH_PROVIDERS }),
  providerError: text("provider_error"),
});

export const REFRESH_STAGES = [
  "searching",
  "extracting",
  "writing",
  "verifying",
] as const;
export type RefreshStage = (typeof REFRESH_STAGES)[number];

// Live progress of the round currently running (singleton row, id = 1),
// written by the server as queries/chunks/items complete so an open page
// can show a real progress bar — including for the 08:00 scheduled round
// it did not start. Cleared when the round ends, success or failure.
export const refreshProgress = sqliteTable("refresh_progress", {
  id: integer("id").primaryKey(),
  active: integer("active", { mode: "boolean" }).notNull().default(false),
  stage: text("stage", { enum: REFRESH_STAGES }).notNull().default("searching"),
  done: integer("done").notNull().default(0),
  total: integer("total").notNull().default(0),
  percent: integer("percent").notNull().default(0),
  startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const deals = sqliteTable("deals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  dedupeKey: text("dedupe_key").notNull().unique(),
  name: text("name").notNull(),
  benefit: text("benefit").notNull(),
  category: text("category", { enum: CATEGORIES }).notNull(),
  grade: text("grade", { enum: GRADES }).notNull(),
  originalPrice: text("original_price"),
  conditions: text("conditions"),
  deadlineAt: integer("deadline_at", { mode: "timestamp_ms" }),
  isPermanent: integer("is_permanent", { mode: "boolean" }).notNull().default(false),
  claimUrl: text("claim_url"),
  sourceUrl: text("source_url").notNull(),
  sourceName: text("source_name"),
  needCard: integer("need_card", { mode: "boolean" }),
  needRealname: integer("need_realname", { mode: "boolean" }),
  autoRenew: integer("auto_renew", { mode: "boolean" }),
  regionLimit: text("region_limit"),
  isClaimed: integer("is_claimed", { mode: "boolean" }).notNull().default(false),
  claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
  isFavorite: integer("is_favorite", { mode: "boolean" }).notNull().default(false),
  isArchived: integer("is_archived", { mode: "boolean" }).notNull().default(false),
  firstSeenAt: integer("first_seen_at", { mode: "timestamp_ms" }).notNull(),
  lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }).notNull(),
  verifiedAt: integer("verified_at", { mode: "timestamp_ms" }).notNull(),
});
