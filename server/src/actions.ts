import {
  defineAction,
  refreshData,
  refreshStatus,
  refreshStatusSchema,
  z,
  type ActionsModule,
  type Ctx,
  type RefreshStatus,
} from "@hatch/space-sdk";
import { desc, eq, lt, and } from "drizzle-orm";
import * as schema from "./schema";

const REFRESH_KEY = "deals";

const dealSchema = z.object({
  id: z.number(),
  name: z.string(),
  benefit: z.string(),
  category: z.enum(schema.CATEGORIES),
  grade: z.enum(schema.GRADES),
  originalPrice: z.string().nullable(),
  conditions: z.string().nullable(),
  deadlineAt: z.string().nullable(),
  isPermanent: z.boolean(),
  claimUrl: z.string().nullable(),
  sourceUrl: z.string(),
  sourceName: z.string().nullable(),
  needCard: z.boolean().nullable(),
  needRealname: z.boolean().nullable(),
  autoRenew: z.boolean().nullable(),
  regionLimit: z.string().nullable(),
  isClaimed: z.boolean(),
  claimedAt: z.string().nullable(),
  isFavorite: z.boolean(),
  isArchived: z.boolean(),
  firstSeenAt: z.string(),
  lastSeenAt: z.string(),
  verifiedAt: z.string(),
});

type DealRow = typeof schema.deals.$inferSelect;

function toDeal(row: DealRow): z.infer<typeof dealSchema> {
  return {
    id: row.id,
    name: row.name,
    benefit: row.benefit,
    category: row.category,
    grade: row.grade,
    originalPrice: row.originalPrice,
    conditions: row.conditions,
    deadlineAt: row.deadlineAt ? row.deadlineAt.toISOString() : null,
    isPermanent: row.isPermanent,
    claimUrl: row.claimUrl,
    sourceUrl: row.sourceUrl,
    sourceName: row.sourceName,
    needCard: row.needCard,
    needRealname: row.needRealname,
    autoRenew: row.autoRenew,
    regionLimit: row.regionLimit,
    isClaimed: row.isClaimed,
    claimedAt: row.claimedAt ? row.claimedAt.toISOString() : null,
    isFavorite: row.isFavorite,
    isArchived: row.isArchived,
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    verifiedAt: row.verifiedAt.toISOString(),
  };
}

// Length caps here are deliberately generous: a single over-long field
// (e.g. a livestream-code card listing several codes in benefit) must not
// fail schema validation for the whole extraction chunk. saveDeals
// truncates to display-sensible lengths instead.
const extractedDeal = z.object({
  name: z.string().min(1).max(200),
  benefit: z.string().min(1).max(1000),
  category: z.enum(schema.CATEGORIES),
  grade: z.enum(schema.GRADES),
  original_price: z.string().max(120).nullable(),
  conditions: z.string().max(600).nullable(),
  deadline_iso: z.string().max(60).nullable(),
  is_permanent: z.boolean(),
  claim_url: z.string().max(1200).nullable(),
  source_url: z.string().max(1200),
  source_name: z.string().max(160).nullable(),
  need_card: z.boolean().nullable(),
  need_realname: z.boolean().nullable(),
  auto_renew: z.boolean().nullable(),
  region_limit: z.string().max(240).nullable(),
});
type ExtractedDeal = z.infer<typeof extractedDeal>;

function shanghaiNowParts(): { date: string; monthZh: string; monthEn: string } {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const date = fmt.format(now);
  const [y = "2026", m = "12"] = date.split("-");
  const monthEn = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    month: "long",
    year: "numeric",
  }).format(now);
  return { date, monthZh: `${y}年${Number(m)}月`, monthEn };
}

interface DiscoveryQuery {
  query: string;
  // Livestream-code queries are tagged so extraction keeps their hits in
  // their own chunk(s): codes from one livestream must merge into one card,
  // and the deal-dense general hits must not pile into a single slow chunk.
  isCode: boolean;
}

function buildQueries(): DiscoveryQuery[] {
  const { monthZh, monthEn } = shanghaiNowParts();
  const general = [
    `免费 AI 会员 限时领取 官方活动 ${monthZh}`,
    `免费 API Token 额度 限时领取 官方 ${monthZh}`,
    `site:linux.do 免费 API Token 福利 限时`,
    `site:v2ex.com 免费 福利 限免 领取`,
    `site:reddit.com free API credits limited time offer ${monthEn}`,
    `site:github.com free credits developer offer limited time`,
    `site:x.com 免费会员 限时领取 AI`,
    `site:xiaohongshu.com 免费 AI 会员 API 额度 薅羊毛 领取`,
    `site:xiaohongshu.com 免费云服务器 免费域名 薅羊毛`,
    `site:xiaohongshu.com 软件永久授权 平台会员限免 免费领取`,
    `免费服务器 云电脑 免费域名 网站托管 官方免费额度 ${monthZh}`,
    `正版软件 永久授权 限免 官方 lifetime license giveaway ${monthEn}`,
    `Epic Steam 免费游戏 本周 官方领取 ${monthZh}`,
    `平台会员 限免 免费领取 官方活动 兑换码 隐藏优惠 ${monthZh}`,
    `無料 会員 期間限定 公式 キャンペーン API クレジット ${monthZh}`,
    `free AI membership trial no card official offer ${monthEn}`,
    `site:store.epicgames.com free games`,
    `site:store.steampowered.com free to keep game`,
    `site:cloud.tencent.com 免费 Token 领取 活动`,
    `site:qiniu.com 免费 Token 活动 领取`,
    `支付宝 AI福利社 官方活动 领取 ${monthZh}`,
    `site:oracle.com cloud always free tier`,
  ];
  // 游戏版本前瞻直播兑换码（前瞻兑换码类）：有前瞻直播、会放码的游戏逐款盯，
  // 中英日三语 + 米游社/官方公告页；码通常直播后约 24 小时过期，带月份抓最新一期
  const codes = [
    `原神 前瞻直播 兑换码 ${monthZh}`,
    `星穹铁道 前瞻 兑换码 ${monthZh}`,
    `绝区零 前瞻 兑换码 ${monthZh}`,
    `鸣潮 前瞻 兑换码 ${monthZh}`,
    `崩坏3 前瞻 兑换码 ${monthZh}`,
    `前瞻直播 兑换码 原石 星琼 菲林 ${monthZh}`,
    `site:miyoushe.com 前瞻 兑换码`,
    `site:hoyoverse.com special program livestream codes`,
    `Genshin Impact special program livestream codes ${monthEn}`,
    `Honkai Star Rail special program livestream codes ${monthEn}`,
    `Zenless Zone Zero special program livestream codes ${monthEn}`,
    `Wuthering Waves livestream redeem codes ${monthEn}`,
    `Honkai Impact 3rd livestream redeem codes ${monthEn}`,
    `原神 生放送 交換コード ${monthZh}`,
    `崩壊スターレイル 生放送 交換コード ${monthZh}`,
    `ゼンレスゾーンゼロ 鳴潮 生放送 交換コード ${monthZh}`,
  ];
  return [
    ...general.map((query) => ({ query, isCode: false })),
    ...codes.map((query) => ({ query, isCode: true })),
  ];
}

interface SearchHit {
  title: string;
  url: string;
  source: string | null;
  snippet: string;
  isCode?: boolean;
}

const searchContentSchema = z.object({
  results: z.array(
    z.object({
      title: z.string(),
      url: z.string().nullable(),
      source: z.string().nullable(),
      snippet: z.string().nullable(),
    }),
  ),
});

function parseSearchHits(content: unknown, limit: number): SearchHit[] {
  const parsed = searchContentSchema.safeParse(content);
  if (!parsed.success) return [];
  const hits: SearchHit[] = [];
  for (const r of parsed.data.results.slice(0, limit)) {
    if (!r.url) continue;
    hits.push({
      title: r.title,
      url: r.url,
      source: r.source,
      snippet: (r.snippet ?? "").slice(0, 450),
    });
  }
  return hits;
}

// ---- Pluggable search providers ----
// One search entry point, three providers: the built-in web search (no key,
// always available) plus Keenable and Exa, which the user configures with
// their own API key in the space settings. Keys are stored only in the
// server-side search_settings table and are never returned to the client.
// Default selection is Keenable; until a key is saved (or if the configured
// provider fails outright) searches fall back to the built-in provider and
// the run reports that it did.

type SearchProvider = schema.SearchProvider;

interface SearchSettings {
  provider: SearchProvider;
  keenableKey: string | null;
  exaKey: string | null;
}

const PROVIDER_LABELS: Record<SearchProvider, string> = {
  builtin: "内置搜索",
  keenable: "Keenable",
  exa: "Exa",
};

async function loadSearchSettings(ctx: Ctx): Promise<SearchSettings> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.searchSettings)
    .where(eq(schema.searchSettings.id, 1));
  const row = rows[0];
  if (!row) return { provider: "keenable", keenableKey: null, exaKey: null };
  return {
    provider: row.provider,
    // Normalize on read so a key saved with pasted label text (e.g.
    // "Keenable：keen_…") works without the user re-entering it.
    keenableKey: row.keenableKey
      ? normalizeApiKey("keenable", row.keenableKey)
      : null,
    exaKey: row.exaKey ? normalizeApiKey("exa", row.exaKey) : null,
  };
}

function keyFor(settings: SearchSettings, provider: SearchProvider): string | null {
  if (provider === "keenable") return settings.keenableKey;
  if (provider === "exa") return settings.exaKey;
  return null;
}

function effectiveProvider(settings: SearchSettings): SearchProvider {
  if (settings.provider === "builtin") return "builtin";
  return keyFor(settings, settings.provider) ? settings.provider : "builtin";
}

function keyHint(key: string | null): string | null {
  return key ? `••••${key.slice(-4)}` : null;
}

// Users paste keys from consoles and notes, often with a label attached
// ("Keenable：keen_…"), surrounding quotes, or stray whitespace. A single
// non-ASCII character (e.g. the full-width colon ：) makes fetch throw
// "Header has invalid value" before any request leaves, which used to
// surface as a misleading "连不上服务商接口". Extract the bare key token:
// drop whitespace/zero-width chars, cut any label before the key itself,
// and trim trailing punctuation.
function normalizeApiKey(
  provider: Exclude<SearchProvider, "builtin">,
  raw: string,
): string {
  let key = raw.replace(/[\s\u200b-\u200d\ufeff\u3000]/g, "");
  key = key.replace(/^["'`“”‘’「『【[(]+/, "").replace(/["'`“”‘’」』】\])]+$/, "");
  if (provider === "keenable") {
    const start = key.indexOf("keen_");
    if (start > 0) key = key.slice(start);
    const end = key.search(/[^A-Za-z0-9_-]/);
    if (start >= 0 && end > 0) key = key.slice(0, end);
  }
  // Generic label prefix: "Exa: <key>" / "key：<key>" — keep the last segment.
  const segments = key.split(/[:：]/);
  const last = segments[segments.length - 1];
  if (segments.length > 1 && last && last.length >= 8) key = last;
  return key;
}

// A key that still contains non-ASCII / control characters cannot go into
// an HTTP header; report that as a format problem, not a network failure.
function isHeaderSafeKey(key: string): boolean {
  return /^[\x21-\x7e]+$/.test(key);
}

function assertOwner(ctx: Ctx, message: string): void {
  // Require a verified owner identity: a signed-out guest has no viewer at
  // all and must not pass. Scheduled runs carry the owner as delegate
  // ("schedule") with isOwner true, so daily refresh keeps working.
  if (ctx.viewer?.isOwner !== true) throw new Error(message);
}

const keenableResponseSchema = z.object({
  results: z.array(
    z.object({
      title: z.string().nullish(),
      url: z.string().nullish(),
      snippet: z.string().nullish(),
    }),
  ),
});

const exaResponseSchema = z.object({
  results: z.array(
    z.object({
      title: z.string().nullish(),
      url: z.string().nullish(),
      text: z.string().nullish(),
      highlights: z.array(z.string()).nullish(),
    }),
  ),
});

function providerError(label: string, status: number): Error {
  const reason =
    status === 401 || status === 403
      ? "key 无效或没有权限"
      : status === 402
        ? "额度不足"
        : status === 429
          ? "请求太频繁被限流"
          : `HTTP ${status}`;
  return new Error(`${label} 搜索失败：${reason}`);
}

async function providerSearch(
  provider: Exclude<SearchProvider, "builtin">,
  apiKey: string,
  query: string,
  limit: number,
): Promise<SearchHit[]> {
  const label = PROVIDER_LABELS[provider];
  const cleanKey = normalizeApiKey(provider, apiKey);
  if (!isHeaderSafeKey(cleanKey)) {
    throw new Error(
      `${label} 搜索失败：key 格式不对（可能混入了中文标点、空格或标签文字），请重新粘贴纯 key`,
    );
  }
  let response: Response;
  try {
    response =
      provider === "keenable"
        ? await fetch("https://api.keenable.ai/v1/search", {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.timeout(20_000),
            headers: {
              "Content-Type": "application/json",
              "X-API-Key": cleanKey,
            },
            body: JSON.stringify({ query, max_results: limit }),
          })
        : await fetch("https://api.exa.ai/search", {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.timeout(20_000),
            headers: {
              "Content-Type": "application/json",
              "x-api-key": cleanKey,
            },
            body: JSON.stringify({
              query,
              type: "lite",
              numResults: limit,
              contents: { text: true },
            }),
          });
  } catch {
    throw new Error(`${label} 搜索失败：连不上服务商接口`);
  }
  if (!response.ok) throw providerError(label, response.status);
  const body: unknown = await response.json().catch(() => null);
  const hits: SearchHit[] = [];
  if (provider === "keenable") {
    const parsed = keenableResponseSchema.safeParse(body);
    if (!parsed.success) throw new Error(`${label} 搜索失败：返回格式不对`);
    for (const r of parsed.data.results.slice(0, limit)) {
      if (!r.url) continue;
      hits.push({
        title: r.title ?? r.url,
        url: r.url,
        source: hostOf(r.url),
        snippet: (r.snippet ?? "").slice(0, 450),
      });
    }
  } else {
    const parsed = exaResponseSchema.safeParse(body);
    if (!parsed.success) throw new Error(`${label} 搜索失败：返回格式不对`);
    for (const r of parsed.data.results.slice(0, limit)) {
      if (!r.url) continue;
      const snippet =
        r.highlights && r.highlights.length > 0
          ? r.highlights.join(" ")
          : (r.text ?? "");
      hits.push({
        title: r.title ?? r.url,
        url: r.url,
        source: hostOf(r.url),
        snippet: snippet.slice(0, 450),
      });
    }
  }
  return hits;
}

interface Searcher {
  searchMany(queries: string[], limitPerQuery: number): Promise<SearchHit[][]>;
  providerUsed(): SearchProvider;
  providerError(): string | null;
}

function createSearcher(
  ctx: Ctx,
  settings: SearchSettings,
  onQueryDone?: () => void,
): Searcher {
  const configured = effectiveProvider(settings);
  let providerDown = false;
  let lastError: string | null = null;
  let used: SearchProvider = configured;

  async function builtinMany(
    queries: string[],
    limitPerQuery: number,
  ): Promise<SearchHit[][]> {
    const settled = await Promise.allSettled(
      queries.map(async (q) => {
        try {
          return await ctx.tool.web_search(q);
        } finally {
          onQueryDone?.();
        }
      }),
    );
    return settled.map((result) =>
      result.status === "fulfilled"
        ? parseSearchHits(result.value.content, limitPerQuery)
        : [],
    );
  }

  return {
    async searchMany(queries, limitPerQuery) {
      if (configured !== "builtin" && !providerDown) {
        const apiKey = keyFor(settings, configured);
        if (apiKey) {
          const results = await mapLimit(queries, 6, async (q) => {
            try {
              return {
                hits: await providerSearch(configured, apiKey, q, limitPerQuery),
                error: null as string | null,
              };
            } catch (e) {
              return {
                hits: [] as SearchHit[],
                error: e instanceof Error ? e.message : String(e),
              };
            } finally {
              onQueryDone?.();
            }
          });
          if (results.some((r) => r.error === null)) {
            used = configured;
            return results.map((r) => r.hits);
          }
          // Every request failed (bad key, no credit, outage): fall back to
          // the built-in search for the rest of this run and say so.
          providerDown = true;
          lastError = results.find((r) => r.error)?.error ?? null;
        }
      }
      used = "builtin";
      return builtinMany(queries, limitPerQuery);
    },
    providerUsed: () => used,
    providerError: () => lastError,
  };
}

async function searchAll(searcher: Searcher): Promise<SearchHit[]> {
  const queries = buildQueries();
  const byUrl = new Map<string, SearchHit>();
  const hitsByQuery = await searcher.searchMany(
    queries.map((q) => q.query),
    4,
  );
  hitsByQuery.forEach((hits, i) => {
    const isCode = queries[i]?.isCode ?? false;
    for (const hit of hits) {
      const prev = byUrl.get(hit.url);
      if (!prev) byUrl.set(hit.url, { ...hit, isCode });
      // A page found by both a general and a code query stays general:
      // it is extracted with the general chunks either way.
      else if (prev.isCode && !isCode) prev.isCode = false;
    }
  });
  return [...byUrl.values()];
}

const EXTRACT_RULES = `你是「羊毛情报局」的情报员，为中国用户搜集福利情报。从搜索结果中提取当前仍然有效、个人可以合规领取的免费福利，输出结构化条目。

硬规则：
1. 只用搜索结果里出现的信息。原价、领取条件、截止时间、是否绑卡/实名/自动续费、地区限制，原文没写就填 null，绝不推测或补全。
2. source_url 必须逐字复制搜索结果中的 url。claim_url 只能填该产品/平台自己官方域名下的活动/领取/开通页面 url（逐字出现在搜索结果或其摘要中）；第三方汇总博客、论坛帖、小红书笔记、新闻报道、测评文章的 url 永远不能填 claim_url（小红书等社交平台笔记只算线索），哪怕它就是 source_url——那种情况 claim_url 填 null，系统会另外去搜官方入口。摘要里只出现官方域名而没有完整链接时不要自己拼路径，填 null。不确定是不是官方域名就填 null。
3. 截止时间 deadline_iso 填 ISO 8601 带 +08:00 时区（如 2026-12-31T23:59:00+08:00）；原文只给日期时用当天 23:59；原文没给截止或写「官方未公布」填 null。已经过期的活动不要收。
4. 永久免费/长期免费档 is_permanent=true 且 deadline_iso=null；限时活动 is_permanent=false。
5. 过滤掉：钓鱼/仿冒域名、需要代付或买号的、利用 bug/价格错误可能封号的、纯广告软文没有具体权益的、只有折扣没有免费权益的（隐藏优惠/前瞻兑换码类除外，须有具体兑换码或免费权益）、面向企业且个人明显无法领取的。
6. 同一福利在多个结果出现时只输出一条，优先官方来源。
7. name 写产品名+活动名（如「腾讯云 TokenHub 新人体验包」），benefit 一句话写清免费拿到什么、多少额度/多久。同一产品的名称写法保持一致，优先官方英文名+活动名，不要同一产品中英混写（如甲骨文云统一写 Oracle Cloud），否则系统会把同一福利误判成多条。conditions 写领取门槛（如「腾讯云实名认证，每模型限领一次」），没写填 null。
8. 分类 category 九选一：ai_member=AI会员免费领取，api_token=免费API和Token，server_cloud=免费服务器/云电脑，domain_hosting=免费域名/网站托管，software_license=正版软件永久授权，platform_member=各大平台会员限免，game=Steam/Epic等免费游戏，hidden_deal=隐藏优惠及普通兑换码（不含游戏前瞻兑换码），preview_code=游戏版本前瞻直播兑换码（原神/星穹铁道/绝区零/鸣潮/崩坏3等前瞻直播放的码归此类，不要归 hidden_deal 或 game）。
9. 等级 grade：S=高价值会员、永久授权、大额算力、免费服务器；A=高价值限免、付费软件、长期免费资源、游戏版本前瞻直播兑换码（原神/星穹铁道/绝区零/鸣潮/崩坏3等，时效短但价值高）；B=普通会员试用、小额积分、普通游戏礼包；C=价值较低或门槛较高。
10. region_limit 写地区限制（如「仅限中国大陆」「需海外账号」），原文没提填 null，不要因为是海外产品就推测。
11. 来源若提到服务关停、活动已结束、额度即将作废，不要收。个人推广兑换码（GitHub 个人仓库、返利/联盟链接里的码）不要收，除非有官方页面证实。
12. 游戏前瞻兑换码专用（原神、星穹铁道、绝区零、鸣潮、崩坏3等版本前瞻直播放的码）：category=preview_code，grade=A。name 写「游戏名+版本/前瞻兑换码」（如「星穹铁道 3.x 前瞻兑换码」）。benefit 必须逐字写出兑换码本身和对应奖励（如「兑换码 STARRAIL123：星琼×100」），同一游戏同一期前瞻的多个码合并成一条卡片逐个列全，不要一码一卡；搜索结果里没有写出具体码、只说「有兑换码」的不要收。conditions 写兑换方式/入口（如「游戏内设置→兑换码」「官网兑换页兑换」），原文没写填 null。deadline_iso 按原文写准：前瞻码通常直播后约 24 小时过期，原文给了具体截止时间就用那个时间，只给日期用当天 23:59，没给填 null，不要自己推测 24 小时；已经过期的码不要收。claim_url 只能填官方兑换页（如 hoyoverse.com 旗下兑换页）且须逐字出现在结果中；米游社/HoYoLAB 帖子、攻略站、汇总页只是线索，不能填 claim_url。`;

// 前瞻兑换码是独立类别（preview_code），不再归隐藏优惠。提取模型偶尔
// 还会按旧习惯把前瞻码放进 hidden_deal/game，这里按强特征兜底纠正：
// 名字带「前瞻+兑换码」「livestream/special program+code」「生放送+
// コード」，或五款前瞻游戏（原神/星穹铁道/绝区零/鸣潮/崩坏3）的
// 兑换码卡（名字常只写「绝区零 3.4 兑换码」不写前瞻），或来源 URL
// 本身就是 special-program / livestream-codes 页面。
const PREVIEW_GAME_NAME =
  /原神|星穹铁道|绝区零|鸣潮|崩坏3|崩坏三|genshin|honkai|zenless|wuthering|スターレイル|ゼンレス|鳴潮|崩壊/i;
function normalizePreviewCategory(deal: ExtractedDeal): ExtractedDeal {
  if (deal.category !== "hidden_deal" && deal.category !== "game") return deal;
  const name = deal.name;
  const isPreviewCode =
    (/前瞻/.test(name) && /兑换码|兑换/.test(name)) ||
    (/(livestream|special program)/i.test(name) && /code/i.test(name)) ||
    (/生放送/.test(name) && /コード/.test(name)) ||
    (PREVIEW_GAME_NAME.test(name) &&
      (/兑换码|交換コード|コード/.test(name) ||
        /(redeem|livestream|\bcode)/i.test(name))) ||
    /special[-_ ]program|livestream[-_ ]?codes?/i.test(deal.source_url);
  return isPreviewCode ? { ...deal, category: "preview_code" } : deal;
}

async function extractDeals(
  ctx: Ctx,
  hits: SearchHit[],
  onProgress?: (done: number, total: number) => void,
): Promise<ExtractedDeal[]> {
  const { date } = shanghaiNowParts();
  // Small parallel chunks instead of two big halves: with 38 discovery
  // queries a half holds ~55 hits and its extraction alone ran ~105s in
  // testing (180s cap), so denser provider results timed both halves out
  // and the whole round failed. General hits chunk at 20, livestream-code
  // hits at 24 (kept together so one livestream's codes merge into a
  // single card); measured end-to-end ~2 minutes for a full round.
  const chunkBy = (list: SearchHit[], size: number): SearchHit[][] => {
    const chunks: SearchHit[][] = [];
    for (let i = 0; i < list.length; i += size) chunks.push(list.slice(i, i + size));
    return chunks;
  };
  const chunks = [
    ...chunkBy(
      hits.filter((h) => !h.isCode),
      20,
    ),
    ...chunkBy(
      hits.filter((h) => h.isCode),
      24,
    ),
  ].filter((c) => c.length > 0);

  let anyFailure = false;
  // Progress by chunk weight: a chunk that splits into halves still
  // counts as one chunk total, each half completing half of it.
  let chunksDone = 0;
  const chunkFinished = (weight: number) => {
    chunksDone += weight;
    onProgress?.(chunksDone, chunks.length);
  };
  const extractChunk = async (
    chunk: SearchHit[],
    depth: number,
    weight: number,
  ): Promise<ExtractedDeal[]> => {
    try {
      const payload = chunk.map(({ title, url, source, snippet }) => ({
        title,
        url,
        source,
        snippet,
      }));
      const result = await ctx.inference.complete(
        `${EXTRACT_RULES}\n\n今天是 ${date}（Asia/Shanghai）。以下是搜索结果：\n${JSON.stringify(payload)}`,
        {
          schema: z.object({ deals: z.array(extractedDeal).max(16) }),
          timeout_secs: 150,
        },
      );
      chunkFinished(weight);
      return result.deals;
    } catch {
      // One bad chunk must not sink the round: split it and retry the
      // halves; only a chunk that still fails at small size is dropped.
      if (chunk.length > 8 && depth < 2) {
        const half = Math.ceil(chunk.length / 2);
        const [left, right] = await Promise.all([
          extractChunk(chunk.slice(0, half), depth + 1, weight / 2),
          extractChunk(chunk.slice(half), depth + 1, weight / 2),
        ]);
        return [...left, ...right];
      }
      anyFailure = true;
      chunkFinished(weight);
      return [];
    }
  };

  onProgress?.(0, chunks.length);
  const perChunk = await Promise.all(
    chunks.map((chunk) => extractChunk(chunk, 0, 1)),
  );
  const deals = perChunk.flat().map(normalizePreviewCategory);
  if (deals.length === 0 && anyFailure) {
    throw new Error("福利提取失败，请稍后再试");
  }
  return deals;
}

function dedupeKey(name: string, benefit: string): string {
  return `${name} ${benefit}`
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "")
    .slice(0, 120);
}

// ---- Official claim-link resolution ----
// A claim button must land on the product's own official activity/claim
// page, never on a third-party roundup blog or forum post. Deals whose
// official entry cannot be verified keep claimUrl = null and the UI marks
// them 官方入口未核实 instead of dressing the source link up as a claim page.

const NON_OFFICIAL_HOSTS = [
  "linux.do",
  "v2ex.com",
  "reddit.com",
  "x.com",
  "twitter.com",
  "zhihu.com",
  "bilibili.com",
  "csdn.net",
  "juejin.cn",
  "sspai.com",
  "mp.weixin.qq.com",
  "weixin.qq.com",
  "freegg.gg",
  "smzdm.com",
  "slickdeals.net",
  "dealmoon.com",
  "36kr.com",
  "ithome.com",
  "toutiao.com",
  "baidu.com",
  "douban.com",
  "xiaohongshu.com",
  "miyoushe.com",
  "hoyolab.com",
  "douyin.com",
  "kuaishou.com",
  "youtube.com",
  "facebook.com",
  "instagram.com",
  "threads.net",
  "medium.com",
  "substack.com",
  "wordpress.com",
  "blogspot.com",
  "producthunt.com",
  "blog.8ooc.cn",
  "allagent.wiki",
  "dealcredo.com",
  "aicredits.tech",
  "perq.sh",
  "freeaihub.org",
  "that.promo",
  "nacionale.com",
  "nerdnews.club",
  "snapdeploy.dev",
  "techno360.in",
  "ihaveapc.com",
  "karanpc.com",
  "winningpc.com",
  "cfcshop.com",
];

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isNonOfficialUrl(url: string): boolean {
  const host = hostOf(url);
  if (!host) return true;
  return NON_OFFICIAL_HOSTS.some((d) => host === d || host.endsWith(`.${d}`));
}

// Official articles, blogs and help docs are not claim pages: the button
// must land somewhere the benefit can actually be claimed or activated.
function isArticleLikeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (/^(news|blog|support|help|docs)\./.test(host)) return true;
    const segments = parsed.pathname.toLowerCase().split("/").filter(Boolean);
    if (
      segments.some((seg) =>
        ["article", "articles", "blog", "news", "techpedia", "answer"].includes(seg),
      )
    ) {
      return true;
    }
    if (
      segments.some((seg) =>
        ["docs", "documentation", "support", "help", "document", "kb"].includes(seg),
      )
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

function stripTrackingParams(url: string): string {
  try {
    const parsed = new URL(url);
    const trackingKeys: string[] = [];
    parsed.searchParams.forEach((_value, key) => {
      if (key.startsWith("utm_") || key === "ref" || key === "affiliate") {
        trackingKeys.push(key);
      }
    });
    for (const key of trackingKeys) parsed.searchParams.delete(key);
    return parsed.toString();
  } catch {
    return url;
  }
}

const NAME_ALIASES: [string, string][] = [
  ["甲骨文云", "oraclecloud"],
  ["甲骨文", "oracle"],
];

function applyNameAliases(text: string): string {
  let out = text;
  for (const [from, to] of NAME_ALIASES) out = out.split(from).join(to);
  return out;
}

function normalizeName(name: string): string {
  return applyNameAliases(name.toLowerCase()).replace(
    /[^a-z0-9\u4e00-\u9fff]+/g,
    "",
  );
}

function bigramSet(text: string): Set<string> {
  const set = new Set<string>();
  for (let i = 0; i + 1 < text.length; i += 1) set.add(text.slice(i, i + 2));
  if (set.size === 0 && text) set.add(text);
  return set;
}

// ---- Duplicate detection ----
// The same offer reaches the extractor from many sources and parallel
// chunks, reworded each time ("Oracle Cloud Free Tier 免费套餐" vs
// "甲骨文云 Oracle 免费2核12G实例"), sometimes classified into different
// categories, sometimes with a wrong or locale-variant claim link. Exact
// dedupe keys and a single similarity threshold let those copies pile up
// (229 cards held ~115 distinct offers). isDuplicateDeal combines the
// identity signals instead: shared redemption codes, the same official
// claim page, shared brand tokens, and name/benefit similarity — with
// guards so distinct sub-offers on one platform hub （支付宝 AI 福利社的
// 智谱 / Tripo / 蚂蚁 MaaS) or distinct codes on one redemption page
// （绝区零 RETURN2ZZZ vs ZZZ34SUNBRINGER) never merge.

interface DealIdentity {
  name: string;
  benefit: string;
  category: string;
  claimUrl: string | null;
}

interface DealFeatures {
  identity: DealIdentity;
  normName: string;
  nameBigrams: Set<string>;
  fullBigrams: Set<string>;
  codes: Set<string>;
  brands: Set<string>;
  amounts: Set<number>;
  claimKey: string | null;
}

const GENERIC_BRAND_WORDS = new Set([
  "free", "pro", "plus", "premium", "token", "tokens", "cloud", "api",
  "ai", "the", "for", "new", "beta", "tier", "plan", "app", "web",
  "online", "trial", "member", "membership", "vip", "max", "mini",
  "flash", "lite", "ultra", "code", "gift", "redeem", "official",
  "version", "ver", "month", "months", "day", "days", "year", "credit",
  "credits", "server", "hosting", "domain", "software", "license",
  "game", "games", "always", "drops", "twitch", "discord", "starter",
  "pack", "character", "steam", "epic", "store", "labs", "studio",
  "program", "developer", "windows", "mac", "ios", "android", "key",
]);

// Offer-description words that carry no identity: stripping them from a
// name remainder tells whether the remainder names a distinct sub-offer
// （智谱 / 混元） or just describes the same free tier again （免费套餐）.
const GENERIC_NAME_WORDS = [
  "云服务器", "兑换码", "体验包", "试用卡", "新用户", "小程序", "云开发",
  "资源包", "入门包", "商业版", "福利社", "服务器", "免费", "限时",
  "限免", "每日", "每月", "模型", "套餐", "永久", "实例", "体验",
  "试用", "新人", "新客", "领取", "活动", "会员", "积分", "额度",
  "软件", "工具", "付费", "终身", "授权", "版本", "计划", "官方",
  "注册", "开通", "赠送", "嘉年华", "圣诞", "限量", "专享", "专属",
  "福利", "成长", "开发", "平台", "推理", "实名", "最高", "覆盖",
  "调用", "登录", "任务", "奖励", "兑换", "通用", "常规", "有效",
  "最新", "可用", "合集", "前瞻", "直播", "游戏", "角色", "大赠送",
  "个月", "月份", "小时", "分钟", "美元", "日元", "港币",
  // Server-spec and cloud-region details describe a copy, not a
  // distinct offer （大阪 2核12G 实例 = the same free tier).
  "内存", "硬盘", "带宽", "流量", "大阪", "东京", "新加坡", "香港",
  "首尔", "孟买", "悉尼", "法兰克福", "伦敦", "巴黎", "美西", "美东",
  "硅谷", "弗吉尼亚", "凤凰城", "圣保罗", "多伦多", "核",
];

const CLAIM_URL_LOCALES = new Set([
  "en", "zh", "zh-cn", "zh-tw", "zh_cn", "cn", "tw", "hk", "fr", "ja",
  "ko", "de", "es", "pt", "ru", "ca-en", "en-us", "us", "uk", "au",
  "in", "sg",
]);

function normalizeClaimKey(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (!host) return null;
    const segments = parsed.pathname
      .split("/")
      .filter((seg) => seg && !CLAIM_URL_LOCALES.has(seg.toLowerCase()));
    const params: string[] = [];
    parsed.searchParams.forEach((value, key) => {
      if (
        !key.startsWith("utm_") &&
        !["ref", "affiliate", "entry", "xsec_token", "code"].includes(key)
      ) {
        params.push(`${key}=${value}`);
      }
    });
    params.sort();
    return `${host}/${segments.join("/")}${params.length ? `?${params.join("&")}` : ""}`;
  } catch {
    return null;
  }
}

function extractRedeemCodes(identity: DealIdentity): Set<string> {
  const codes = new Set<string>();
  if (identity.category !== "preview_code" && identity.category !== "hidden_deal") {
    return codes;
  }
  // Codes named after 兑换码 in the benefit, including 、-separated lists.
  for (const match of identity.benefit.matchAll(
    /兑换码\s*[:：]?\s*([A-Za-z0-9]{4,}(?:\s*[、,，]\s*[A-Za-z0-9]{4,})*)/g,
  )) {
    const list = match[1];
    if (!list) continue;
    for (const token of list.split(/[、,，]\s*/)) {
      if (token) codes.add(token.toUpperCase());
    }
  }
  // Codes carried in the name itself (RETURN2ZZZ, WUTHERINGGIFT,
  // TsaritsasCallToArms). Reward amounts like x10000 stay out: a code
  // needs at least three letters, or be a long all-letter token.
  for (const token of identity.name.matchAll(/[A-Za-z0-9]{5,}/g)) {
    const text = token[0];
    const letters = (text.match(/[A-Za-z]/g) ?? []).length;
    const digits = (text.match(/[0-9]/g) ?? []).length;
    if ((digits > 0 && letters >= 3) || (digits === 0 && letters >= 8)) {
      codes.add(text.toUpperCase());
    }
  }
  return codes;
}

function brandTokens(name: string): Set<string> {
  const brands = new Set<string>();
  for (const match of applyNameAliases(name.toLowerCase()).matchAll(
    /[a-z][a-z0-9]+/g,
  )) {
    const token = match[0];
    // Tokens carrying digits are model/version names (hy4, qwen4), not
    // brand identity; "dl" (dl.new) is the one two-letter brand.
    if (GENERIC_BRAND_WORDS.has(token)) continue;
    if (/[0-9]/.test(token)) continue;
    brands.add(token);
  }
  return brands;
}

function dealFeatures(identity: DealIdentity): DealFeatures {
  const normName = normalizeName(identity.name);
  const amounts = new Set<number>();
  for (const match of identity.name.matchAll(/\d+/g)) {
    const value = Number(match[0]);
    if (value >= 50) amounts.add(value);
  }
  return {
    identity,
    normName,
    nameBigrams: bigramSet(normName),
    fullBigrams: bigramSet(normalizeName(`${identity.name} ${identity.benefit}`)),
    codes: extractRedeemCodes(identity),
    brands: brandTokens(identity.name),
    amounts,
    claimKey: normalizeClaimKey(identity.claimUrl),
  };
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let common = 0;
  for (const item of a) if (b.has(item)) common += 1;
  return common / (a.size + b.size - common);
}

function intersects<T>(a: Set<T>, b: Set<T>): boolean {
  for (const item of a) if (b.has(item)) return true;
  return false;
}

function distinctiveRemainder(
  remainder: string,
  brands: Set<string> = new Set(),
): string {
  let out = remainder.replace(/[0-9]+/g, "");
  for (const word of GENERIC_NAME_WORDS) out = out.split(word).join("");
  // The shared brand itself reappearing in a remainder
  // ("oraclecloud|oracle免费…") is not a distinct sub-offer.
  for (const brand of brands) out = out.split(brand).join("");
  // Generic latin words appear concatenated in normalized names
  // ("alwaysfree", "freetier"), so strip them as substrings, longest
  // first.
  for (const word of [...GENERIC_BRAND_WORDS].sort(
    (a, b) => b.length - a.length,
  )) {
    out = out.split(word).join("");
  }
  return out;
}

function isDuplicateDeal(a: DealFeatures, b: DealFeatures): boolean {
  // Redemption-code cards: sharing a code is the same card; disjoint
  // codes are different offers even on the same redemption page.
  if (a.codes.size > 0 && b.codes.size > 0) {
    return intersects(a.codes, b.codes);
  }
  const nameSim =
    a.normName && a.normName === b.normName
      ? 1
      : jaccard(a.nameBigrams, b.nameBigrams);
  const fullSim = jaccard(a.fullBigrams, b.fullBigrams);
  const shorter = Math.min(a.normName.length, b.normName.length);
  const contained =
    shorter >= 6 &&
    (a.normName.includes(b.normName) || b.normName.includes(a.normName));
  const sameClaim = a.claimKey != null && a.claimKey === b.claimKey;
  // A Steam/Epic product page is one specific game, however the card
  // names it （战舰世界入门包 = World of Warships Starter Pack).
  if (
    sameClaim &&
    a.claimKey != null &&
    /^(store\.steampowered\.com\/app\/|store\.epicgames\.com\/)/.test(a.claimKey)
  ) {
    return true;
  }
  const sharedBrand = intersects(a.brands, b.brands);
  if (a.brands.size > 0 && b.brands.size > 0 && !sharedBrand) return false;
  if (
    a.amounts.size > 0 &&
    b.amounts.size > 0 &&
    !intersects(a.amounts, b.amounts)
  ) {
    return false;
  }
  // Same platform prefix, different sub-offer remainder （支付宝AI福利社
  // 智谱… vs 支付宝AI福利社 Tripo…; TokenHub 新人体验包 vs 混元3D…):
  // distinct offers sharing a hub, not duplicates. Remainders that only
  // re-describe the offer （免费套餐 vs Always Free 云服务器） don't block.
  if (!contained) {
    let prefix = 0;
    while (
      prefix < a.normName.length &&
      prefix < b.normName.length &&
      a.normName[prefix] === b.normName[prefix]
    ) {
      prefix += 1;
    }
    if (prefix >= 6) {
      const restA = a.normName.slice(prefix);
      const restB = b.normName.slice(prefix);
      const brands = new Set([...a.brands, ...b.brands]);
      if (
        restA.length >= 4 &&
        restB.length >= 4 &&
        !intersects(a.amounts, b.amounts) &&
        jaccard(bigramSet(restA), bigramSet(restB)) < 0.3 &&
        (distinctiveRemainder(restA, brands).length >= 2 ||
          distinctiveRemainder(restB, brands).length >= 2)
      ) {
        return false;
      }
    }
  }
  if (contained) return true;
  if (nameSim >= 0.62) return true;
  if (fullSim >= 0.58) return true;
  if (nameSim >= 0.4 && fullSim >= 0.5) return true;
  if (sameClaim && (nameSim >= 0.45 || fullSim >= 0.45)) return true;
  if (sameClaim && sharedBrand && nameSim >= 0.25) return true;
  if (sharedBrand && nameSim >= 0.4) return true;
  return false;
}

function duplicateScore(a: DealFeatures, b: DealFeatures): number {
  return jaccard(a.nameBigrams, b.nameBigrams) + jaccard(a.fullBigrams, b.fullBigrams);
}

// Union-find clustering over the duplicate predicate.
function clusterDuplicates(features: DealFeatures[]): number[][] {
  const parent = features.map((_, i) => i);
  const find = (x: number): number => {
    let root = x;
    while (parent[root] !== root) root = parent[root] ?? root;
    let cur = x;
    while (parent[cur] !== root) {
      const next = parent[cur] ?? root;
      parent[cur] = root;
      cur = next;
    }
    return root;
  };
  for (let i = 0; i < features.length; i += 1) {
    for (let j = i + 1; j < features.length; j += 1) {
      const a = features[i];
      const b = features[j];
      if (!a || !b || !isDuplicateDeal(a, b)) continue;
      const ri = find(i);
      const rj = find(j);
      if (ri !== rj) parent[ri] = rj;
    }
  }
  const groups = new Map<number, number[]>();
  features.forEach((_, i) => {
    const root = find(i);
    const group = groups.get(root);
    if (group) group.push(i);
    else groups.set(root, [i]);
  });
  return [...groups.values()];
}

// When code cards merge, keep every code: append the ones the surviving
// benefit does not already list.
function mergeBenefitCodes(
  benefit: string,
  identities: DealIdentity[],
  category: string,
): string {
  const all = new Set<string>();
  for (const identity of identities) {
    for (const code of extractRedeemCodes({ ...identity, category })) {
      all.add(code);
    }
  }
  const upper = benefit.toUpperCase();
  const missing = [...all].filter((code) => !upper.includes(code));
  if (missing.length === 0) return benefit;
  return `${benefit}；另有兑换码 ${missing.join("、")}`.slice(0, 600);
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length) as R[];
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next;
      next += 1;
      const item = items[i];
      if (item !== undefined) results[i] = await fn(item);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker()),
  );
  return results;
}

interface OfficialTask {
  name: string;
  benefit: string;
  category: string;
  features: DealFeatures;
  grade: string;
  deadlineMs: number | null;
  sourceUrl: string;
  sourceUrls: string[];
  existingIds: number[];
  extractedKeys: string[];
  resolvedUrl: string | null;
}

export interface OfficialResolution {
  byExtractedKey: Record<string, string>;
  existingUpdates: { id: number; claimUrl: string }[];
  clearClaimIds: number[];
  remainingClusters: number;
  debug: Record<string, unknown>;
}

function officialQuery(task: OfficialTask): string {
  const name = task.name;
  if (/steam/i.test(name)) return `${name} site:store.steampowered.com`;
  if (/epic/i.test(name)) return `${name} site:store.epicgames.com`;
  const hasCjk = /[\u4e00-\u9fff]/.test(name);
  if (hasCjk) {
    const suffix: Record<string, string> = {
      ai_member: "官方免费试用 开通页",
      api_token: "官方 免费额度 领取 开通页",
      server_cloud: "官方免费套餐 开通页",
      domain_hosting: "官方免费版 开通页",
      software_license: "官方限免 领取页",
      platform_member: "官方会员限免 领取页",
      game: "官方商店 领取页",
      hidden_deal: "官方兑换页 领取",
      preview_code: "官方兑换页 领取",
    };
    return `${name} ${suffix[task.category] ?? "官方活动 领取入口"}`;
  }
  const suffix: Record<string, string> = {
    ai_member: "official free trial signup page",
    api_token: "official free credits signup page",
    server_cloud: "official free tier signup page",
    domain_hosting: "official free plan signup",
    software_license: "official giveaway claim page",
    platform_member: "official free membership claim page",
    game: "official store claim page",
    hidden_deal: "official redeem page",
    preview_code: "official redeem page",
  };
  return `${name} ${suffix[task.category] ?? "official claim page"}`;
}

const OFFICIAL_PICK_RULES = `你在为「羊毛情报局」的福利卡片核实官方领取入口。每个条目给出福利名称、内容和候选链接（来自定向搜索），你要从候选里挑出真正能领取的官方页面，或判定没有。

硬规则：
1. claim_url 只能逐字复制该条目候选链接中的 url，没有合适的就填 null，绝不自己拼链接。
2. 合格的官方页面：产品/平台自己官方域名下的活动页、领取页、开通页、兑换页、官方商店商品页（store.steampowered.com、store.epicgames.com）；免费试用/长期免费档的官方定价页、产品页、注册页、控制台页面；免费模型/免费额度的官方模型页或额度页。用户点开能领取、开通、注册、下载，或能从该页直接进入领取流程。
3. 不合格：第三方汇总博客、论坛帖、新闻、测评、教程、返利站；官方域名下的文章、博客、新闻稿、开发者文章、帮助/支持文档（哪怕标题对应这项活动，也不能当领取页）；与这项福利无关的其他产品页；泛泛的官网首页。
4. 候选页面必须对应同一产品、同一项福利；同品牌的其他活动不算。例外：平台福利专区/活动汇总页（如支付宝AI福利社专区页）是其子福利的官方领取入口，可以选。
5. 活动只能在 App 内参加、网上没有官方活动页的（如部分支付宝活动），填 null。
6. 同一官方页面有多个语言版本时优先简体中文版。拿不准是不是官方域名、或拿不准点开能不能领，填 null。宁可标未核实，也不要给错链接。`;

async function resolveOfficialLinks(
  ctx: Ctx,
  searcher: Searcher,
  extracted: ExtractedDeal[],
  allowedUrls: Set<string>,
  existingRows: DealRow[],
  limit: number,
  onProgress?: (percent: number) => void,
): Promise<OfficialResolution> {
  const tasks: OfficialTask[] = [];
  // Cluster by the duplicate predicate, not raw name similarity: distinct
  // sub-offers on one hub page must not share one verification search or
  // inherit each other's claim link.
  const findTask = (features: DealFeatures): OfficialTask | null => {
    let best: OfficialTask | null = null;
    let bestScore = -1;
    for (const task of tasks) {
      if (!isDuplicateDeal(features, task.features)) continue;
      const score = duplicateScore(features, task.features);
      if (score > bestScore) {
        best = task;
        bestScore = score;
      }
    }
    return best;
  };
  const validClaimOf = (url: string | null): string | null =>
    url && !isNonOfficialUrl(url) && !isArticleLikeUrl(url) ? url : null;

  // Official links already verified on a duplicate card propagate to its
  // duplicates instead of searching again.
  const verifiedRows = existingRows
    .filter((row) => !row.isArchived && validClaimOf(row.claimUrl))
    .map((row) => ({
      row,
      features: dealFeatures({
        name: row.name,
        benefit: row.benefit,
        category: row.category,
        claimUrl: row.claimUrl,
      }),
    }));
  const propagateFromVerified = (features: DealFeatures): string | null => {
    let best: string | null = null;
    let bestScore = -1;
    for (const { row, features: rowFeatures } of verifiedRows) {
      if (!row.claimUrl || !isDuplicateDeal(features, rowFeatures)) continue;
      const score = duplicateScore(features, rowFeatures);
      if (score > bestScore) {
        best = row.claimUrl;
        bestScore = score;
      }
    }
    return best;
  };

  // Every active card without a verified official link gets resolved,
  // duplicates clustered into one search.
  for (const row of existingRows) {
    if (row.isArchived || validClaimOf(row.claimUrl)) continue;
    const features = dealFeatures({
      name: row.name,
      benefit: row.benefit,
      category: row.category,
      claimUrl: row.claimUrl,
    });
    const task = findTask(features);
    if (task) {
      task.existingIds.push(row.id);
      task.sourceUrls.push(row.sourceUrl);
    } else {
      tasks.push({
        name: row.name,
        benefit: row.benefit,
        category: row.category,
        features,
        grade: row.grade,
        deadlineMs: row.deadlineAt ? row.deadlineAt.getTime() : null,
        sourceUrl: row.sourceUrl,
        sourceUrls: [row.sourceUrl],
        existingIds: [row.id],
        extractedKeys: [],
        resolvedUrl: propagateFromVerified(features),
      });
    }
  }

  for (const item of extracted) {
    const extractedClaim =
      item.claim_url && allowedUrls.has(item.claim_url)
        ? validClaimOf(item.claim_url)
        : null;
    const features = dealFeatures({
      name: item.name,
      benefit: item.benefit,
      category: item.category,
      claimUrl: extractedClaim,
    });
    if (extractedClaim) {
      const task = findTask(features);
      if (task && !task.resolvedUrl) task.resolvedUrl = extractedClaim;
      continue;
    }
    const key = dedupeKey(item.name, item.benefit);
    const task = findTask(features);
    if (task) {
      task.extractedKeys.push(key);
      task.sourceUrls.push(item.source_url);
    } else {
      tasks.push({
        name: item.name,
        benefit: item.benefit,
        category: item.category,
        features,
        grade: item.grade,
        deadlineMs: item.deadline_iso ? Date.parse(item.deadline_iso) || null : null,
        sourceUrl: item.source_url,
        sourceUrls: [item.source_url],
        existingIds: [],
        extractedKeys: [key],
        resolvedUrl: propagateFromVerified(features),
      });
    }
  }

  const gradeRank = (g: string) => ["S", "A", "B", "C"].indexOf(g);
  const allUnresolved = tasks
    .filter((task) => !task.resolvedUrl)
    .sort((a, b) => {
      if (gradeRank(a.grade) !== gradeRank(b.grade))
        return gradeRank(a.grade) - gradeRank(b.grade);
      return (a.deadlineMs ?? Infinity) - (b.deadlineMs ?? Infinity);
    });
  const unresolved = allUnresolved.slice(0, limit);
  const debug: Record<string, unknown> = {
    tasks: tasks.length,
    unresolved: allUnresolved.length,
    processing: unresolved.length,
  };
  if (unresolved.length > 0) {
    // Generic searches rank aggregator blogs above official pages, so first
    // identify each product's official domain, then search inside it. The
    // domain only scopes the search; claim URLs still come verbatim from
    // search results and are judged by the pick step below.
    const domainByTask = new Map<OfficialTask, { domain: string; keywords: string }>();
    const domainBatches: OfficialTask[][] = [];
    for (let i = 0; i < unresolved.length; i += 12) {
      domainBatches.push(unresolved.slice(i, i + 12));
    }
    const domainErrors: string[] = [];
    // Verification progress by phase: identify official domains 0-20%,
    // search candidate pages 20-70%, pick claim pages 70-100%.
    onProgress?.(0);
    let domainBatchesDone = 0;
    await Promise.allSettled(
      domainBatches.map(async (batch) => {
        try {
        const payload = batch.map((task, index) => ({
          index,
          name: task.name,
          benefit: task.benefit,
          category: task.category,
        }));
        const proposed = await ctx.inference.complete(
          `为每项福利指出它所属产品/平台的官方域名，用于在官方站内搜索领取页。domain 只填域名本身（如 canva.com、cloud.tencent.com、store.steampowered.com、alipay.com），不要带 www.、路径或协议；支付宝AI福利社这类平台活动填平台官方域名；Steam 游戏填 store.steampowered.com，Epic 游戏填 store.epicgames.com。拿不准官方域名就填 null，不要猜仿冒域名。keywords 填在该官方站内搜索用的核心关键词，只留品牌+活动核心词 2-4 个词（如「AI福利社 智谱」「Conatus 免费」「TokenHub 体验包」），不要抄完整福利名，用产品本身的语言。\n\n条目：\n${JSON.stringify(payload)}`,
          {
            schema: z.object({
              results: z.array(
                z.object({
                  index: z.number().int(),
                  domain: z.string().max(80).nullable(),
                  keywords: z.string().max(80),
                }),
              ),
            }),
            timeout_secs: 120,
          },
        );
        for (const result of proposed.results) {
          const task = batch[result.index];
          if (!task || !result.domain) continue;
          const domain = result.domain.trim().toLowerCase().replace(/^www\./, "");
          if (
            /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) &&
            !isNonOfficialUrl(`https://${domain}/`)
          ) {
            domainByTask.set(task, { domain, keywords: result.keywords.trim() });
          }
        }
        } catch (e) {
          domainErrors.push(String(e).slice(0, 300));
        } finally {
          domainBatchesDone += 1;
          onProgress?.((domainBatchesDone / domainBatches.length) * 20);
        }
      }),
    );

    let candidateTasksDone = 0;
    const candidateLists = await mapLimit(unresolved, 5, async (task) => {
      const byUrl = new Map<string, SearchHit>();
      const addHit = (hit: SearchHit) => {
        if (!isNonOfficialUrl(hit.url) && !byUrl.has(hit.url)) {
          byUrl.set(hit.url, hit);
        }
      };
      const scoped = domainByTask.get(task);
      const queries = [
        ...(scoped
          ? [
              `${scoped.keywords || task.name} site:${scoped.domain}`,
              `${scoped.keywords || task.name} 官网`,
            ]
          : []),
        officialQuery(task),
      ];
      const hitsByQuery = await searcher.searchMany(queries, 6);
      for (const hits of hitsByQuery) {
        for (const hit of hits) {
          addHit(hit);
          // Official URLs quoted inside a snippet are candidates too.
          for (const match of hit.snippet.matchAll(
            /https?:\/\/[^\s)）】」"'<>]+/g,
          )) {
            addHit({
              title: hit.title,
              url: match[0].replace(/[.,，。;；]+$/, ""),
              source: hit.source,
              snippet: hit.snippet,
            });
          }
        }
      }
      for (const sourceUrl of task.sourceUrls) {
        if (!isNonOfficialUrl(sourceUrl)) {
          addHit({
            title: `${task.name}（来源页）`,
            url: sourceUrl,
            source: hostOf(sourceUrl),
            snippet: task.benefit,
          });
        }
      }
      const candidates = [...byUrl.values()];
      const onDomain = (hit: SearchHit) => {
        if (!scoped) return false;
        const host = hostOf(hit.url);
        return host != null && (host === scoped.domain || host.endsWith(`.${scoped.domain}`));
      };
      const isSource = (hit: SearchHit) => task.sourceUrls.includes(hit.url);
      candidates.sort(
        (a, b) =>
          Number(onDomain(b)) - Number(onDomain(a)) ||
          Number(isSource(b)) - Number(isSource(a)),
      );
      candidateTasksDone += 1;
      onProgress?.(20 + (candidateTasksDone / unresolved.length) * 50);
      return candidates.slice(0, 6);
    });

    debug.domainsProposed = domainByTask.size;
    debug.domainErrors = domainErrors;
    debug.candidateCounts = candidateLists.map((c) => c.length);
    debug.sampleCandidates = candidateLists.slice(0, 3).map((c) => c.map((h) => h.url));
    const withCandidates = unresolved
      .map((task, i) => ({ task, candidates: candidateLists[i] ?? [] }))
      .filter((entry) => entry.candidates.length > 0);

    const batches: (typeof withCandidates)[] = [];
    for (let i = 0; i < withCandidates.length; i += 8) {
      batches.push(withCandidates.slice(i, i + 8));
    }
    const pickErrors: string[] = [];
    const pickRaw: unknown[] = [];
    let pickBatchesDone = 0;
    if (batches.length === 0) onProgress?.(100);
    await Promise.allSettled(
      batches.map(async (batch) => {
        try {
        const payload = batch.map((entry, index) => ({
          index,
          name: entry.task.name,
          benefit: entry.task.benefit,
          category: entry.task.category,
          source_url: entry.task.sourceUrl,
          candidates: entry.candidates.map((c) => ({
            title: c.title,
            url: c.url,
            snippet: c.snippet.slice(0, 300),
          })),
        }));
        const picked = await ctx.inference.complete(
          `${OFFICIAL_PICK_RULES}\n\n条目：\n${JSON.stringify(payload)}`,
          {
            schema: z.object({
              results: z.array(
                z.object({
                  index: z.number().int(),
                  claim_url: z.string().max(600).nullable(),
                }),
              ),
            }),
            timeout_secs: 180,
          },
        );
        pickRaw.push(picked.results);
        for (const result of picked.results) {
          const entry = batch[result.index];
          if (!entry || !result.claim_url) continue;
          const allowed = new Set(entry.candidates.map((c) => c.url));
          if (
            allowed.has(result.claim_url) &&
            !isNonOfficialUrl(result.claim_url) &&
            !isArticleLikeUrl(result.claim_url)
          ) {
            entry.task.resolvedUrl = stripTrackingParams(result.claim_url);
          }
        }
        } catch (e) {
          pickErrors.push(String(e).slice(0, 300));
        } finally {
          pickBatchesDone += 1;
          onProgress?.(70 + (pickBatchesDone / batches.length) * 30);
        }
      }),
    );
    debug.pickErrors = pickErrors;
    debug.pickRaw = pickRaw;
    debug.withCandidates = withCandidates.length;
  }

  const byExtractedKey: Record<string, string> = {};
  const existingUpdates: { id: number; claimUrl: string }[] = [];
  for (const task of tasks) {
    if (!task.resolvedUrl) continue;
    for (const key of task.extractedKeys) byExtractedKey[key] = task.resolvedUrl;
    for (const id of task.existingIds) {
      existingUpdates.push({ id, claimUrl: task.resolvedUrl });
    }
  }
  const updatedIds = new Set(existingUpdates.map((u) => u.id));
  const clearClaimIds = existingRows
    .filter(
      (row) =>
        !row.isArchived &&
        row.claimUrl != null &&
        (isNonOfficialUrl(row.claimUrl) || isArticleLikeUrl(row.claimUrl)) &&
        !updatedIds.has(row.id),
    )
    .map((row) => row.id);
  return {
    byExtractedKey,
    existingUpdates,
    clearClaimIds,
    remainingClusters: allUnresolved.length - unresolved.length,
    debug,
  };
}

interface RefreshCounts {
  added: number;
  updated: number;
  archived: number;
  total: number;
  officialResolved: number;
  unverified: number;
  newDeals: { id: number; name: string }[];
}

// ---- Last search round record ----
// Persisted outcome of the latest refreshDeals round. The client renders
// this instead of its local mutation result: a round that finished and
// wrote data server-side (08:00 schedule, post-submit run, or a manual
// round whose response timed out on the way back) must replace any
// earlier failure notice with its summary, and only a round that truly
// failed shows the failure text.

const lastRunSchema = z.object({
  status: z.enum(["success", "failed"]),
  finishedAt: z.string(),
  added: z.number(),
  updated: z.number(),
  archived: z.number(),
  newDeals: z.array(z.object({ id: z.number(), name: z.string() })),
  searchProvider: z.enum(schema.SEARCH_PROVIDERS).nullable(),
  providerError: z.string().nullable(),
});
type LastRun = z.infer<typeof lastRunSchema>;

const newDealsJsonSchema = z.array(
  z.object({ id: z.number(), name: z.string() }),
);

async function loadLastRun(ctx: Ctx): Promise<LastRun | null> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.lastRefresh)
    .where(eq(schema.lastRefresh.id, 1));
  const row = rows[0];
  if (!row) return null;
  let newDeals: { id: number; name: string }[] = [];
  try {
    const parsed = newDealsJsonSchema.safeParse(JSON.parse(row.newDeals));
    if (parsed.success) newDeals = parsed.data;
  } catch {
    newDeals = [];
  }
  return {
    status: row.status,
    finishedAt: row.finishedAt.toISOString(),
    added: row.added,
    updated: row.updated,
    archived: row.archived,
    newDeals,
    searchProvider: row.searchProvider,
    providerError: row.providerError,
  };
}

async function recordLastRun(
  ctx: Ctx,
  run: Omit<LastRun, "finishedAt"> & { finishedAt: Date },
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const values = {
    id: 1,
    status: run.status,
    finishedAt: run.finishedAt,
    added: run.added,
    updated: run.updated,
    archived: run.archived,
    newDeals: JSON.stringify(run.newDeals.slice(0, 10)),
    searchProvider: run.searchProvider,
    providerError: run.providerError,
  };
  await db
    .insert(schema.lastRefresh)
    .values(values)
    .onConflictDoUpdate({
      target: schema.lastRefresh.id,
      set: {
        status: values.status,
        finishedAt: values.finishedAt,
        added: values.added,
        updated: values.updated,
        archived: values.archived,
        newDeals: values.newDeals,
        searchProvider: values.searchProvider,
        providerError: values.providerError,
      },
    });
}

async function saveDeals(
  ctx: Ctx,
  extracted: ExtractedDeal[],
  allowedUrls: Set<string>,
  official: OfficialResolution,
  onProgress?: (done: number, total: number) => void,
): Promise<RefreshCounts> {
  const db = ctx.db<typeof schema>();
  const now = new Date();

  // Backfill verified official links onto existing cards; strip any stored
  // claim link that points at a third-party page so it reads as unverified.
  for (const update of official.existingUpdates) {
    await db
      .update(schema.deals)
      .set({ claimUrl: update.claimUrl, verifiedAt: now })
      .where(eq(schema.deals.id, update.id));
  }
  for (const id of official.clearClaimIds) {
    await db
      .update(schema.deals)
      .set({ claimUrl: null })
      .where(eq(schema.deals.id, id));
  }

  const existing = await db.select().from(schema.deals);
  const preExistingIds = new Set(existing.map((row) => row.id));

  // "内容更新" counts cards whose substance actually changed this round
  // (official-link backfills included), not every card the extractor
  // re-found unchanged.
  const updatedIds = new Set<number>([
    ...official.existingUpdates.map((u) => u.id),
    ...official.clearClaimIds,
  ]);
  const newDeals: { id: number; name: string; grade: string }[] = [];

  const extractedClaimOf = (item: ExtractedDeal): string | null =>
    item.claim_url &&
    allowedUrls.has(item.claim_url) &&
    !isNonOfficialUrl(item.claim_url) &&
    !isArticleLikeUrl(item.claim_url)
      ? stripTrackingParams(item.claim_url)
      : null;
  const claimOf = (item: ExtractedDeal): string | null =>
    extractedClaimOf(item) ??
    official.byExtractedKey[dedupeKey(item.name, item.benefit)] ??
    null;

  // Dedupe within the round first: parallel extraction chunks each emit
  // their own reworded copy of the same offer, and exact-key dedupe let
  // every copy through. One keeper per duplicate cluster, inheriting the
  // cluster's claim link, deadline, and redemption codes.
  const gradeRankOf = (g: string) => ["S", "A", "B", "C"].indexOf(g);
  const usable = extracted.filter(
    (item) =>
      allowedUrls.has(item.source_url) && dedupeKey(item.name, item.benefit),
  );
  const usableFeatures = usable.map((item) =>
    dealFeatures({
      name: item.name,
      benefit: item.benefit,
      category: item.category,
      claimUrl: claimOf(item),
    }),
  );
  interface PreparedDeal {
    item: ExtractedDeal;
    claimUrl: string | null;
  }
  const prepared: PreparedDeal[] = [];
  for (const group of clusterDuplicates(usableFeatures)) {
    const members = group
      .map((i) => usable[i])
      .filter((item): item is ExtractedDeal => item != null);
    const keeper = [...members].sort(
      (a, b) =>
        Number(claimOf(b) != null) - Number(claimOf(a) != null) ||
        gradeRankOf(a.grade) - gradeRankOf(b.grade) ||
        b.benefit.length - a.benefit.length,
    )[0];
    if (!keeper) continue;
    const item: ExtractedDeal = { ...keeper };
    item.benefit = mergeBenefitCodes(
      keeper.benefit,
      members.map((m) => ({
        name: m.name,
        benefit: m.benefit,
        category: m.category,
        claimUrl: claimOf(m),
      })),
      keeper.category,
    );
    if (members.some((m) => m.is_permanent)) {
      item.is_permanent = true;
      item.deadline_iso = null;
    } else if (!item.deadline_iso) {
      item.deadline_iso =
        members
          .map((m) => m.deadline_iso)
          .filter((d): d is string => d != null)
          .sort()[0] ?? null;
    }
    item.conditions =
      [...members]
        .map((m) => m.conditions)
        .filter((c): c is string => c != null)
        .sort((a, b) => b.length - a.length)[0] ?? item.conditions;
    item.original_price ??=
      members.find((m) => m.original_price != null)?.original_price ?? null;
    item.region_limit ??=
      members.find((m) => m.region_limit != null)?.region_limit ?? null;
    const claimUrl =
      claimOf(keeper) ??
      members.map((m) => claimOf(m)).find((c) => c != null) ??
      null;
    prepared.push({ item, claimUrl });
  }

  // Match pool: existing cards plus cards inserted this round, so a
  // second copy of a just-inserted offer updates it instead of adding
  // another. A card may be matched more than once per round — blocking
  // re-matches was what turned reworded copies into new cards.
  interface PoolEntry {
    row: DealRow;
    features: DealFeatures;
  }
  const pool: PoolEntry[] = existing.map((row) => ({
    row,
    features: dealFeatures({
      name: row.name,
      benefit: row.benefit,
      category: row.category,
      claimUrl: row.claimUrl,
    }),
  }));

  let processed = 0;
  onProgress?.(0, prepared.length);
  for (const { item, claimUrl: preparedClaim } of prepared) {
    processed += 1;
    onProgress?.(processed, prepared.length);
    const key = dedupeKey(item.name, item.benefit);

    let deadline: Date | null = null;
    if (!item.is_permanent && item.deadline_iso) {
      const parsed = new Date(item.deadline_iso);
      if (!Number.isNaN(parsed.getTime())) deadline = parsed;
    }
    if (deadline && deadline.getTime() < now.getTime() - 60 * 60 * 1000) continue;

    const features = dealFeatures({
      name: item.name,
      benefit: item.benefit,
      category: item.category,
      claimUrl: preparedClaim,
    });
    let prevEntry: PoolEntry | undefined;
    let bestScore = -1;
    for (const entry of pool) {
      const score =
        entry.row.dedupeKey === key
          ? 10
          : isDuplicateDeal(features, entry.features)
            ? duplicateScore(features, entry.features)
            : -1;
      if (score > bestScore) {
        bestScore = score;
        prevEntry = entry;
      }
    }
    const prev = prevEntry?.row;

    const claimUrl =
      preparedClaim ??
      (prev?.claimUrl &&
      !isNonOfficialUrl(prev.claimUrl) &&
      !isArticleLikeUrl(prev.claimUrl)
        ? prev.claimUrl
        : null);

    // Extraction caps are generous so one long field cannot fail a whole
    // chunk; trim to display lengths here. benefit keeps room for a
    // livestream card listing several codes.
    const trimTo = (value: string | null, max: number): string | null =>
      value == null ? null : value.trim().slice(0, max) || null;
    const fields = {
      name: item.name.trim().slice(0, 120),
      benefit: item.benefit.trim().slice(0, 600),
      category: item.category,
      grade: item.grade,
      originalPrice: trimTo(item.original_price, 60),
      conditions: trimTo(item.conditions, 300),
      deadlineAt: deadline,
      isPermanent: item.is_permanent,
      claimUrl,
      sourceUrl: item.source_url,
      sourceName: trimTo(item.source_name, 80),
      needCard: item.need_card,
      needRealname: item.need_realname,
      autoRenew: item.auto_renew,
      regionLimit: trimTo(item.region_limit, 120),
      // A card the user ignored stays ignored when re-found; a card
      // archived only because it expired comes back with a new deadline.
      isArchived:
        prev != null &&
        prev.isArchived &&
        (prev.isPermanent ||
          prev.deadlineAt == null ||
          prev.deadlineAt >= now),
      lastSeenAt: now,
      verifiedAt: now,
    };

    if (prev) {
      // Source link/name churn between rounds is not a content update;
      // compare the substance the card actually shows.
      const changed =
        prev.name !== fields.name ||
        prev.benefit !== fields.benefit ||
        prev.category !== fields.category ||
        prev.grade !== fields.grade ||
        prev.originalPrice !== fields.originalPrice ||
        prev.conditions !== fields.conditions ||
        (prev.deadlineAt?.getTime() ?? null) !==
          (fields.deadlineAt?.getTime() ?? null) ||
        prev.isPermanent !== fields.isPermanent ||
        prev.claimUrl !== fields.claimUrl ||
        prev.needCard !== fields.needCard ||
        prev.needRealname !== fields.needRealname ||
        prev.autoRenew !== fields.autoRenew ||
        prev.regionLimit !== fields.regionLimit ||
        prev.isArchived !== fields.isArchived;
      await db.update(schema.deals).set(fields).where(eq(schema.deals.id, prev.id));
      if (changed) updatedIds.add(prev.id);
      if (prevEntry) {
        Object.assign(prevEntry.row, fields);
        prevEntry.features = dealFeatures({
          name: fields.name,
          benefit: fields.benefit,
          category: fields.category,
          claimUrl: fields.claimUrl,
        });
      }
    } else {
      const [inserted] = await db
        .insert(schema.deals)
        .values({
          ...fields,
          dedupeKey: key,
          isClaimed: false,
          claimedAt: null,
          isFavorite: false,
          firstSeenAt: now,
        })
        .returning({ id: schema.deals.id });
      if (inserted) {
        newDeals.push({ id: inserted.id, name: fields.name, grade: fields.grade });
        pool.push({
          row: {
            ...fields,
            id: inserted.id,
            dedupeKey: key,
            isClaimed: false,
            claimedAt: null,
            isFavorite: false,
            firstSeenAt: now,
          },
          features: dealFeatures({
            name: fields.name,
            benefit: fields.benefit,
            category: fields.category,
            claimUrl: fields.claimUrl,
          }),
        });
      }
    }
  }

  // Archive anything whose deadline has passed.
  const expired = await db
    .select({ id: schema.deals.id })
    .from(schema.deals)
    .where(
      and(
        eq(schema.deals.isArchived, false),
        eq(schema.deals.isPermanent, false),
        lt(schema.deals.deadlineAt, now),
      ),
    );
  for (const row of expired) {
    await db
      .update(schema.deals)
      .set({ isArchived: true })
      .where(eq(schema.deals.id, row.id));
  }

  // Safety net: merge any duplicates still in the table (copies from
  // earlier rounds, or matches the predicate only sees once claim links
  // land), then report counts against the merged table. A "new" card
  // that merged into a pre-existing keeper was not new after all.
  const merged = await mergeDuplicateDeals(ctx);
  const seenNew = new Set<number>();
  const finalNewDeals: { id: number; name: string; grade: string }[] = [];
  for (const deal of newDeals) {
    const keeperId = merged.idMap.get(deal.id) ?? deal.id;
    if (preExistingIds.has(keeperId) || seenNew.has(keeperId)) continue;
    seenNew.add(keeperId);
    finalNewDeals.push({ ...deal, id: keeperId });
  }
  const finalUpdated = new Set(
    [...updatedIds].map((id) => merged.idMap.get(id) ?? id),
  );

  const all = await db
    .select({
      id: schema.deals.id,
      claimUrl: schema.deals.claimUrl,
      isArchived: schema.deals.isArchived,
    })
    .from(schema.deals);
  finalNewDeals.sort(
    (a, b) =>
      gradeRankOf(a.grade) - gradeRankOf(b.grade) ||
      a.name.localeCompare(b.name),
  );
  return {
    added: finalNewDeals.length,
    updated: finalUpdated.size,
    archived: expired.length,
    total: all.length,
    officialResolved: official.existingUpdates.length,
    unverified: all.filter((row) => !row.isArchived && !row.claimUrl).length,
    newDeals: finalNewDeals.map(({ id, name }) => ({ id, name })),
  };
}

// Merge duplicate cards already in the table into one keeper per offer,
// preserving claimed/favorite state, the verified official link, and
// every redemption code. Runs at the end of every refresh round, on
// owner page load (so pre-existing duplicates disappear immediately),
// and via the dedupeDeals action. Returns how many copies were removed
// and where each removed id landed.
async function mergeDuplicateDeals(
  ctx: Ctx,
): Promise<{ removed: number; idMap: Map<number, number> }> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.deals);
  const features = rows.map((row) =>
    dealFeatures({
      name: row.name,
      benefit: row.benefit,
      category: row.category,
      claimUrl: row.claimUrl,
    }),
  );
  const now = new Date();
  const gradeRank = (g: string) => ["S", "A", "B", "C"].indexOf(g);
  const isExpiredRow = (row: DealRow) =>
    !row.isPermanent && row.deadlineAt != null && row.deadlineAt < now;
  const validClaim = (row: DealRow) =>
    row.claimUrl != null &&
    !isNonOfficialUrl(row.claimUrl) &&
    !isArticleLikeUrl(row.claimUrl);
  const triState = (values: (boolean | null)[]): boolean | null =>
    values.some((v) => v === true)
      ? true
      : values.some((v) => v === false)
        ? false
        : null;

  const idMap = new Map<number, number>();
  let removed = 0;
  for (const group of clusterDuplicates(features)) {
    if (group.length < 2) continue;
    const members = group
      .map((i) => rows[i])
      .filter((row): row is DealRow => row != null);
    if (members.length < 2) continue;
    // A copy the user ignored （归档且未过期） wins over active copies so
    // the offer stays ignored, unless an active copy is claimed/favorite.
    const userIgnored = members.filter(
      (row) => row.isArchived && !isExpiredRow(row),
    );
    const activeValued = members.filter(
      (row) => !row.isArchived && (row.isClaimed || row.isFavorite),
    );
    let pool = members;
    if (userIgnored.length > 0 && activeValued.length === 0) {
      pool = userIgnored;
    } else if (members.some((row) => !row.isArchived)) {
      pool = members.filter((row) => !row.isArchived);
    }
    const keeper = [...pool].sort(
      (a, b) =>
        Number(b.isClaimed || b.isFavorite) -
          Number(a.isClaimed || a.isFavorite) ||
        Number(validClaim(b)) - Number(validClaim(a)) ||
        gradeRank(a.grade) - gradeRank(b.grade) ||
        b.benefit.length - a.benefit.length ||
        a.firstSeenAt.getTime() - b.firstSeenAt.getTime(),
    )[0];
    if (!keeper) continue;

    const longestBenefit = [...members].sort(
      (a, b) => b.benefit.length - a.benefit.length,
    )[0];
    const benefit = mergeBenefitCodes(
      longestBenefit?.benefit ?? keeper.benefit,
      members.map((row) => ({
        name: row.name,
        benefit: row.benefit,
        category: row.category,
        claimUrl: row.claimUrl,
      })),
      keeper.category,
    );
    const claimUrl =
      [keeper, ...members].find((row) => validClaim(row))?.claimUrl ??
      keeper.claimUrl;
    const isPermanent = members.some((row) => row.isPermanent);
    const deadlines = members
      .map((row) => row.deadlineAt)
      .filter((d): d is Date => d != null)
      .sort((a, b) => a.getTime() - b.getTime());
    const deadlineAt = isPermanent
      ? null
      : (deadlines.find((d) => d >= now) ??
        deadlines[deadlines.length - 1] ??
        null);
    const conditions =
      [...members]
        .map((row) => row.conditions)
        .filter((c): c is string => c != null)
        .sort((a, b) => b.length - a.length)[0] ?? null;
    const firstNonNull = <T,>(pick: (row: DealRow) => T | null): T | null => {
      for (const row of [keeper, ...members]) {
        const value = pick(row);
        if (value != null) return value;
      }
      return null;
    };
    const claimedAts = members
      .map((row) => row.claimedAt)
      .filter((d): d is Date => d != null)
      .sort((a, b) => a.getTime() - b.getTime());
    const grade = [...members].sort(
      (a, b) => gradeRank(a.grade) - gradeRank(b.grade),
    )[0]?.grade;

    for (const row of members) {
      if (row.id === keeper.id) continue;
      await db.delete(schema.deals).where(eq(schema.deals.id, row.id));
      idMap.set(row.id, keeper.id);
      removed += 1;
    }
    await db
      .update(schema.deals)
      .set({
        benefit,
        grade: grade ?? keeper.grade,
        originalPrice: firstNonNull((row) => row.originalPrice),
        conditions,
        deadlineAt,
        isPermanent,
        claimUrl,
        needCard: triState(members.map((row) => row.needCard)),
        needRealname: triState(members.map((row) => row.needRealname)),
        autoRenew: triState(members.map((row) => row.autoRenew)),
        regionLimit: firstNonNull((row) => row.regionLimit),
        isClaimed: members.some((row) => row.isClaimed),
        claimedAt: claimedAts[0] ?? keeper.claimedAt,
        isFavorite: members.some((row) => row.isFavorite),
        isArchived:
          keeper.isArchived ||
          (!isPermanent && deadlineAt != null && deadlineAt < now),
        firstSeenAt: new Date(
          Math.min(...members.map((row) => row.firstSeenAt.getTime())),
        ),
        lastSeenAt: new Date(
          Math.max(...members.map((row) => row.lastSeenAt.getTime())),
        ),
        verifiedAt: new Date(
          Math.max(...members.map((row) => row.verifiedAt.getTime())),
        ),
      })
      .where(eq(schema.deals.id, keeper.id));
  }
  return { removed, idMap };
}

// ---- Live round progress ----
// The running round reports real completion (queries finished, extraction
// chunks finished, items written, verification batches finished) into a
// singleton row the page polls. A heartbeat rewrites the current state
// every 15s so a long silent stage (one slow extraction chunk) is not
// mistaken for a dead round; the page hides the bar if updates stop.

const progressSchema = z.object({
  active: z.boolean(),
  stage: z.enum(schema.REFRESH_STAGES),
  done: z.number(),
  total: z.number(),
  percent: z.number(),
  startedAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
type ProgressState = z.infer<typeof progressSchema>;

const STAGE_RANK: Record<schema.RefreshStage, number> = {
  searching: 0,
  extracting: 1,
  writing: 2,
  verifying: 3,
};

interface ProgressReporter {
  report(
    stage: schema.RefreshStage,
    done: number,
    total: number,
    percent: number,
  ): void;
  clear(): Promise<void>;
}

function createProgressReporter(ctx: Ctx): ProgressReporter {
  const startedAt = new Date();
  let current: {
    stage: schema.RefreshStage;
    done: number;
    total: number;
    percent: number;
  } | null = null;
  let cleared = false;

  const write = async (active: boolean) => {
    if (!current) return;
    const db = ctx.db<typeof schema>();
    const values = {
      id: 1,
      active,
      stage: current.stage,
      done: Math.round(current.done),
      total: Math.round(current.total),
      percent: Math.max(0, Math.min(100, Math.round(current.percent))),
      startedAt,
      updatedAt: new Date(),
    };
    await db
      .insert(schema.refreshProgress)
      .values(values)
      .onConflictDoUpdate({
        target: schema.refreshProgress.id,
        set: {
          active: values.active,
          stage: values.stage,
          done: values.done,
          total: values.total,
          percent: values.percent,
          startedAt: values.startedAt,
          updatedAt: values.updatedAt,
        },
      });
  };

  const heartbeat = setInterval(() => {
    if (!cleared && current) void write(true).catch(() => {});
  }, 15_000);

  return {
    report(stage, done, total, percent) {
      if (cleared) return;
      // Concurrent completions can report out of order; never go backwards.
      if (
        current &&
        (STAGE_RANK[stage] < STAGE_RANK[current.stage] ||
          (stage === current.stage && percent < current.percent))
      ) {
        return;
      }
      current = { stage, done, total, percent };
      void write(true).catch(() => {});
    },
    async clear() {
      cleared = true;
      clearInterval(heartbeat);
      if (current) await write(false).catch(() => {});
    },
  };
}

async function loadProgress(ctx: Ctx): Promise<ProgressState> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.refreshProgress)
    .where(eq(schema.refreshProgress.id, 1));
  const row = rows[0];
  if (!row) {
    return {
      active: false,
      stage: "searching",
      done: 0,
      total: 0,
      percent: 0,
      startedAt: null,
      updatedAt: null,
    };
  }
  return {
    active: row.active,
    stage: row.stage,
    done: row.done,
    total: row.total,
    percent: row.percent,
    startedAt: row.startedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export const Actions = {
  listDeals: defineAction({
    description:
      "列出羊毛情报局全部福利（含已领取、收藏、归档状态）、上次搜索状态，以及最近一轮搜索的总结（完成时间、新增/更新/归档条数、新增福利标题；失败时为失败记录）。",
    request: z.object({}),
    response: z.object({
      deals: z.array(dealSchema),
      status: refreshStatusSchema,
      lastRun: lastRunSchema.nullable(),
    }),
    async handler(ctx) {
      // Owner load merges any duplicate cards left from earlier rounds so
      // the list is clean immediately, not only after the next search.
      // No-op once merged; guests stay read-only.
      if (ctx.viewer?.isOwner === true) {
        await mergeDuplicateDeals(ctx).catch(() => {});
      }
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.deals)
        .orderBy(desc(schema.deals.firstSeenAt));
      return {
        deals: rows.map(toDeal),
        status: await refreshStatus(ctx, REFRESH_KEY),
        lastRun: await loadLastRun(ctx),
      };
    },
  }),

  refreshDeals: defineAction({
    description:
      "立即全网搜索过去24小时新增及仍有效的免费福利（中英日三语，含 X、小红书、Reddit、GitHub、LINUX DO、V2EX 与官方页；搜索走设置里选定的服务商 Keenable/Exa/内置，未配 key 或服务商连不上时自动用内置搜索并在结果里说明），去重分级后更新情报局并归档过期福利。",
    request: z.object({}),
    response: z.object({
      status: refreshStatusSchema,
      added: z.number(),
      updated: z.number(),
      archived: z.number(),
      total: z.number(),
      officialResolved: z.number(),
      unverified: z.number(),
      newDeals: z.array(z.object({ id: z.number(), name: z.string() })),
      searchProvider: z.enum(schema.SEARCH_PROVIDERS),
      providerError: z.string().nullable(),
      lastRun: lastRunSchema.nullable(),
    }),
    async handler(ctx) {
      assertOwner(ctx, "只有空间主人能触发搜索，避免消耗已配置的搜索额度。");
      let counts: RefreshCounts = {
        added: 0,
        updated: 0,
        archived: 0,
        total: 0,
        officialResolved: 0,
        unverified: 0,
        newDeals: [],
      };
      let searchProvider: SearchProvider = "builtin";
      let providerError: string | null = null;
      // Set once this round's data and summary are written; a failure
      // after that point must not overwrite the success record.
      let savedSummary = false;
      const progress = createProgressReporter(ctx);
      let status: RefreshStatus;
      try {
        status = await refreshData(ctx, REFRESH_KEY, {
        label: "福利情报",
        timeoutMs: 300_000,
        isEmpty: (data: {
          deals: ExtractedDeal[];
          official: OfficialResolution;
        }) =>
          data.deals.length === 0 &&
          data.official.existingUpdates.length === 0 &&
          data.official.clearClaimIds.length === 0,
        fetch: async () => {
          // Real progress: queries finished 0-45%, extraction chunks
          // finished 45-90%, items written 90-100% (in save below).
          const totalQueries = buildQueries().length;
          let queriesDone = 0;
          progress.report("searching", 0, totalQueries, 0);
          const searcher = createSearcher(
            ctx,
            await loadSearchSettings(ctx),
            () => {
              queriesDone = Math.min(totalQueries, queriesDone + 1);
              progress.report(
                "searching",
                queriesDone,
                totalQueries,
                (queriesDone / totalQueries) * 45,
              );
            },
          );
          const hits = await searchAll(searcher);
          searchProvider = searcher.providerUsed();
          providerError = searcher.providerError();
          if (hits.length === 0) throw new Error("搜索没有返回结果");
          const deals = await extractDeals(ctx, hits, (done, total) => {
            progress.report(
              "extracting",
              done,
              total,
              total > 0 ? 45 + (done / total) * 45 : 90,
            );
          });
          const allowedUrls = new Set(hits.map((h) => h.url));
          for (const hit of hits) {
            for (const match of `${hit.title} ${hit.snippet}`.matchAll(
              /https?:\/\/[^\s)）】」"'<>]+/g,
            )) {
              allowedUrls.add(match[0].replace(/[.,，。;；]+$/, ""));
            }
          }
          const db = ctx.db<typeof schema>();
          const existingRows = await db.select().from(schema.deals);
          // Propagation only here (limit 0): verified links spread to
          // duplicates and third-party claim links are cleared. The
          // search-and-verify pass runs as its own action so neither
          // step blows the action deadline.
          const official = await resolveOfficialLinks(
            ctx,
            searcher,
            deals,
            allowedUrls,
            existingRows,
            0,
          );
          return { deals, allowedUrls, official };
        },
        save: async (data) => {
          counts = await saveDeals(
            ctx,
            data.deals,
            data.allowedUrls,
            data.official,
            (done, total) => {
              progress.report(
                "writing",
                done,
                total,
                total > 0 ? 90 + (done / total) * 10 : 100,
              );
            },
          );
          // The round finished and wrote data: persist its summary so
          // the page shows it (and drops any earlier failure notice)
          // until the next round replaces it.
          await recordLastRun(ctx, {
            status: "success",
            finishedAt: new Date(),
            added: counts.added,
            updated: counts.updated,
            archived: counts.archived,
            newDeals: counts.newDeals,
            searchProvider,
            providerError,
          });
          savedSummary = true;
        },
        });
      } catch (e) {
        if (!savedSummary) {
          await recordLastRun(ctx, {
            status: "failed",
            finishedAt: new Date(),
            added: 0,
            updated: 0,
            archived: 0,
            newDeals: [],
            searchProvider,
            providerError,
          }).catch(() => {});
        }
        ctx.invalidateQueries();
        throw e;
      } finally {
        await progress.clear();
      }
      ctx.invalidateQueries();
      return {
        status,
        ...counts,
        searchProvider,
        providerError,
        lastRun: await loadLastRun(ctx),
      };
    },
  }),

  resolveOfficialLinks: defineAction({
    description:
      "为还没有官方领取入口的福利卡片逐条搜索并核实官方活动/领取页，补全官方链接；找不到的保持未核实标记。返回本轮补全数、仍未核实卡片数和待处理批次数。",
    request: z.object({
      limit: z.number().int().min(1).max(100).default(80),
    }),
    response: z.object({
      resolved: z.number(),
      unverified: z.number(),
      remaining: z.number(),
      searchProvider: z.enum(schema.SEARCH_PROVIDERS),
      providerError: z.string().nullable(),
    }),
    async handler(ctx, args) {
      assertOwner(ctx, "只有空间主人能触发搜索，避免消耗已配置的搜索额度。");
      const progress = createProgressReporter(ctx);
      try {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.deals);
      const searcher = createSearcher(ctx, await loadSearchSettings(ctx));
      const official = await resolveOfficialLinks(
        ctx,
        searcher,
        [],
        new Set<string>(),
        rows,
        args.limit,
        (percent) => progress.report("verifying", percent, 100, percent),
      );
      const now = new Date();
      for (const update of official.existingUpdates) {
        await db
          .update(schema.deals)
          .set({ claimUrl: update.claimUrl, verifiedAt: now })
          .where(eq(schema.deals.id, update.id));
      }
      for (const id of official.clearClaimIds) {
        await db
          .update(schema.deals)
          .set({ claimUrl: null })
          .where(eq(schema.deals.id, id));
      }
      const all = await db
        .select({
          claimUrl: schema.deals.claimUrl,
          isArchived: schema.deals.isArchived,
        })
        .from(schema.deals);
      ctx.invalidateQueries();
      return {
        resolved: official.existingUpdates.length,
        unverified: all.filter((row) => !row.isArchived && !row.claimUrl)
          .length,
        remaining: official.remainingClusters,
        searchProvider: searcher.providerUsed(),
        providerError: searcher.providerError(),
      };
      } finally {
        await progress.clear();
      }
    },
  }),

  getRefreshProgress: defineAction({
    description:
      "读取正在运行的搜索轮次的实时进度（阶段、已完成/总条数、百分比）；没有轮次在跑时 active 为 false。页面靠它显示进度条。",
    request: z.object({}),
    response: progressSchema,
    async handler(ctx) {
      return loadProgress(ctx);
    },
  }),

  getSearchSettings: defineAction({
    description:
      "读取搜索服务商设置：当前选定的服务商（Keenable/Exa/内置搜索）、实际生效的服务商（未配 key 时为内置搜索），以及各服务商 key 是否已保存（只回掩码尾号，绝不回 key 本身）。",
    request: z.object({}),
    response: z.object({
      provider: z.enum(schema.SEARCH_PROVIDERS),
      effectiveProvider: z.enum(schema.SEARCH_PROVIDERS),
      keenableKeyHint: z.string().nullable(),
      exaKeyHint: z.string().nullable(),
      canConfigure: z.boolean(),
    }),
    async handler(ctx) {
      const settings = await loadSearchSettings(ctx);
      const canConfigure = ctx.viewer?.isOwner === true;
      return {
        provider: settings.provider,
        effectiveProvider: effectiveProvider(settings),
        keenableKeyHint: canConfigure ? keyHint(settings.keenableKey) : null,
        exaKeyHint: canConfigure ? keyHint(settings.exaKey) : null,
        canConfigure,
      };
    },
  }),

  saveSearchSettings: defineAction({
    description:
      "保存搜索服务商设置（仅空间主人）：选定 Keenable/Exa/内置搜索，并可为选定的服务商填入或清除自己的 API key。key 只存在服务端设置里，不进代码仓库；apiKey 留空表示不改已存的 key，clearKey=true 表示清除。",
    request: z.object({
      provider: z.enum(schema.SEARCH_PROVIDERS),
      apiKey: z.string().trim().max(200).optional(),
      clearKey: z.boolean().default(false),
    }),
    response: z.object({
      provider: z.enum(schema.SEARCH_PROVIDERS),
      effectiveProvider: z.enum(schema.SEARCH_PROVIDERS),
      keenableKeyHint: z.string().nullable(),
      exaKeyHint: z.string().nullable(),
    }),
    async handler(ctx, args) {
      assertOwner(ctx, "只有空间主人能配置搜索服务商和 key。");
      const current = await loadSearchSettings(ctx);
      const next: SearchSettings = { ...current, provider: args.provider };
      if (args.provider !== "builtin") {
        const field = args.provider === "keenable" ? "keenableKey" : "exaKey";
        if (args.clearKey) {
          next[field] = null;
        } else if (args.apiKey) {
          // Store only the bare key token, even if the paste carried a
          // label ("Keenable：keen_…"), quotes or whitespace.
          const cleanKey = normalizeApiKey(args.provider, args.apiKey);
          if (cleanKey.length < 8) {
            throw new Error("这个 key 太短了，检查一下是不是复制全了。");
          }
          if (!isHeaderSafeKey(cleanKey)) {
            throw new Error(
              "这个 key 里混了中文标点或其它字符，没法用。请只粘贴纯 key 本身（不要带「Keenable：」这类标签）。",
            );
          }
          next[field] = cleanKey;
        }
      }
      const db = ctx.db<typeof schema>();
      const values = {
        id: 1,
        provider: next.provider,
        keenableKey: next.keenableKey,
        exaKey: next.exaKey,
        updatedAt: new Date(),
      };
      await db
        .insert(schema.searchSettings)
        .values(values)
        .onConflictDoUpdate({
          target: schema.searchSettings.id,
          set: {
            provider: values.provider,
            keenableKey: values.keenableKey,
            exaKey: values.exaKey,
            updatedAt: values.updatedAt,
          },
        });
      ctx.invalidateQueries();
      return {
        provider: next.provider,
        effectiveProvider: effectiveProvider(next),
        keenableKeyHint: keyHint(next.keenableKey),
        exaKeyHint: keyHint(next.exaKey),
      };
    },
  }),

  testSearchConnection: defineAction({
    description:
      "测试搜索服务商连接（仅空间主人）：用填入的 key（或已保存的 key）向选定服务商发起一次真实搜索，返回是否连通、返回条数和耗时；内置搜索则试搜一次。Keenable/Exa 测试会按其计费消耗一次搜索额度。",
    request: z.object({
      provider: z.enum(schema.SEARCH_PROVIDERS),
      apiKey: z.string().trim().max(200).optional(),
    }),
    response: z.object({
      ok: z.boolean(),
      message: z.string(),
      resultCount: z.number(),
      latencyMs: z.number(),
    }),
    async handler(ctx, args) {
      assertOwner(ctx, "只有空间主人能测试搜索服务商连接。");
      const label = PROVIDER_LABELS[args.provider];
      const started = Date.now();
      try {
        let hits: SearchHit[];
        if (args.provider === "builtin") {
          const result = await ctx.tool.web_search("免费 AI 会员 限时领取");
          hits = parseSearchHits(result.content, 3);
        } else {
          const settings = await loadSearchSettings(ctx);
          const apiKey = args.apiKey || keyFor(settings, args.provider);
          if (!apiKey) {
            return {
              ok: false,
              message: `还没填 ${label} 的 key，先填上再测试；没填 key 时搜索会自动用内置搜索。`,
              resultCount: 0,
              latencyMs: Date.now() - started,
            };
          }
          hits = await providerSearch(
            args.provider,
            apiKey,
            "免费 AI 会员 限时领取",
            3,
          );
        }
        return {
          ok: true,
          message: `${label} 连接正常，试搜返回 ${hits.length} 条结果。`,
          resultCount: hits.length,
          latencyMs: Date.now() - started,
        };
      } catch (e) {
        return {
          ok: false,
          message:
            e instanceof Error
              ? e.message
              : `${label} 连接失败，稍后再试。`,
          resultCount: 0,
          latencyMs: Date.now() - started,
        };
      }
    },
  }),

  toggleClaimed: defineAction({
    description: "标记或取消标记一条福利为已领取。",
    request: z.object({ id: z.number().int(), claimed: z.boolean() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.deals)
        .set({
          isClaimed: args.claimed,
          claimedAt: args.claimed ? new Date() : null,
        })
        .where(eq(schema.deals.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  toggleFavorite: defineAction({
    description: "收藏或取消收藏一条福利。",
    request: z.object({ id: z.number().int(), favorite: z.boolean() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.deals)
        .set({ isFavorite: args.favorite })
        .where(eq(schema.deals.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setArchived: defineAction({
    description: "归档（忽略）或恢复一条福利。",
    request: z.object({ id: z.number().int(), archived: z.boolean() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.deals)
        .set({ isArchived: args.archived })
        .where(eq(schema.deals.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addDeal: defineAction({
    description: "手动添加一条福利到情报局。",
    request: z.object({
      name: z.string().trim().min(1).max(120),
      benefit: z.string().trim().min(1).max(300),
      category: z.enum(schema.CATEGORIES),
      grade: z.enum(schema.GRADES),
      originalPrice: z.string().trim().max(60).optional(),
      conditions: z.string().trim().max(300).optional(),
      deadlineAt: z.string().max(40).nullable().optional(),
      isPermanent: z.boolean().default(false),
      claimUrl: z.string().trim().url().max(600),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      let deadline: Date | null = null;
      if (!args.isPermanent && args.deadlineAt) {
        const parsed = new Date(args.deadlineAt);
        if (!Number.isNaN(parsed.getTime())) deadline = parsed;
      }
      const key = dedupeKey(args.name, args.benefit);
      // Manual adds dedupe against existing cards too: re-adding the
      // same offer refreshes its card instead of creating a copy.
      const existingRows = await db.select().from(schema.deals);
      const features = dealFeatures({
        name: args.name,
        benefit: args.benefit,
        category: args.category,
        claimUrl: args.claimUrl,
      });
      const duplicate = existingRows.find(
        (row) =>
          row.dedupeKey === key ||
          isDuplicateDeal(
            features,
            dealFeatures({
              name: row.name,
              benefit: row.benefit,
              category: row.category,
              claimUrl: row.claimUrl,
            }),
          ),
      );
      if (duplicate) {
        await db
          .update(schema.deals)
          .set({ lastSeenAt: now, isArchived: false })
          .where(eq(schema.deals.id, duplicate.id));
        ctx.invalidateQueries();
        return { id: duplicate.id };
      }
      const [inserted] = await db
        .insert(schema.deals)
        .values({
          dedupeKey: key,
          name: args.name,
          benefit: args.benefit,
          category: args.category,
          grade: args.grade,
          originalPrice: args.originalPrice || null,
          conditions: args.conditions || null,
          deadlineAt: deadline,
          isPermanent: args.isPermanent,
          claimUrl: args.claimUrl,
          sourceUrl: args.claimUrl,
          sourceName: "手动添加",
          needCard: null,
          needRealname: null,
          autoRenew: null,
          regionLimit: null,
          isClaimed: false,
          claimedAt: null,
          isFavorite: false,
          isArchived: false,
          firstSeenAt: now,
          lastSeenAt: now,
          verifiedAt: now,
        })
        .onConflictDoUpdate({
          target: schema.deals.dedupeKey,
          set: { lastSeenAt: now, isArchived: false },
        })
        .returning({ id: schema.deals.id });
      ctx.invalidateQueries();
      return { id: inserted?.id ?? 0 };
    },
  }),

  deleteDeal: defineAction({
    description: "删除一条福利记录。",
    request: z.object({ id: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.deals).where(eq(schema.deals.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  dedupeDeals: defineAction({
    description:
      "合并羊毛情报局里的重复福利卡片：同一福利的多个副本合并成一张（保留已领取/收藏状态、官方入口和全部兑换码），删除多余副本。返回删除的重复卡片数和合并后的总条数。",
    request: z.object({}),
    response: z.object({ removed: z.number(), total: z.number() }),
    async handler(ctx) {
      assertOwner(ctx, "只有空间主人能合并重复卡片。");
      const { removed } = await mergeDuplicateDeals(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db.select({ id: schema.deals.id }).from(schema.deals);
      ctx.invalidateQueries();
      return { removed, total: rows.length };
    },
  }),
} satisfies ActionsModule;
