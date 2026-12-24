import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshStatusLine, SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import {
  Archive,
  ArchiveRestore,
  BadgeCheck,
  Check,
  ChevronDown,
  Clock,
  ExternalLink,
  Flame,
  Globe,
  Infinity as InfinityIcon,
  KeyRound,
  Loader2,
  Moon,
  Plus,
  Radar,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Sun,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import {
  STRINGS,
  getStrings,
  initialLang,
  translateServerMessage,
  type Lang,
  type Strings,
} from "./i18n";

const FIELDS = actionFields<typeof Actions>();

type Deal = ApiResponse<typeof api, "listDeals">["deals"][number];
type LastRun = NonNullable<ApiResponse<typeof api, "listDeals">["lastRun"]>;
type RefreshProgress = ApiResponse<typeof api, "getRefreshProgress">;
type Category = Deal["category"];
type Grade = Deal["grade"];
type SearchSettings = ApiResponse<typeof api, "getSearchSettings">;
type SearchProvider = SearchSettings["provider"];

const CATEGORIES: Category[] = [
  "ai_member",
  "api_token",
  "server_cloud",
  "domain_hosting",
  "software_license",
  "platform_member",
  "game",
  "hidden_deal",
  "preview_code",
];
const GRADES: Grade[] = ["S", "A", "B", "C"];

type Zone = "today" | "hot" | "expiring" | "permanent" | "claimed" | "favorite" | "archived";
const ZONES: { key: Zone; icon: LucideIcon }[] = [
  { key: "today", icon: Sparkles },
  { key: "hot", icon: Flame },
  { key: "expiring", icon: Clock },
  { key: "permanent", icon: InfinityIcon },
  { key: "claimed", icon: Check },
  { key: "favorite", icon: Star },
  { key: "archived", icon: Archive },
];

// 悬浮栏两端的信号波纹小装饰：橙点 + 两道淡弧，右端镜像
function DockOrnament({ flip = false }: { flip?: boolean }) {
  return (
    <svg
      width="14"
      height="18"
      viewBox="0 0 14 18"
      fill="none"
      aria-hidden
      className={`shrink-0 ${flip ? "-scale-x-100" : ""}`}
    >
      <circle cx="2.5" cy="9" r="1.8" fill="var(--accent)" />
      <path
        d="M6 5.5a5 5 0 0 1 0 7"
        stroke="var(--glass-decor)"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="M9.5 3a8.6 8.6 0 0 1 0 12"
        stroke="var(--glass-decor)"
        strokeWidth="1.4"
        strokeLinecap="round"
        opacity="0.55"
      />
    </svg>
  );
}

function shanghaiDate(iso: string | Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(typeof iso === "string" ? new Date(iso) : iso);
}

function formatDeadline(iso: string, lang: Lang): string {
  return new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en-US", {
    timeZone: "Asia/Shanghai",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

function formatSummaryTime(iso: string, lang: Lang): string {
  return new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en-US", {
    timeZone: "Asia/Shanghai",
    month: lang === "zh" ? "long" : "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

function countdownText(
  deal: Deal,
  now: number,
  t: Strings,
): { text: string; tone: "red" | "orange" | "green" | "dim" } {
  if (deal.isPermanent) return { text: t.cdPermanent, tone: "green" };
  if (!deal.deadlineAt) return { text: t.cdUnknown, tone: "dim" };
  const ms = new Date(deal.deadlineAt).getTime() - now;
  if (ms <= 0) return { text: t.cdEnded, tone: "red" };
  const mins = Math.floor(ms / 60000);
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  const text = days > 0 ? t.cdDays(days, hours) : hours > 0 ? t.cdHours(hours, m) : t.cdMins(m);
  return { text, tone: ms < 24 * 3600e3 ? "red" : ms < 72 * 3600e3 ? "orange" : "dim" };
}

function inZone(deal: Deal, zone: Zone, now: number): boolean {
  const active = !deal.isArchived;
  switch (zone) {
    case "today":
      return active && shanghaiDate(deal.firstSeenAt) === shanghaiDate(new Date(now));
    case "hot":
      return active && (deal.grade === "S" || deal.grade === "A");
    case "expiring":
      return (
        active &&
        !deal.isPermanent &&
        deal.deadlineAt != null &&
        new Date(deal.deadlineAt).getTime() > now &&
        new Date(deal.deadlineAt).getTime() - now <= 7 * 24 * 3600e3
      );
    case "permanent":
      return active && deal.isPermanent;
    case "claimed":
      return deal.isClaimed;
    case "favorite":
      return active && deal.isFavorite;
    case "archived":
      return deal.isArchived && !deal.isClaimed;
  }
}

const GRADE_STYLE: Record<Grade, string> = {
  S: "bg-[#b45309] text-white",
  A: "bg-[var(--accent)] text-[var(--on-accent)]",
  B: "bg-[#2563eb] text-white",
  C: "bg-[#64748b] text-white",
};

function RiskTag({
  text,
  value,
}: {
  text: { need: string; noNeed: string };
  value: boolean | null;
}) {
  // 只显示已确认的项；未公布的不占卡片空间。
  if (value == null) return null;
  const label = value ? text.need : text.noNeed;
  const cls = value
    ? "border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300"
    : "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300";
  return (
    <span className={`inline-block rounded-full border px-2 py-0.5 text-xs ${cls}`}>{label}</span>
  );
}

export function App() {
  const queryClient = useQueryClient();
  // 界面语言：记住的选择优先，没选过按浏览器语言（英文默认英文，否则中文）
  const [lang, setLang] = useState<Lang>(initialLang);
  const t = getStrings(lang);
  useEffect(() => {
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
    document.title = t.docTitle;
  }, [lang, t.docTitle]);
  const toggleLang = () => {
    const next: Lang = lang === "zh" ? "en" : "zh";
    setLang(next);
    try {
      localStorage.setItem("yangmao-lang", next);
    } catch {
      // 存不下就只在本次打开内生效
    }
  };
  const [zone, setZone] = useState<Zone>("today");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category | "all">("all");
  const [grade, setGrade] = useState<Grade | "all">("all");
  // 通知/toast 存成「按语言渲染」的函数，切换语言时已显示的提示也跟着变
  const [notice, setNotice] = useState<((t: Strings) => string) | null>(null);
  // 本轮总结/失败以服务端记录为准（listDeals.lastRun）；本地失败提示只在
  // 服务端没留下这一轮记录时兜底（如访客点了搜索），且会被更新的服务端
  // 记录自动盖掉，不会再出现成功轮次还挂着失败提示。
  const [refreshFailureAt, setRefreshFailureAt] = useState<number | null>(null);
  const [refreshPhase, setRefreshPhase] = useState<"searching" | "verifying">("searching");
  // 点本轮新增标题跳卡片：目标卡片置顶显示并短暂高亮
  const [focusDealId, setFocusDealId] = useState<number | null>(null);
  const [highlightDealId, setHighlightDealId] = useState<number | null>(null);
  const [jumpNonce, setJumpNonce] = useState(0);
  const highlightTimer = useRef<number | null>(null);
  const jumpToDeal = (id: number) => {
    setFocusDealId(id);
    setHighlightDealId(id);
    setJumpNonce((n) => n + 1);
    if (highlightTimer.current != null) window.clearTimeout(highlightTimer.current);
    highlightTimer.current = window.setTimeout(() => setHighlightDealId(null), 2600);
  };
  useEffect(() => {
    if (focusDealId == null || jumpNonce === 0) return;
    const el = document.getElementById(`deal-${focusDealId}`);
    el?.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
      block: "center",
    });
    // 只在点击标题时滚动，列表数据变化不重复滚
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpNonce]);
  const [showAdd, setShowAdd] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [showSearchSettings, setShowSearchSettings] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [toast, setToast] = useState<{
    id: number;
    text: (t: Strings) => string;
    leaving: boolean;
  } | null>(null);
  const toastTimers = useRef<number[]>([]);

  const showToast = (text: (t: Strings) => string) => {
    for (const t of toastTimers.current) window.clearTimeout(t);
    toastTimers.current = [];
    const id = Date.now();
    setToast({ id, text, leaving: false });
    toastTimers.current.push(
      window.setTimeout(() => {
        setToast((cur) => (cur && cur.id === id ? { ...cur, leaving: true } : cur));
      }, 2000),
      window.setTimeout(() => {
        setToast((cur) => (cur && cur.id === id ? null : cur));
      }, 2200),
    );
  };

  useEffect(() => {
    const timers = toastTimers.current;
    return () => {
      for (const t of timers) window.clearTimeout(t);
    };
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  // 浅/深主题：入口脚本已按「记住的选择 > 系统」写入 data-theme，这里只同步图标状态
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    document.documentElement.dataset.theme === "dark" ? "dark" : "light",
  );
  useEffect(() => {
    // 没手动切过时，系统切换深/浅色页面跟着切；手动切过后以记住的选择为准
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onSystemChange = (e: MediaQueryListEvent) => {
      let saved: string | null = null;
      try {
        saved = localStorage.getItem("yangmao-theme");
      } catch {
        saved = null;
      }
      if (saved === "light" || saved === "dark") return;
      const next = e.matches ? "dark" : "light";
      document.documentElement.dataset.theme = next;
      setTheme(next);
    };
    mq.addEventListener("change", onSystemChange);
    return () => mq.removeEventListener("change", onSystemChange);
  }, []);
  // 切换扩散圆：新主题底色的小圆从按钮位置用 transform scale 放大并淡出（250ms，
  // 与颜色过渡同步）；reduced-motion 时跳过扩散，只切主题
  const [themeRipple, setThemeRipple] = useState<{
    id: number;
    x: number;
    y: number;
    scale: number;
    color: string;
  } | null>(null);
  const themeTimers = useRef<number[]>([]);
  const toggleTheme = (e: ReactMouseEvent<HTMLButtonElement>) => {
    const next = theme === "dark" ? "light" : "dark";
    const root = document.documentElement;
    // 连点时清掉上一轮的收尾计时，避免旧计时提前撤掉这一轮的过渡/扩散圆
    for (const t of themeTimers.current) window.clearTimeout(t);
    themeTimers.current = [];
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      // 扩散圆基础直径 96px（半径 48px），放大到刚好够到最远的屏幕角
      const farthest = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y),
      );
      setThemeRipple({
        id: Date.now(),
        x,
        y,
        scale: (farthest / 48) * 1.05,
        color: next === "dark" ? "#0c1a30" : "#f7f4ee",
      });
      themeTimers.current.push(window.setTimeout(() => setThemeRipple(null), 280));
    }
    root.classList.add("theme-anim");
    root.dataset.theme = next;
    setTheme(next);
    try {
      localStorage.setItem("yangmao-theme", next);
    } catch {
      // 存不下就只在本次打开内生效
    }
    themeTimers.current.push(
      window.setTimeout(() => root.classList.remove("theme-anim"), 280),
    );
  };

  const dealsQuery = useQuery({
    queryKey: ["deals"],
    queryFn: () => api.listDeals({}),
  });
  const searchSettingsQuery = useQuery({
    queryKey: ["searchSettings"],
    queryFn: () => api.getSearchSettings({}),
  });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["deals"] });

  const refresh = useMutation({
    mutationFn: async () => {
      const searched = await api.refreshDeals({});
      let officialResolved = searched.officialResolved;
      let unverified = searched.unverified;
      setRefreshPhase("verifying");
      // Verify official claim pages in follow-up rounds until every card
      // either has an official link or is confirmed unverified. A failed
      // verification round must not report the successful search as
      // failed — the daily 8:15 run keeps verifying either way.
      for (let round = 0; round < 2; round += 1) {
        if (unverified === 0) break;
        try {
          const resolved = await api.resolveOfficialLinks({});
          officialResolved += resolved.resolved;
          unverified = resolved.unverified;
          if (resolved.remaining === 0 && resolved.resolved === 0) break;
        } catch {
          break;
        }
      }
      return { ...searched, officialResolved, unverified };
    },
    onMutate: () => {
      setRefreshFailureAt(null);
      setRefreshPhase("searching");
      return { startedAt: Date.now() };
    },
    // No local success/failure notice: the summary block renders the
    // server-recorded outcome (listDeals.lastRun), so a round that
    // wrote data server-side shows its summary even if this mutation's
    // response was lost, and scheduled rounds update it too.
    onError: async (_e, _vars, context) => {
      const startedAt = context?.startedAt ?? Date.now();
      try {
        const fresh = await queryClient.fetchQuery({
          queryKey: ["deals"],
          queryFn: () => api.listDeals({}),
          staleTime: 0,
        });
        // Server recorded this round (success or failure): its record
        // is what renders. Only when it recorded nothing (e.g. a guest
        // without permission) fall back to a local failure notice.
        if (fresh.lastRun && Date.parse(fresh.lastRun.finishedAt) > startedAt) {
          return;
        }
      } catch {
        // fall through to the local notice
      }
      setRefreshFailureAt(startedAt);
    },
    onSettled: () => {
      invalidate();
      queryClient.invalidateQueries({ queryKey: ["refreshProgress"] });
    },
  });

  // 实时进度：服务端上报的真实完成度。跑着时 1 秒一查，闲时 6 秒一查
  // （这样别的入口触发的轮次开始时页面开着也能出现进度条）。
  const progressQuery = useQuery({
    queryKey: ["refreshProgress"],
    queryFn: () => api.getRefreshProgress({}),
    refetchInterval: (query) =>
      query.state.data?.active || refresh.isPending ? 1000 : 6000,
  });
  const progress = progressQuery.data;
  const progressActive =
    !!progress?.active &&
    progress.updatedAt != null &&
    Date.now() - Date.parse(progress.updatedAt) < 75_000;
  const searchRunning = refresh.isPending || progressActive;
  const prevProgressActive = useRef(false);
  useEffect(() => {
    if (prevProgressActive.current && !progressActive) {
      // 一轮刚结束（可能是自动轮）：拉最新列表和本轮总结
      invalidate();
    }
    prevProgressActive.current = progressActive;
    // invalidate 每次渲染都是新函数，只关心进度开关变化
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [progressActive]);

  const toggleClaimed = useMutation({
    mutationFn: (d: Deal) => api.toggleClaimed({ id: d.id, claimed: !d.isClaimed }),
    onSuccess: (_r, d) =>
      showToast((t: Strings) => (d.isClaimed ? t.toastUnclaimed(d.name) : t.toastClaimed(d.name))),
    onError: () => setNotice(() => (t: Strings) => t.noticeClaimSaveFailed),
    onSettled: invalidate,
  });
  const toggleFavorite = useMutation({
    mutationFn: (d: Deal) => api.toggleFavorite({ id: d.id, favorite: !d.isFavorite }),
    onSuccess: (_r, d) =>
      showToast((t: Strings) => (d.isFavorite ? t.toastUnfavorited(d.name) : t.toastFavorited(d.name))),
    onError: () => setNotice(() => (t: Strings) => t.noticeFavoriteSaveFailed),
    onSettled: invalidate,
  });
  const setArchived = useMutation({
    mutationFn: (d: Deal) => api.setArchived({ id: d.id, archived: !d.isArchived }),
    onSuccess: (_r, d) =>
      showToast((t: Strings) => (d.isArchived ? t.toastRestored(d.name) : t.toastIgnored(d.name))),
    onError: () => setNotice(() => (t: Strings) => t.noticeArchiveSaveFailed),
    onSettled: invalidate,
  });
  const deleteDeal = useMutation({
    mutationFn: (id: number) => api.deleteDeal({ id }),
    onSuccess: () => {
      setConfirmDeleteId(null);
      showToast((t: Strings) => t.toastDeleted);
    },
    onError: () => setNotice(() => (t: Strings) => t.noticeDeleteFailed),
    onSettled: invalidate,
  });

  const deals = useMemo(() => dealsQuery.data?.deals ?? [], [dealsQuery.data]);
  const counts = useMemo(() => {
    const map = {} as Record<Zone, number>;
    for (const z of ZONES) map[z.key] = deals.filter((d) => inZone(d, z.key, now)).length;
    return map;
  }, [deals, now]);

  const urgent = useMemo(
    () =>
      deals.filter(
        (d) =>
          !d.isArchived &&
          !d.isClaimed &&
          (d.grade === "S" || d.grade === "A") &&
          d.deadlineAt != null &&
          new Date(d.deadlineAt).getTime() > now &&
          new Date(d.deadlineAt).getTime() - now <= 24 * 3600e3,
      )
        .sort(
          (a, b) =>
            new Date(a.deadlineAt ?? 0).getTime() - new Date(b.deadlineAt ?? 0).getTime(),
        ),
    [deals, now],
  );

  const nextExpiring = useMemo(() => {
    const active = deals
      .filter(
        (d) =>
          !d.isArchived &&
          !d.isClaimed &&
          d.deadlineAt != null &&
          new Date(d.deadlineAt).getTime() > now,
      )
      .sort(
        (a, b) =>
          new Date(a.deadlineAt ?? 0).getTime() - new Date(b.deadlineAt ?? 0).getTime(),
      );
    return active[0] ?? null;
  }, [deals, now]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = deals.filter((d) => {
      if (!inZone(d, zone, now)) return false;
      if (category !== "all" && d.category !== category) return false;
      // 前瞻兑换码时效极短：截止已过的哪怕还没等到下一轮搜索归档，
      // 也不出现在类别里（已归档专区里仍能回看）。
      if (
        category === "preview_code" &&
        zone !== "archived" &&
        d.deadlineAt != null &&
        new Date(d.deadlineAt).getTime() <= now
      )
        return false;
      if (grade !== "all" && d.grade !== grade) return false;
      if (
        q &&
        !`${d.name} ${d.benefit} ${d.conditions ?? ""} ${STRINGS.zh.categoryLabels[d.category]} ${STRINGS.en.categoryLabels[d.category]}`
          .toLowerCase()
          .includes(q)
      )
        return false;
      return true;
    });
    const gradeRank = (g: Grade) => GRADES.indexOf(g);
    const sorted = filtered.sort((a, b) => {
      if (zone === "expiring") {
        return new Date(a.deadlineAt ?? 0).getTime() - new Date(b.deadlineAt ?? 0).getTime();
      }
      // 前瞻兑换码按截止最近排最前（没公布截止的排最后），抢码先看最急的
      if (category === "preview_code") {
        const da = a.deadlineAt ? new Date(a.deadlineAt).getTime() : Infinity;
        const db = b.deadlineAt ? new Date(b.deadlineAt).getTime() : Infinity;
        if (da !== db) return da - db;
        return new Date(b.firstSeenAt).getTime() - new Date(a.firstSeenAt).getTime();
      }
      if (gradeRank(a.grade) !== gradeRank(b.grade)) return gradeRank(a.grade) - gradeRank(b.grade);
      const da = a.deadlineAt ? new Date(a.deadlineAt).getTime() : Infinity;
      const db = b.deadlineAt ? new Date(b.deadlineAt).getTime() : Infinity;
      if (da !== db) return da - db;
      return new Date(b.firstSeenAt).getTime() - new Date(a.firstSeenAt).getTime();
    });
    // 从本轮总结点标题跳过来：目标卡片置顶，哪怕当前专区/筛选里没有它
    if (focusDealId != null) {
      const target = deals.find((d) => d.id === focusDealId);
      if (target) return [target, ...sorted.filter((d) => d.id !== focusDealId)];
    }
    return sorted;
  }, [deals, zone, category, grade, query, now, focusDealId]);

  const activeCount = deals.filter((d) => !d.isArchived).length;
  // 核实进度：在册卡片里官方入口已核实 / 核实中的条数（列表顶部说明用）
  const verifiedCount = deals.filter((d) => !d.isArchived && d.claimUrl).length;
  const verifyingCount = activeCount - verifiedCount;
  const lastRun = dealsQuery.data?.lastRun ?? null;
  const localFailureVisible =
    refreshFailureAt != null &&
    !searchRunning &&
    (lastRun == null || Date.parse(lastRun.finishedAt) <= refreshFailureAt);

  return (
    <div className="page-texture min-h-screen text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor={theme === "dark" ? "var(--navy)" : "var(--bg)"} />

      {themeRipple && (
        <div
          key={themeRipple.id}
          aria-hidden
          className="theme-ripple pointer-events-none fixed z-[70]"
          style={
            {
              left: themeRipple.x,
              top: themeRipple.y,
              "--ripple-color": themeRipple.color,
              "--ripple-scale": themeRipple.scale,
            } as CSSProperties
          }
        />
      )}

      {toast && (
        <div
          key={toast.id}
          role="status"
          aria-live="polite"
          className={`toast ${toast.leaving ? "is-leaving" : ""} pointer-events-none fixed inset-x-0 top-3 z-[60] mx-auto flex w-fit max-w-[calc(100vw-2rem)] items-center gap-2 rounded-full bg-[var(--navy)] py-2.5 pl-3 pr-4 text-sm font-bold text-white shadow-lg dark:bg-white dark:text-[var(--navy)]`}
        >
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-white">
            <Check size={13} aria-hidden strokeWidth={3} />
          </span>
          <span className="truncate">{toast.text(t)}</span>
        </div>
      )}

      {/* 战报条：浅色暖米底融进页面（底部细暖灰线），深色保持深蓝 */}
      <header className="app-header">
        <div className="mx-auto max-w-[1080px] px-4 pb-4 pt-3">
          <div className="flex items-center gap-2 text-sm text-[var(--dim)] dark:text-white/70">
            <Radar size={16} aria-hidden className="hidden shrink-0 sm:block" />
            <span className="min-w-0 text-[13px] sm:text-sm">
              {new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en-US", {
                timeZone: "Asia/Shanghai",
                month: lang === "zh" ? "long" : "short",
                day: "numeric",
                weekday: "short",
              }).format(new Date(now))}
              {" · "}
              {t.autoSearchDaily}
            </span>
            <div className="ml-auto flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={toggleLang}
                aria-label={t.switchLangLabel}
                title={t.switchLangLabel}
                className="flex h-9 items-center gap-1 rounded-full border border-[var(--border)] bg-white/60 px-2.5 text-sm font-bold text-[#b45309] dark:border-white/25 dark:bg-white/10 dark:text-amber-300"
              >
                <Globe size={15} aria-hidden />
                {t.langButton}
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === "dark" ? t.themeToLight : t.themeToDark}
                title={theme === "dark" ? t.themeToLight : t.themeToDark}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-white/60 text-[#b45309] dark:border-white/25 dark:bg-white/10 dark:text-amber-300"
              >
              <span key={theme} className="theme-icon-in">
                {theme === "dark" ? (
                  <Sun size={18} aria-hidden />
                ) : (
                  <Moon size={18} aria-hidden />
                )}
                </span>
              </button>
            </div>
          </div>
          <div className="mt-3 flex items-end justify-between gap-3">
            <div>
              <p className="text-sm text-[var(--dim)] dark:text-white/70">{t.todayNew}</p>
              <p className="font-mono text-4xl font-bold leading-none">
                {counts.today}
                <span className="ml-2 text-base font-normal text-[var(--dim)] dark:text-white/60">
                  {t.inCatalog(activeCount)}
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => refresh.mutate()}
              disabled={searchRunning}
              aria-busy={searchRunning}
              className="btn-primary flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2.5 font-bold text-[var(--on-accent)] disabled:opacity-60"
            >
              {searchRunning && <Loader2 size={16} aria-hidden className="animate-spin" />}
              {searchRunning ? t.searchingButton : t.searchNow}
            </button>
          </div>
          {nextExpiring && (
            <p className="mt-3 flex items-center gap-1.5 text-sm font-medium text-[#b45309] dark:font-normal dark:text-amber-300">
              <Clock size={15} aria-hidden />
              <span>
                {t.nearestDeadline(nextExpiring.name, countdownText(nextExpiring, now, t).text)}
              </span>
            </p>
          )}
          <RefreshStatusLine
            status={dealsQuery.data?.status}
            mutation={refresh}
            locale={lang === "zh" ? "zh-CN" : "en-US"}
            className="mt-1 text-xs text-[var(--dim)] dark:text-white/60"
            text={t.refreshText}
          />
        </div>
      </header>

      <main className="mx-auto max-w-[1080px] px-4 pb-10">
        {urgent.length > 0 && (
          <button
            type="button"
            onClick={() => { setZone("expiring"); setFocusDealId(null); }}
            className="mt-3 flex w-full items-center gap-2 rounded-[var(--radius)] bg-red-600 px-4 py-3 text-left font-bold text-white"
          >
            <Flame size={18} aria-hidden />
            <span className="min-w-0">
              {t.urgentBanner(urgent.length)}
              {urgent[0] && (
                <span className="block truncate text-sm font-medium text-white/85 sm:inline sm:text-base sm:font-bold sm:text-white">
                  {" "}· {t.nearestDeadline(urgent[0].name, countdownText(urgent[0], now, t).text)}
                </span>
              )}
            </span>
          </button>
        )}

        {/* 搜索服务配置入口 */}
        <section
          aria-label={t.searchProvider}
          className="mt-3 flex items-center gap-2.5 rounded-full bg-[var(--surface)] py-1.5 pl-3 pr-1.5 shadow-sm"
        >
          <KeyRound size={16} aria-hidden className="shrink-0 text-[var(--accent)]" />
          <p className="min-w-0 flex-1 truncate text-sm">
            <span className="font-bold">{t.searchProvider}</span>
            <span className="text-[var(--dim)]"> · {searchSettingsStatus(searchSettingsQuery.data, t)}</span>
          </p>
          {searchSettingsQuery.data?.canConfigure && (
            <button
              type="button"
              onClick={() => setShowSearchSettings(true)}
              className="btn-primary shrink-0 rounded-full bg-[var(--navy)] px-3.5 py-1.5 text-sm font-bold text-white dark:bg-white dark:text-[var(--navy)]"
            >
              {t.configure}
            </button>
          )}
        </section>

        {/* 搜索 + 手动添加 */}
        <div className="mt-4 flex gap-2">
          <label className="relative flex-1">
            <Search
              size={18}
              aria-hidden
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]"
            />
            <input
              aria-label={t.searchAria}
              value={query}
              onChange={(e) => { setQuery(e.target.value); setFocusDealId(null); }}
              placeholder={t.searchPlaceholder}
              className="w-full rounded-full border border-[var(--border)] bg-[var(--surface)] py-2.5 pl-10 pr-4 text-base outline-none focus:border-[var(--accent)]"
            />
          </label>
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="flex shrink-0 items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 font-medium"
          >
            <Plus size={17} aria-hidden />
            {t.addManually}
          </button>
        </div>

        {/* 专区悬浮栏：吸顶悬浮，毛玻璃底 + 圆角 + 柔和阴影，浮在卡片列表上方 */}
        <div className="zone-dock sticky top-3 z-40 mt-3 flex items-center gap-1 rounded-full py-1 pl-2.5 pr-2.5">
          <DockOrnament />
          <nav
            aria-label={t.zonesNavAria}
            className="no-scrollbar flex min-w-0 flex-1 flex-nowrap gap-2 overflow-x-auto px-1 py-1.5"
          >
            {ZONES.map((z) => {
              const Icon = z.icon;
              const active = zone === z.key;
              return (
                <button
                  key={z.key}
                  type="button"
                  aria-pressed={active}
                  onClick={(e) => {
                    setZone(z.key);
                    setFocusDealId(null);
                    e.currentTarget.scrollIntoView({
                      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
                        ? "auto"
                        : "smooth",
                      inline: "center",
                      block: "nearest",
                    });
                  }}
                  className={`filter-chip flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-2 text-sm font-bold ${
                    active
                      ? "border border-[var(--accent)] bg-[var(--bg)] text-[var(--text)] dark:border-transparent dark:bg-white dark:text-[var(--navy)]"
                      : "border border-[var(--glass-chip-border)] bg-[var(--glass-chip)] text-[var(--dim)]"
                  }`}
                >
                  <Icon
                    size={15}
                    aria-hidden
                    strokeWidth={z.key === "claimed" ? 3 : 2.2}
                    fill={z.key === "favorite" ? "currentColor" : "none"}
                    className="shrink-0 text-[var(--accent)]"
                  />
                  {t.zoneLabels[z.key]}
                  <span
                    className={`font-mono text-xs ${
                      active
                        ? "text-[var(--accent)] dark:text-[var(--navy)] dark:opacity-75"
                        : "opacity-75"
                    }`}
                  >
                    {counts[z.key]}
                  </span>
                </button>
              );
            })}
          </nav>
          <DockOrnament flip />
        </div>

        {/* 分类 + 等级筛选：默认折叠，收起时显示当前选中值 */}
        <button
          type="button"
          aria-expanded={filtersOpen}
          aria-controls="deal-filters"
          onClick={() => setFiltersOpen((v) => !v)}
          className="mt-1.5 flex w-full items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-left text-sm"
        >
          <SlidersHorizontal size={15} aria-hidden className="shrink-0 text-[var(--dim)]" />
          <span className="font-bold">{t.filters}</span>
          <span className="min-w-0 flex-1 truncate text-[var(--dim)]">
            {category === "all" ? t.allCategories : t.categoryLabels[category]}
            {" · "}
            {grade === "all" ? t.allGrades : t.gradeLabel(grade)}
          </span>
          {(category !== "all" || grade !== "all") && (
            <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]" />
          )}
          <ChevronDown
            size={16}
            aria-hidden
            className={`shrink-0 text-[var(--dim)] transition-transform duration-[180ms] ${filtersOpen ? "rotate-180" : ""}`}
          />
        </button>
        {filtersOpen && (
          <div id="deal-filters" className="filter-panel mt-2 rounded-[var(--radius)] bg-[var(--surface)] px-3.5 py-3 shadow-sm">
            <div className="flex flex-wrap items-center gap-1.5" aria-label={t.categoryFilterAria}>
              <span className="mr-1 text-xs font-bold text-[var(--dim)]">{t.category}</span>
              <FilterChip label={t.allCategories} active={category === "all"} onClick={() => { setCategory("all"); setFocusDealId(null); }} />
              {CATEGORIES.map((c) => (
                <FilterChip
                  key={c}
                  label={t.categoryLabels[c]}
                  active={category === c}
                  onClick={() => { setCategory(category === c ? "all" : c); setFocusDealId(null); }}
                />
              ))}
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5" aria-label={t.gradeFilterAria}>
              <span className="mr-1 text-xs font-bold text-[var(--dim)]">{t.grade}</span>
              <FilterChip label={t.allGrades} active={grade === "all"} onClick={() => { setGrade("all"); setFocusDealId(null); }} />
              {GRADES.map((g) => (
                <FilterChip
                  key={g}
                  label={t.gradeLabel(g)}
                  active={grade === g}
                  onClick={() => { setGrade(grade === g ? "all" : g); setFocusDealId(null); }}
                />
              ))}
            </div>
          </div>
        )}

        {notice && (
          <p key={notice(t)} role="status" className="notice-in mt-3 rounded-[var(--radius)] bg-[var(--surface)] px-4 py-2.5 text-sm">
            {notice(t)}
          </p>
        )}

        {/* 本轮状态：跑着显示真实进度条，跑完换成本轮总结，失败显示失败提示。
            内容来自服务端记录，刷新页面还在，自动轮也会更新。 */}
        {searchRunning ? (
          <SearchProgressBlock
            t={t}
            progress={progressActive ? progress : undefined}
            fallbackStage={refreshPhase}
          />
        ) : localFailureVisible ? (
          <p role="status" className="notice-in mt-3 rounded-[var(--radius)] bg-[var(--surface)] px-4 py-2.5 text-sm">
            {t.noticeRefreshFailed}
          </p>
        ) : lastRun?.status === "failed" ? (
          <p role="status" className="notice-in mt-3 rounded-[var(--radius)] bg-[var(--surface)] px-4 py-2.5 text-sm">
            {t.noticeRefreshFailed}
          </p>
        ) : lastRun ? (
          <LastRunSummary t={t} run={lastRun} onJump={jumpToDeal} />
        ) : null}

        {/* 核实进度说明：先讲清这是随搜索推进的流程，卡片上的「核实中」才不显得是没做完 */}
        {!dealsQuery.isPending && activeCount > 0 && (
          <p className="mt-3 px-1 text-[13px] leading-relaxed text-[var(--dim)]">
            <BadgeCheck
              size={14}
              aria-hidden
              className="mb-0.5 mr-1 inline text-emerald-600 dark:text-emerald-400"
            />
            <span>
              {t.verifiedBefore}
              <span className="font-mono font-bold text-[var(--text)]">{verifiedCount}</span>
              {verifyingCount > 0 ? (
                <>
                  {t.verifiedMid}
                  <Clock
                    size={13}
                    aria-hidden
                    className="mb-0.5 inline text-amber-500 dark:text-amber-400"
                  />{" "}
                  {t.verifyingBefore}
                  <span className="font-mono font-bold text-[var(--text)]">{verifyingCount}</span>
                  {t.verifyingAfter}
                </>
              ) : (
                t.allVerifiedAfter
              )}
            </span>
          </p>
        )}

        {/* 卡片列表 */}
        <section
          key={`${zone}-${category}-${grade}`}
          className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
          aria-label={t.listAria}
        >
          {dealsQuery.isPending && <SkeletonCards t={t} />}
          {dealsQuery.error && (
            <p className="text-red-600">{t.loadError}</p>
          )}
          {!dealsQuery.isPending && deals.length === 0 && (
            <div className="rounded-[var(--radius)] bg-[var(--surface)] px-5 py-8 text-center sm:col-span-2 lg:col-span-3">
              <Sparkles size={28} aria-hidden className="mx-auto text-[var(--accent)]" />
              <p className="mt-2 font-bold">{t.emptyAllTitle}</p>
              <p className="mt-1 text-sm text-[var(--dim)]">{t.emptyAllBody}</p>
              <button
                type="button"
                onClick={() => refresh.mutate()}
                disabled={searchRunning}
                aria-busy={searchRunning}
                className="btn-primary mt-4 inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--on-accent)] disabled:opacity-60"
              >
                {searchRunning && <Loader2 size={16} aria-hidden className="animate-spin" />}
                {searchRunning ? t.searchingButton : t.searchNow}
              </button>
            </div>
          )}
          {!dealsQuery.isPending && deals.length > 0 && visible.length === 0 && (
            <p className="rounded-[var(--radius)] bg-[var(--surface)] px-5 py-8 text-center text-[var(--dim)] sm:col-span-2 lg:col-span-3">
              {emptyText(zone, query, category, grade, t)}
            </p>
          )}
          {visible.map((deal, index) => (
            <DealCard
              key={deal.id}
              t={t}
              deal={deal}
              now={now}
              enterDelayMs={Math.min(index, 8) * 22}
              highlighted={highlightDealId === deal.id}
              pendingAction={
                toggleFavorite.isPending && toggleFavorite.variables?.id === deal.id
                  ? "favorite"
                  : toggleClaimed.isPending && toggleClaimed.variables?.id === deal.id
                    ? "claimed"
                    : setArchived.isPending && setArchived.variables?.id === deal.id
                      ? "archived"
                      : null
              }
              deletePending={deleteDeal.isPending && deleteDeal.variables === deal.id}
              confirmDelete={confirmDeleteId === deal.id}
              onToggleClaimed={() => toggleClaimed.mutate(deal)}
              onToggleFavorite={() => toggleFavorite.mutate(deal)}
              onToggleArchived={() => setArchived.mutate(deal)}
              onAskDelete={() => setConfirmDeleteId(deal.id)}
              onCancelDelete={() => setConfirmDeleteId(null)}
              onDelete={() => deleteDeal.mutate(deal.id)}
            />
          ))}
        </section>

        <p className="mt-6 text-center text-xs leading-relaxed text-[var(--dim)]">
          {t.footerLine1}
          <br />
          {t.footerLine2}
        </p>
      </main>

      {showSearchSettings && searchSettingsQuery.data && (
        <SearchSettingsSheet
          t={t}
          settings={searchSettingsQuery.data}
          onClose={() => setShowSearchSettings(false)}
          onSaved={(saved) => {
            setShowSearchSettings(false);
            queryClient.invalidateQueries({ queryKey: ["searchSettings"] });
            setNotice(() => (t: Strings) =>
              saved.effectiveProvider === "builtin" && saved.provider !== "builtin"
                ? t.noticeSettingsSavedNoKey(t.providerLabels[saved.provider])
                : t.noticeSettingsSaved(t.providerLabels[saved.effectiveProvider]),
            );
          }}
        />
      )}

      {showAdd && (
        <AddDealSheet
          t={t}
          onClose={() => setShowAdd(false)}
          onDone={() => {
            setShowAdd(false);
            setNotice(() => (t: Strings) => t.noticeAdded);
            invalidate();
          }}
        />
      )}
    </div>
  );
}

function SearchProgressBlock({
  t,
  progress,
  fallbackStage,
}: {
  t: Strings;
  progress: RefreshProgress | undefined;
  fallbackStage: "searching" | "verifying";
}) {
  // 有服务端进度就显示真实阶段+百分比；刚点下、服务端还没上报的短暂
  // 间隙显示不确定进度条，阶段文字仍是真的（搜索/核实）。
  const stageText = progress
    ? progress.stage === "searching"
      ? t.progressSearching(progress.done, progress.total)
      : progress.stage === "extracting"
        ? t.progressExtracting(progress.done, progress.total)
        : progress.stage === "writing"
          ? t.progressWriting
          : t.progressVerifying
    : fallbackStage === "verifying"
      ? t.progressVerifying
      : t.searchingWeb;
  const percent = progress ? Math.max(0, Math.min(100, progress.percent)) : null;
  return (
    <div
      role="status"
      aria-label={t.progressAria(stageText, percent ?? 0)}
      className="notice-in mt-3 rounded-[var(--radius)] bg-[var(--surface)] px-4 py-3 shadow-sm"
    >
      <div className="flex items-center gap-2 text-sm">
        <Loader2 size={15} aria-hidden className="shrink-0 animate-spin text-[var(--accent)]" />
        <span className="min-w-0 flex-1 font-medium">{stageText}</span>
        {percent != null && (
          <span className="shrink-0 font-mono text-sm font-bold text-[var(--accent)]">
            {percent}%
          </span>
        )}
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        {...(percent != null ? { "aria-valuenow": percent } : {})}
        aria-label={stageText}
        className="mt-2.5 h-2.5 overflow-hidden rounded-full bg-[var(--border)]"
      >
        {percent != null ? (
          <div
            className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-500 ease-out"
            style={{ width: `${percent}%` }}
          />
        ) : (
          <div className="progress-indeterminate h-full w-2/5 rounded-full bg-[var(--accent)]" />
        )}
      </div>
    </div>
  );
}

function LastRunSummary({
  t,
  run,
  onJump,
}: {
  t: Strings;
  run: LastRun;
  onJump: (id: number) => void;
}) {
  const titles = run.newDeals.slice(0, 5);
  const providerNote = run.searchProvider
    ? run.providerError
      ? t.providerNoteFallback(
          t.providerLabels[run.searchProvider],
          translateServerMessage(run.providerError, t.lang),
        )
      : t.providerNoteUsed(t.providerLabels[run.searchProvider])
    : null;
  return (
    <section
      role="status"
      className="notice-in mt-3 rounded-[var(--radius)] bg-[var(--surface)] px-4 py-3 shadow-sm"
    >
      <p className="flex items-center gap-1.5 text-sm font-bold">
        <BadgeCheck
          size={16}
          aria-hidden
          className="shrink-0 text-emerald-600 dark:text-emerald-400"
        />
        {t.summaryDone(formatSummaryTime(run.finishedAt, t.lang))}
      </p>
      <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-sm text-[var(--dim)]">
        <span>
          {t.summaryAdded}{" "}
          <span className="font-mono font-bold text-[var(--accent)]">
            {t.summaryCount(run.added)}
          </span>
        </span>
        <span>
          {t.summaryUpdated}{" "}
          <span className="font-mono font-bold text-[var(--text)]">
            {t.summaryCount(run.updated)}
          </span>
        </span>
        <span>
          {t.summaryArchived}{" "}
          <span className="font-mono font-bold text-[var(--text)]">
            {t.summaryCount(run.archived)}
          </span>
        </span>
        {providerNote && <span>{providerNote}</span>}
      </p>
      {titles.length > 0 ? (
        <p className="mt-1.5 text-sm leading-relaxed">
          <span className="text-[var(--dim)]">{t.summaryNewTitles}</span>
          {titles.map((deal, i) => (
            <span key={deal.id}>
              {i > 0 && <span className="text-[var(--dim)]">{t.lang === "zh" ? "、" : ", "}</span>}
              <button
                type="button"
                onClick={() => onJump(deal.id)}
                aria-label={t.summaryJumpAria(deal.name)}
                className="font-medium text-[var(--accent)] underline decoration-dotted underline-offset-2"
              >
                {deal.name}
              </button>
            </span>
          ))}
          {run.added > titles.length && (
            <span className="text-[var(--dim)]"> {t.summaryMoreNew(run.added)}</span>
          )}
        </p>
      ) : (
        <p className="mt-1.5 text-sm text-[var(--dim)]">{t.summaryNoNew}</p>
      )}
    </section>
  );
}

function searchSettingsStatus(settings: SearchSettings | undefined, t: Strings): string {
  if (!settings) return t.settingsLoading;
  if (settings.provider === "builtin") return t.builtinNoKey;
  const hint =
    settings.provider === "keenable"
      ? settings.keenableKeyHint
      : settings.exaKeyHint;
  return hint
    ? `${t.providerLabels[settings.provider]} · ${t.keySavedHint(hint)}`
    : t.noKeyYetBuiltin(t.providerLabels[settings.provider]);
}

function emptyText(
  zone: Zone,
  query: string,
  category: Category | "all",
  grade: Grade | "all",
  t: Strings,
): string {
  if (
    category === "preview_code" &&
    !query.trim() &&
    grade === "all" &&
    (zone === "today" || zone === "hot" || zone === "expiring")
  )
    return t.emptyPreviewCodes;
  if (query.trim() || category !== "all" || grade !== "all") return t.emptyFiltered;
  return t.emptyZone[zone];
}

function SkeletonCards({ t }: { t: Strings }) {
  return (
    <>
      <p role="status" className="sr-only">
        {t.skeletonSr}
      </p>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div
          key={i}
          aria-hidden
          className="deal-card rounded-[var(--radius)] bg-[var(--surface)] p-4 shadow-sm"
          style={{ animationDelay: `${i * 40}ms` }}
        >
          <div className="flex items-start gap-2.5">
            <div className="skeleton-block h-8 w-9 shrink-0" style={{ animationDelay: `${i * 90}ms` }} />
            <div className="min-w-0 flex-1">
              <div className="skeleton-block h-4 w-3/5" style={{ animationDelay: `${i * 90}ms` }} />
              <div className="skeleton-block mt-2 h-3 w-2/5" style={{ animationDelay: `${i * 90 + 60}ms` }} />
            </div>
            <div className="skeleton-block h-6 w-6 shrink-0 rounded-full" style={{ animationDelay: `${i * 90}ms` }} />
          </div>
          <div className="skeleton-block mt-4 h-3.5 w-full" style={{ animationDelay: `${i * 90 + 120}ms` }} />
          <div className="skeleton-block mt-2 h-3.5 w-4/5" style={{ animationDelay: `${i * 90 + 180}ms` }} />
          <div className="mt-4 flex gap-1.5">
            <div className="skeleton-block h-6 w-24 rounded-full" style={{ animationDelay: `${i * 90 + 240}ms` }} />
            <div className="skeleton-block h-6 w-20 rounded-full" style={{ animationDelay: `${i * 90 + 300}ms` }} />
            <div className="skeleton-block h-6 w-16 rounded-full" style={{ animationDelay: `${i * 90 + 360}ms` }} />
          </div>
          <div className="mt-4 flex gap-2 border-t border-dashed border-[var(--border)] pt-3">
            <div className="skeleton-block h-10 flex-1 rounded-full" style={{ animationDelay: `${i * 90 + 420}ms` }} />
            <div className="skeleton-block h-10 w-28 rounded-full" style={{ animationDelay: `${i * 90 + 480}ms` }} />
          </div>
        </div>
      ))}
    </>
  );
}

function FilterChip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`filter-chip rounded-full px-2.5 py-1 text-xs font-medium ${
        active
          ? "bg-[var(--accent)] text-[var(--on-accent)]"
          : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
      }`}
    >
      {label}
    </button>
  );
}

function DealCard({
  t,
  deal,
  now,
  enterDelayMs,
  highlighted,
  pendingAction,
  deletePending,
  confirmDelete,
  onToggleClaimed,
  onToggleFavorite,
  onToggleArchived,
  onAskDelete,
  onCancelDelete,
  onDelete,
}: {
  t: Strings;
  deal: Deal;
  now: number;
  enterDelayMs: number;
  highlighted: boolean;
  pendingAction: "favorite" | "claimed" | "archived" | null;
  deletePending: boolean;
  confirmDelete: boolean;
  onToggleClaimed: () => void;
  onToggleFavorite: () => void;
  onToggleArchived: () => void;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onDelete: () => void;
}) {
  const busy = pendingAction != null || deletePending;
  // 星标填充回弹：只在收藏状态真正变化时触发，首次渲染/列表切换不播。
  const prevFavorite = useRef(deal.isFavorite);
  const [starPopping, setStarPopping] = useState(false);
  useEffect(() => {
    if (prevFavorite.current === deal.isFavorite) return;
    prevFavorite.current = deal.isFavorite;
    setStarPopping(true);
    const t = window.setTimeout(() => setStarPopping(false), 260);
    return () => window.clearTimeout(t);
  }, [deal.isFavorite]);
  const cd = countdownText(deal, now, t);
  const cdCls =
    cd.tone === "red"
      ? "bg-red-600 text-white"
      : cd.tone === "orange"
        ? "bg-amber-500 text-white"
        : cd.tone === "green"
          ? "bg-emerald-600 text-white"
          : "bg-[var(--bg)] text-[var(--dim)]";

  return (
    <article
      id={`deal-${deal.id}`}
      style={{ animationDelay: `${enterDelayMs}ms` }}
      className={`deal-card relative flex scroll-mt-24 flex-col rounded-[var(--radius)] bg-[var(--surface)] p-4 shadow-sm ${
        deal.isClaimed ? "opacity-75" : ""
      } ${highlighted ? "ring-2 ring-[var(--accent)]" : ""}`}
    >
      <div className="flex items-start gap-2.5">
        <span
          aria-label={t.gradeLabel(deal.grade)}
          className={`shrink-0 -rotate-3 rounded-md px-2 py-1 font-mono text-lg font-black leading-none ${GRADE_STYLE[deal.grade]}`}
        >
          {deal.grade}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-bold leading-snug">{deal.name}</h2>
          <p className="mt-0.5 text-xs text-[var(--dim)]">
            {t.categoryLabels[deal.category]}
            {deal.originalPrice ? ` · ${t.originalPrice(deal.originalPrice)}` : ""}
          </p>
        </div>
        <button
          type="button"
          aria-label={deal.isFavorite ? t.unfavoriteAria(deal.name) : t.favoriteAria(deal.name)}
          aria-pressed={deal.isFavorite}
          aria-busy={pendingAction === "favorite"}
          disabled={busy}
          onClick={onToggleFavorite}
          className="shrink-0 rounded-full p-2 disabled:opacity-60"
        >
          {pendingAction === "favorite" ? (
            <Loader2 size={20} aria-hidden className="animate-spin text-amber-500" />
          ) : (
            <Star
              size={20}
              aria-hidden
              className={`star-icon ${starPopping ? "star-pop" : ""} ${
                deal.isFavorite ? "fill-amber-400 text-amber-400" : "text-[var(--dim)]"
              }`}
            />
          )}
        </button>
      </div>

      <p className="mt-2.5 text-sm leading-relaxed">{deal.benefit}</p>
      {deal.conditions && (
        <p className="mt-1.5 text-sm text-[var(--dim)]">
          {t.conditionsLabel}
          {deal.conditions}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-mono text-xs font-bold ${cdCls}`}>
          {deal.isPermanent ? <InfinityIcon size={13} aria-hidden /> : <Clock size={13} aria-hidden />}
          {cd.text}
        </span>
        {deal.deadlineAt && !deal.isPermanent && (
          <span className="text-xs text-[var(--dim)]">
            {t.deadlineLabel(formatDeadline(deal.deadlineAt, t.lang))}
          </span>
        )}
      </div>

      {(deal.needCard != null ||
        deal.needRealname != null ||
        deal.autoRenew != null ||
        deal.regionLimit) && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <RiskTag text={t.riskTags.card} value={deal.needCard} />
          <RiskTag text={t.riskTags.realname} value={deal.needRealname} />
          <RiskTag text={t.riskTags.autoRenew} value={deal.autoRenew} />
          {deal.regionLimit && (
            <span className="inline-block rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300">
              {t.regionLimit(deal.regionLimit)}
            </span>
          )}
        </div>
      )}

      <div className="mt-3 border-t border-dashed border-[var(--border)] pt-3">
        {!deal.claimUrl && (
          <p className="mb-2.5">
            <span
              title={t.verifyingTitle}
              className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-[var(--accent)] bg-[var(--bg)] px-2.5 py-1 text-[13px] font-semibold text-[#33506e] dark:text-[#b9cbe2]"
            >
              <Clock size={14} aria-hidden className="shrink-0 text-amber-500 dark:text-amber-400" />
              {t.verifyingBadge}
            </span>
          </p>
        )}
        <div className="flex gap-2">
          {deal.claimUrl ? (
            <a
              href={deal.claimUrl}
              target="_blank"
              rel="noreferrer"
              aria-label={t.claimAria(deal.name)}
              className="btn-primary pressable flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-3 py-2.5 text-center text-[15px] font-bold leading-tight text-[var(--on-accent)]"
            >
              <BadgeCheck size={16} aria-hidden />
              {t.claimOfficial}
              <ExternalLink size={15} aria-hidden />
            </a>
          ) : (
            <a
              href={deal.sourceUrl}
              target="_blank"
              rel="noreferrer"
              aria-label={t.viewSourceAria(deal.name)}
              className="pressable flex flex-1 items-center justify-center gap-1.5 rounded-full border border-[var(--border)] px-3 py-2.5 text-center text-[15px] font-bold leading-tight text-[var(--dim)]"
            >
              {t.viewSourceLead}
              <ExternalLink size={15} aria-hidden />
            </a>
          )}
          <button
            type="button"
            aria-pressed={deal.isClaimed}
            aria-busy={pendingAction === "claimed"}
            disabled={busy}
            onClick={onToggleClaimed}
            className={`flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-3 py-2.5 text-sm font-bold disabled:opacity-60 ${
              deal.isClaimed
                ? "bg-emerald-600 text-white"
                : "border border-[var(--border)] text-[var(--dim)]"
            }`}
          >
            {pendingAction === "claimed" ? (
              <Loader2 size={15} aria-hidden className="animate-spin" />
            ) : (
              <Check size={15} aria-hidden />
            )}
            {pendingAction === "claimed"
              ? t.saving
              : deal.isClaimed
                ? t.claimed
                : t.markClaimed}
          </button>
        </div>
        <div className="mt-2 flex items-center justify-between text-xs text-[var(--dim)]">
          <a href={deal.sourceUrl} target="_blank" rel="noreferrer" className="truncate py-1 underline">
            {t.sourceLabel(deal.sourceName ?? new URL(deal.sourceUrl).hostname)}
          </a>
          <span className="flex shrink-0 items-center">
            <button
              type="button"
              onClick={onToggleArchived}
              disabled={busy}
              aria-busy={pendingAction === "archived"}
              aria-label={deal.isArchived ? t.restoreAria(deal.name) : t.ignoreAria(deal.name)}
              className="flex items-center gap-0.5 rounded-full px-2 py-1.5 disabled:opacity-60"
            >
              {pendingAction === "archived" ? (
                <Loader2 size={14} aria-hidden className="animate-spin" />
              ) : deal.isArchived ? (
                <ArchiveRestore size={14} aria-hidden />
              ) : (
                <Archive size={14} aria-hidden />
              )}
              {pendingAction === "archived" ? t.working : deal.isArchived ? t.restore : t.ignore}
            </button>
            {confirmDelete ? (
              <>
                <button
                  type="button"
                  onClick={onDelete}
                  disabled={busy}
                  aria-busy={deletePending}
                  className="flex items-center gap-1 rounded-full px-2 py-1.5 font-bold text-red-600 disabled:opacity-60"
                >
                  {deletePending && <Loader2 size={14} aria-hidden className="animate-spin" />}
                  {deletePending ? t.deleting : t.confirmDelete}
                </button>
                <button
                  type="button"
                  onClick={onCancelDelete}
                  disabled={busy}
                  className="rounded-full px-2 py-1.5 disabled:opacity-60"
                >
                  {t.cancel}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={onAskDelete}
                disabled={busy}
                aria-label={t.deleteAria(deal.name)}
                className="rounded-full px-2 py-1.5 disabled:opacity-60"
              >
                <Trash2 size={14} aria-hidden />
              </button>
            )}
          </span>
        </div>
      </div>
    </article>
  );
}

const PROVIDER_OPTIONS: { key: SearchProvider; keyUrl?: string }[] = [
  { key: "keenable", keyUrl: "https://app.keenable.ai" },
  { key: "exa", keyUrl: "https://dashboard.exa.ai/api-keys" },
  { key: "builtin" },
];

function SearchSettingsSheet({
  t,
  settings,
  onClose,
  onSaved,
}: {
  t: Strings;
  settings: SearchSettings;
  onClose: () => void;
  onSaved: (saved: ApiResponse<typeof api, "saveSearchSettings">) => void;
}) {
  const queryClient = useQueryClient();
  const [provider, setProvider] = useState<SearchProvider>(settings.provider);
  const [apiKey, setApiKey] = useState("");
  const [message, setMessage] = useState<{
    ok: boolean;
    text: (t: Strings) => string;
  } | null>(null);
  const [closing, setClosing] = useState(false);
  const closeTimer = useRef<number | null>(null);
  const closeThen = (done: () => void) => {
    if (closing) return;
    setClosing(true);
    closeTimer.current = window.setTimeout(done, 180);
  };
  useEffect(
    () => () => {
      if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
    },
    [],
  );

  const savedHint =
    provider === "keenable"
      ? settings.keenableKeyHint
      : provider === "exa"
        ? settings.exaKeyHint
        : null;
  const option = PROVIDER_OPTIONS.find((o) => o.key === provider);

  const save = useMutation({
    mutationFn: (clearKey: boolean) =>
      api.saveSearchSettings({
        provider,
        apiKey: clearKey ? undefined : apiKey.trim() || undefined,
        clearKey,
      }),
    onSuccess: (saved, clearKey) => {
      if (clearKey) {
        setApiKey("");
        queryClient.invalidateQueries({ queryKey: ["searchSettings"] });
        setMessage({
          ok: true,
          text: (t: Strings) => t.clearedKeyMessage(t.providerLabels[provider]),
        });
        return;
      }
      closeThen(() => onSaved(saved));
    },
    onError: (e) =>
      setMessage({
        ok: false,
        text: (t: Strings) =>
          e instanceof Error ? translateServerMessage(e.message, t.lang) : t.saveFailedFallback,
      }),
  });

  const test = useMutation({
    mutationFn: () =>
      api.testSearchConnection({
        provider,
        apiKey: apiKey.trim() || undefined,
      }),
    onSuccess: (r) =>
      setMessage({
        ok: r.ok,
        text: (t: Strings) =>
          r.ok
            ? `${translateServerMessage(r.message, t.lang)}${t.testLatency((r.latencyMs / 1000).toFixed(1))}`
            : translateServerMessage(r.message, t.lang),
      }),
    onError: () => setMessage({ ok: false, text: (t: Strings) => t.testFailedFallback }),
  });

  const inputCls =
    "w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-base outline-none focus:border-[var(--accent)]";

  return (
    <div
      className={`sheet-backdrop ${closing ? "is-closing" : ""} fixed inset-0 z-50 flex items-end bg-black/50 sm:items-center sm:justify-center`}
      role="dialog"
      aria-label={t.settingsTitle}
    >
      <div className="sheet-panel max-h-[92dvh] w-full overflow-y-auto rounded-t-2xl bg-[var(--surface)] p-5 pb-safe sm:max-w-md sm:rounded-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">{t.settingsTitle}</h2>
          <button type="button" onClick={() => closeThen(onClose)} aria-label={t.close} className="rounded-full p-2">
            <X size={20} aria-hidden />
          </button>
        </div>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{t.settingsIntro}</p>

        <div className="mt-4 grid gap-2" role="radiogroup" aria-label={t.providerGroupAria}>
          {PROVIDER_OPTIONS.map((o) => {
            const hint =
              o.key === "keenable"
                ? settings.keenableKeyHint
                : o.key === "exa"
                  ? settings.exaKeyHint
                  : null;
            const active = provider === o.key;
            return (
              <button
                key={o.key}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  setProvider(o.key);
                  setApiKey("");
                  setMessage(null);
                }}
                className={`rounded-[var(--radius)] border-2 px-4 py-3 text-left ${
                  active
                    ? "border-[var(--accent)] bg-[var(--bg)]"
                    : "border-[var(--border)]"
                }`}
              >
                <span className="flex items-center gap-2 font-bold">
                  <span
                    aria-hidden
                    className={`flex h-5 w-5 items-center justify-center rounded-full border-2 ${
                      active ? "border-[var(--accent)]" : "border-[var(--dim)]"
                    }`}
                  >
                    {active && <span className="star-pop h-2.5 w-2.5 rounded-full bg-[var(--accent)]" />}
                  </span>
                  {t.providerLabels[o.key]}
                  {hint && (
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                      {t.keySavedBadge(hint)}
                    </span>
                  )}
                </span>
                <span className="mt-1 block pl-7 text-sm leading-relaxed text-[var(--dim)]">
                  {t.providerDesc[o.key]}
                </span>
              </button>
            );
          })}
        </div>

        {provider !== "builtin" && (
          <div className="mt-4 grid gap-1.5">
            <label htmlFor="search-api-key" className="text-sm font-medium">
              {t.apiKeyLabel(t.providerLabels[provider])}
            </label>
            <input
              {...FIELDS.saveSearchSettings.apiKey}
              id="search-api-key"
              aria-label={t.apiKeyLabel(t.providerLabels[provider])}
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={
                savedHint ? t.keyPlaceholderSaved(savedHint) : t.keyPlaceholderPaste
              }
              className={inputCls}
            />
            {option?.keyUrl && (
              <a
                href={option.keyUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 py-1 text-sm text-[var(--accent)] underline"
              >
                {t.keyUrlLabel[provider]}
                <ExternalLink size={13} aria-hidden />
              </a>
            )}
          </div>
        )}

        {message && (
          <p
            key={message.text(t)}
            role="status"
            className={`notice-in mt-3 rounded-lg px-3 py-2.5 text-sm leading-relaxed ${
              message.ok
                ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                : "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-200"
            }`}
          >
            {message.text(t)}
          </p>
        )}

        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={() => test.mutate()}
            disabled={test.isPending || save.isPending}
            aria-busy={test.isPending}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-full border border-[var(--border)] py-3 font-bold disabled:opacity-60"
          >
            {test.isPending && <Loader2 size={16} aria-hidden className="animate-spin" />}
            {test.isPending ? t.testing : t.testConnection}
          </button>
          <button
            type="button"
            onClick={() => save.mutate(false)}
            disabled={save.isPending || test.isPending}
            aria-busy={save.isPending}
            className="btn-primary flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] py-3 font-bold text-[var(--on-accent)] disabled:opacity-60"
          >
            {save.isPending && <Loader2 size={16} aria-hidden className="animate-spin" />}
            {save.isPending ? t.saving : t.saveSettings}
          </button>
        </div>
        {provider !== "builtin" && savedHint && (
          <button
            type="button"
            onClick={() => save.mutate(true)}
            disabled={save.isPending}
            className="mt-2 w-full rounded-full py-2 text-sm font-medium text-red-600 disabled:opacity-60"
          >
            {t.clearSavedKey(t.providerLabels[provider])}
          </button>
        )}
        <p className="mt-3 text-xs leading-relaxed text-[var(--dim)]">{t.settingsFootnote}</p>
      </div>
    </div>
  );
}

function AddDealSheet({
  t,
  onClose,
  onDone,
}: {
  t: Strings;
  onClose: () => void;
  onDone: () => void;
}) {
  const [name, setName] = useState("");
  const [benefit, setBenefit] = useState("");
  const [category, setCategory] = useState<Category>("ai_member");
  const [grade, setGrade] = useState<Grade>("B");
  const [originalPrice, setOriginalPrice] = useState("");
  const [conditions, setConditions] = useState("");
  const [deadline, setDeadline] = useState("");
  const [isPermanent, setIsPermanent] = useState(false);
  const [claimUrl, setClaimUrl] = useState("");
  const [error, setError] = useState<((t: Strings) => string) | null>(null);
  const [closing, setClosing] = useState(false);
  const closeTimer = useRef<number | null>(null);
  const closeThen = (done: () => void) => {
    if (closing) return;
    setClosing(true);
    closeTimer.current = window.setTimeout(done, 180);
  };
  useEffect(
    () => () => {
      if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
    },
    [],
  );

  const add = useMutation({
    mutationFn: () =>
      api.addDeal({
        name: name.trim(),
        benefit: benefit.trim(),
        category,
        grade,
        originalPrice: originalPrice.trim() || undefined,
        conditions: conditions.trim() || undefined,
        deadlineAt: isPermanent || !deadline ? null : new Date(deadline).toISOString(),
        isPermanent,
        claimUrl: claimUrl.trim(),
      }),
    onSuccess: () => closeThen(onDone),
    onError: () => setError(() => (t: Strings) => t.addErrorSave),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError(() => (t: Strings) => t.addErrorName);
    if (!benefit.trim()) return setError(() => (t: Strings) => t.addErrorBenefit);
    if (!claimUrl.trim()) return setError(() => (t: Strings) => t.addErrorClaimUrl);
    setError(null);
    add.mutate();
  };

  const inputCls =
    "w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-base outline-none focus:border-[var(--accent)]";

  return (
    <div className={`sheet-backdrop ${closing ? "is-closing" : ""} fixed inset-0 z-50 flex items-end bg-black/50 sm:items-center sm:justify-center`} role="dialog" aria-label={t.addTitle}>
      <form
        onSubmit={submit}
        className="sheet-panel max-h-[92dvh] w-full overflow-y-auto rounded-t-2xl bg-[var(--surface)] p-5 pb-safe sm:max-w-md sm:rounded-2xl"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">{t.addTitle}</h2>
          <button type="button" onClick={() => closeThen(onClose)} aria-label={t.close} className="rounded-full p-2">
            <X size={20} aria-hidden />
          </button>
        </div>

        <div className="mt-3 grid gap-3">
          <label className="grid gap-1 text-sm font-medium">
            {t.fieldName}
            <input {...FIELDS.addDeal.name} aria-label={t.fieldName} value={name} onChange={(e) => setName(e.target.value)} placeholder={t.fieldNamePlaceholder} className={inputCls} />
          </label>
          <label className="grid gap-1 text-sm font-medium">
            {t.fieldBenefit}
            <input {...FIELDS.addDeal.benefit} aria-label={t.fieldBenefit} value={benefit} onChange={(e) => setBenefit(e.target.value)} placeholder={t.fieldBenefitPlaceholder} className={inputCls} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1 text-sm font-medium">
              {t.category}
              <select aria-label={t.category} value={category} onChange={(e) => setCategory(e.target.value as Category)} className={inputCls}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{t.categoryLabels[c]}</option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium">
              {t.grade}
              <select aria-label={t.grade} value={grade} onChange={(e) => setGrade(e.target.value as Grade)} className={inputCls}>
                {GRADES.map((g) => (
                  <option key={g} value={g}>{t.gradeLabel(g)}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="grid gap-1 text-sm font-medium">
            {t.fieldOriginalPrice}
            <input {...FIELDS.addDeal.originalPrice} aria-label={t.fieldOriginalPriceAria} value={originalPrice} onChange={(e) => setOriginalPrice(e.target.value)} placeholder={t.fieldOriginalPricePlaceholder} className={inputCls} />
          </label>
          <label className="grid gap-1 text-sm font-medium">
            {t.fieldConditions}
            <input {...FIELDS.addDeal.conditions} aria-label={t.fieldConditionsAria} value={conditions} onChange={(e) => setConditions(e.target.value)} placeholder={t.fieldConditionsPlaceholder} className={inputCls} />
          </label>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={isPermanent} onChange={(e) => setIsPermanent(e.target.checked)} className="h-5 w-5" />
            {t.fieldPermanent}
          </label>
          {!isPermanent && (
            <label className="grid gap-1 text-sm font-medium">
              {t.fieldDeadline}
              <input aria-label={t.fieldDeadlineAria} type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} className={inputCls} />
            </label>
          )}
          <label className="grid gap-1 text-sm font-medium">
            {t.fieldClaimUrl}
            <input {...FIELDS.addDeal.claimUrl} aria-label={t.fieldClaimUrl} value={claimUrl} onChange={(e) => setClaimUrl(e.target.value)} placeholder="https://…" className={inputCls} />
          </label>
        </div>

        {error && (
          <p key={error(t)} role="alert" className="notice-in mt-3 text-sm text-red-600">
            {error(t)}
          </p>
        )}
        <button
          type="submit"
          disabled={add.isPending}
          aria-busy={add.isPending}
          className="btn-primary mt-4 flex w-full items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] py-3 font-bold text-[var(--on-accent)] disabled:opacity-60"
        >
          {add.isPending && <Loader2 size={16} aria-hidden className="animate-spin" />}
          {add.isPending ? t.saving : t.addSubmit}
        </button>
      </form>
    </div>
  );
}
