import type { RecurringActivity, Task } from "./store";
import { addDays, dayDiff, getGregorianToday, getJalaliMonthKey, toShamsi } from "./shamsi";

export type ShiftDays = 1 | 2 | 3;

export const MONTHLY_QUOTA_MAX = 5;
export const POSTPONE_COSTS: Record<ShiftDays, number> = {
  1: 1,
  2: 3,
  3: 4,
};
export const MIN_REASON_LENGTH = 5;
export const MIN_REASON_WORDS = 2;

export interface PostponeChainSelection {
  id: string;
  activityId: string | null; // null => همه اکتیویتی‌ها
  activityName: string;
  tags: string[]; // حداقل ۱ هشتگ الزامی
  startDate: string; // YYYY-MM-DD
}

export interface PostponeHistoryChainSummary {
  activityId: string | null;
  activityName: string;
  tags: string[];
  startDate: string;
  taskCount: number;
}

export interface PostponeHistoryEntry {
  id: string;
  date: string; // YYYY-MM-DD (Gregorian)
  shamsiDate: string;
  shamsiMonthKey: string; // YYYY-MM (Shamsi)
  chains: PostponeHistoryChainSummary[];
  taskIds: string[];
  taskCount: number;
  shiftDays: ShiftDays;
  quotaCost: number;
  reason: string;
  dateRangeFrom: string | null;
  dateRangeTo: string | null;
  createdAt: number;
}

export interface PostponeState {
  monthKey: string;
  remainingTokens: number;
  lastPostponeDate: string | null;
  history: PostponeHistoryEntry[];
}

export interface ShiftOptionStatus {
  days: ShiftDays;
  cost: number;
  enabled: boolean;
}

export interface QueuedTaskPreview {
  task: Task;
  effectiveDate: string;
  matchedTags: string[];
}

export interface ResolvedQueueResult {
  tasks: QueuedTaskPreview[];
  chainCounts: Record<string, number>;
  dateRangeFrom: string | null;
  dateRangeTo: string | null;
}

export function isValidIsoDate(val: unknown): val is string {
  return typeof val === "string" && /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
}

export function isOpenTask(task: Pick<Task, "status">): boolean {
  return task.status === "todo" || task.status === "in_progress";
}

export function getEffectiveTaskDate(task: Pick<Task, "scheduled_date">, fallbackToday: string): string {
  if (isValidIsoDate(task.scheduled_date)) {
    return task.scheduled_date.trim();
  }
  return fallbackToday;
}

export function createDefaultPostponeState(currentMonthKey: string = getJalaliMonthKey()): PostponeState {
  return {
    monthKey: currentMonthKey,
    remainingTokens: MONTHLY_QUOTA_MAX,
    lastPostponeDate: null,
    history: [],
  };
}

function sanitizeHistoryEntry(raw: unknown): PostponeHistoryEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const date = isValidIsoDate(obj.date) ? obj.date.trim() : null;
  if (!date) return null;

  const shiftDays: ShiftDays =
    obj.shiftDays === 1 || obj.shiftDays === 2 || obj.shiftDays === 3 ? obj.shiftDays : 1;
  const quotaCost =
    typeof obj.quotaCost === "number" && Number.isFinite(obj.quotaCost)
      ? Math.max(1, Math.round(obj.quotaCost))
      : POSTPONE_COSTS[shiftDays];

  const rawChains = Array.isArray(obj.chains) ? obj.chains : [];
  const chains: PostponeHistoryChainSummary[] = rawChains
    .map((c) => {
      if (!c || typeof c !== "object") return null;
      const item = c as Record<string, unknown>;
      const tags = Array.isArray(item.tags)
        ? item.tags.filter((t): t is string => typeof t === "string" && t.trim().length > 0).map((t) => t.trim())
        : [];
      return {
        activityId: typeof item.activityId === "string" ? item.activityId : null,
        activityName: typeof item.activityName === "string" && item.activityName.trim() ? item.activityName.trim() : "همه اکتیویتی‌ها",
        tags,
        startDate: isValidIsoDate(item.startDate) ? item.startDate.trim() : date,
        taskCount: typeof item.taskCount === "number" && Number.isFinite(item.taskCount) ? Math.max(0, Math.round(item.taskCount)) : 0,
      };
    })
    .filter((x): x is PostponeHistoryChainSummary => x !== null);

  const taskIds = Array.isArray(obj.taskIds)
    ? obj.taskIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
    : [];

  return {
    id: typeof obj.id === "string" && obj.id.trim() ? obj.id : `postpone_${date}_${Math.random().toString(36).slice(2, 8)}`,
    date,
    shamsiDate: typeof obj.shamsiDate === "string" && obj.shamsiDate.trim() ? obj.shamsiDate : toShamsi(date),
    shamsiMonthKey:
      typeof obj.shamsiMonthKey === "string" && /^\d{4}-\d{2}$/.test(obj.shamsiMonthKey)
        ? obj.shamsiMonthKey
        : getJalaliMonthKey(date),
    chains,
    taskIds,
    taskCount:
      typeof obj.taskCount === "number" && Number.isFinite(obj.taskCount)
        ? Math.max(0, Math.round(obj.taskCount))
        : taskIds.length,
    shiftDays,
    quotaCost,
    reason: typeof obj.reason === "string" ? obj.reason : "",
    dateRangeFrom: isValidIsoDate(obj.dateRangeFrom) ? obj.dateRangeFrom.trim() : null,
    dateRangeTo: isValidIsoDate(obj.dateRangeTo) ? obj.dateRangeTo.trim() : null,
    createdAt: typeof obj.createdAt === "number" && Number.isFinite(obj.createdAt) ? obj.createdAt : Date.now(),
  };
}

export function normalizePostponeState(
  raw: unknown,
  currentMonthKey: string = getJalaliMonthKey()
): PostponeState {
  if (!raw || typeof raw !== "object") {
    return createDefaultPostponeState(currentMonthKey);
  }

  const obj = raw as Record<string, unknown>;
  const rawHistory = Array.isArray(obj.history) ? obj.history : [];
  const history = rawHistory
    .map(sanitizeHistoryEntry)
    .filter((entry): entry is PostponeHistoryEntry => entry !== null)
    .sort((a, b) => b.createdAt - a.createdAt);

  const lastPostponeDate = isValidIsoDate(obj.lastPostponeDate)
    ? obj.lastPostponeDate.trim()
    : history[0]?.date ?? null;

  const storedMonthKey = typeof obj.monthKey === "string" ? obj.monthKey.trim() : "";

  // Auto-reset quota to 5/5 at the start of every new Shamsi month
  if (storedMonthKey !== currentMonthKey) {
    return {
      monthKey: currentMonthKey,
      remainingTokens: MONTHLY_QUOTA_MAX,
      lastPostponeDate,
      history,
    };
  }

  const rawTokens = typeof obj.remainingTokens === "number" && Number.isFinite(obj.remainingTokens)
    ? Math.round(obj.remainingTokens)
    : MONTHLY_QUOTA_MAX;

  return {
    monthKey: currentMonthKey,
    remainingTokens: Math.max(0, Math.min(MONTHLY_QUOTA_MAX, rawTokens)),
    lastPostponeDate,
    history,
  };
}

export function getAvailableTagsForActivity(
  tasks: Task[],
  activityId: string | null
): Array<{ tag: string; count: number }> {
  const counts = new Map<string, number>();

  for (const task of tasks) {
    if (!isOpenTask(task)) continue;
    if (activityId !== null && task.activity_id !== activityId) continue;

    const seenInTask = new Set<string>();
    for (const rawTag of task.tags || []) {
      if (typeof rawTag !== "string") continue;
      const clean = rawTag.trim();
      if (!clean || seenInTask.has(clean)) continue;
      seenInTask.add(clean);
      counts.set(clean, (counts.get(clean) || 0) + 1);
    }
  }

  return Array.from(counts.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "fa"));
}

export function getChainMatchingTasks(
  tasks: Task[],
  activityId: string | null,
  selectedTags: string[],
  startDate?: string,
  todayDate: string = getGregorianToday()
): Task[] {
  const cleanTags = Array.from(
    new Set(
      selectedTags
        .filter((t): t is string => typeof t === "string")
        .map((t) => t.trim())
        .filter(Boolean)
    )
  );
  if (cleanTags.length === 0) return [];

  const tagSet = new Set(cleanTags);
  const validStart = isValidIsoDate(startDate) ? startDate.trim() : null;

  return tasks
    .filter((task) => {
      if (!isOpenTask(task)) return false;
      if (activityId !== null && task.activity_id !== activityId) return false;
      const taskTags = (task.tags || []).map((t) => (typeof t === "string" ? t.trim() : "")).filter(Boolean);
      const hasAnySelectedTag = taskTags.some((t) => tagSet.has(t));
      if (!hasAnySelectedTag) return false;
      if (validStart) {
        const effDate = getEffectiveTaskDate(task, todayDate);
        if (effDate < validStart) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const da = getEffectiveTaskDate(a, todayDate);
      const db = getEffectiveTaskDate(b, todayDate);
      return da.localeCompare(db) || a.title.localeCompare(b.title, "fa");
    });
}

export function getDefaultChainStartDate(
  tasks: Task[],
  activityId: string | null,
  selectedTags: string[],
  todayDate: string = getGregorianToday()
): string {
  const matched = getChainMatchingTasks(tasks, activityId, selectedTags, undefined, todayDate);
  if (matched.length === 0) return todayDate;
  return getEffectiveTaskDate(matched[0], todayDate);
}

export function resolveQueuedTasks(
  tasks: Task[],
  chains: PostponeChainSelection[],
  todayDate: string = getGregorianToday()
): ResolvedQueueResult {
  const map = new Map<string, QueuedTaskPreview>();
  const chainCounts: Record<string, number> = {};

  for (const chain of chains) {
    const matched = getChainMatchingTasks(
      tasks,
      chain.activityId,
      chain.tags,
      chain.startDate,
      todayDate
    );
    chainCounts[chain.id] = matched.length;
    const selectedTagSet = new Set(chain.tags.map((t) => t.trim()));

    for (const task of matched) {
      const effDate = getEffectiveTaskDate(task, todayDate);
      const taskMatchingTags = (task.tags || [])
        .map((t) => (typeof t === "string" ? t.trim() : ""))
        .filter((t) => t && selectedTagSet.has(t));

      const existing = map.get(task.id);
      if (existing) {
        const mergedTags = Array.from(new Set([...existing.matchedTags, ...taskMatchingTags]));
        existing.matchedTags = mergedTags;
      } else {
        map.set(task.id, {
          task,
          effectiveDate: effDate,
          matchedTags: taskMatchingTags,
        });
      }
    }
  }

  const ordered = Array.from(map.values()).sort(
    (a, b) =>
      a.effectiveDate.localeCompare(b.effectiveDate) ||
      a.task.title.localeCompare(b.task.title, "fa")
  );

  return {
    tasks: ordered,
    chainCounts,
    dateRangeFrom: ordered.length > 0 ? ordered[0].effectiveDate : null,
    dateRangeTo: ordered.length > 0 ? ordered[ordered.length - 1].effectiveDate : null,
  };
}

export function isDailyLimitReached(state: PostponeState, todayDate: string = getGregorianToday()): boolean {
  if (state.lastPostponeDate === todayDate) return true;
  return state.history.some((entry) => entry.date === todayDate);
}

export function getTodayPostponementEntry(
  state: PostponeState,
  todayDate: string = getGregorianToday()
): PostponeHistoryEntry | null {
  return state.history.find((entry) => entry.date === todayDate) || null;
}

export function getConsecutivePostponeStreakDays(
  state: PostponeState,
  todayDate: string = getGregorianToday()
): number {
  const dates = new Set(state.history.map((h) => h.date));
  if (state.lastPostponeDate) {
    dates.add(state.lastPostponeDate);
  }

  let streak = 0;
  let offset = -1;
  while (true) {
    const checkDate = addDays(todayDate, offset);
    if (dates.has(checkDate)) {
      streak += 1;
      offset -= 1;
    } else {
      break;
    }
  }
  return streak;
}

export function isReasonValid(reason: string): boolean {
  const trimmed = reason.trim();
  if (trimmed.length < MIN_REASON_LENGTH) return false;
  const words = trimmed.split(/\s+/).filter(Boolean);
  return words.length >= MIN_REASON_WORDS;
}

export function getAvailableShiftOptions(remainingTokens: number): ShiftOptionStatus[] {
  const daysList: ShiftDays[] = [1, 2, 3];
  return daysList.map((days) => ({
    days,
    cost: POSTPONE_COSTS[days],
    enabled: remainingTokens >= POSTPONE_COSTS[days],
  }));
}

export function getQuotaRestrictionMessage(remainingTokens: number): string | null {
  if (remainingTokens <= 0) {
    return "سهمیه ماهانه شما به پایان رسیده است و تا آغاز ماه شمسی بعدی امکان تعویق جدید وجود ندارد.";
  }
  if (remainingTokens < POSTPONE_COSTS[2]) {
    return "با سهمیه باقی‌مانده، در حال حاضر فقط امکان تعویق +۱ روزه (۱ سهمیه) فعال است و گزینه‌های +۲ و +۳ روزه قفل شده‌اند.";
  }
  if (remainingTokens < POSTPONE_COSTS[3]) {
    return "با سهمیه باقی‌مانده، گزینه +۳ روزه (نیازمند ۴ سهمیه) غیرفعال است و فقط گزینه‌های +۱ و +۲ روزه در دسترس هستند.";
  }
  return null;
}

export function getActivityDisplayName(
  activities: RecurringActivity[],
  activityId: string | null
): string {
  if (!activityId) return "همه اکتیویتی‌ها";
  const found = activities.find((a) => a.id === activityId);
  return found ? found.name : "اکتیویتی انتخاب‌شده";
}

export interface ExecutePostponementParams {
  chains: PostponeChainSelection[];
  shiftDays: ShiftDays;
  reason: string;
  consecutiveConfirmed: boolean;
  todayDate?: string;
  nowMs?: number;
}

export type ExecutePostponementResult =
  | {
      ok: true;
      nextTasks: Task[];
      nextState: PostponeState;
      entry: PostponeHistoryEntry;
    }
  | {
      ok: false;
      error: string;
    };

export function executeChainPostponement(
  tasks: Task[],
  rawState: PostponeState,
  params: ExecutePostponementParams
): ExecutePostponementResult {
  const todayDate = params.todayDate || getGregorianToday();
  const currentMonthKey = getJalaliMonthKey(todayDate);
  const state = normalizePostponeState(rawState, currentMonthKey);
  const nowMs = params.nowMs ?? Date.now();

  if (isDailyLimitReached(state, todayDate)) {
    return {
      ok: false,
      error: "سهم مجاز روزانه (۱ بار تعویق در روز) امروز مصرف شده است و تا فردا امکان تعویق مجدد وجود ندارد.",
    };
  }

  if (params.chains.length === 0) {
    return {
      ok: false,
      error: "ابتدا حداقل یک زنجیره دارای هشتگ را به لیست تعویق اضافه کنید.",
    };
  }

  const resolved = resolveQueuedTasks(tasks, params.chains, todayDate);
  if (resolved.tasks.length === 0) {
    return {
      ok: false,
      error: "هیچ تسک بازی در زنجیره‌های انتخاب‌شده یافت نشد.",
    };
  }

  const alreadyPostponedToday = resolved.tasks.filter(
    (item) => item.task.last_postponed_on === todayDate
  );
  if (alreadyPostponedToday.length > 0) {
    return {
      ok: false,
      error: "برخی از تسک‌های این زنجیره امروز یک‌بار جابه‌جا شده‌اند و امکان تعویق دوباره آن‌ها در امروز وجود ندارد.",
    };
  }

  const cost = POSTPONE_COSTS[params.shiftDays];
  if (state.remainingTokens < cost) {
    return {
      ok: false,
      error: "سهمیه ماهانه شما برای این میزان تعویق کافی نیست.",
    };
  }

  if (!isReasonValid(params.reason)) {
    return {
      ok: false,
      error: "نوشتن علت تعویق (حداقل ۲ کلمه و ۵ کاراکتر) الزامی است.",
    };
  }

  const streakDays = getConsecutivePostponeStreakDays(state, todayDate);
  if (streakDays >= 1 && !params.consecutiveConfirmed) {
    return {
      ok: false,
      error: "لطفاً ابتدا چک‌باکس تایید شرایط اضطراری برای روزهای متوالی را علامت بزنید.",
    };
  }

  const targetDateMap = new Map<string, string>();
  for (const item of resolved.tasks) {
    targetDateMap.set(item.task.id, addDays(item.effectiveDate, params.shiftDays));
  }

  const nextTasks = tasks.map((task) => {
    const shiftedDate = targetDateMap.get(task.id);
    if (!shiftedDate) return task;
    // Only scheduled_date and last_postponed_on are modified; all timings, intervals, subtask_timings, timeline_date remain untouched.
    return {
      ...task,
      scheduled_date: shiftedDate,
      last_postponed_on: todayDate,
      updated_at: nowMs,
    };
  });

  const entry: PostponeHistoryEntry = {
    id: `postpone_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
    date: todayDate,
    shamsiDate: toShamsi(todayDate),
    shamsiMonthKey: currentMonthKey,
    chains: params.chains.map((c) => ({
      activityId: c.activityId,
      activityName: c.activityName,
      tags: [...c.tags],
      startDate: c.startDate,
      taskCount: resolved.chainCounts[c.id] || 0,
    })),
    taskIds: resolved.tasks.map((item) => item.task.id),
    taskCount: resolved.tasks.length,
    shiftDays: params.shiftDays,
    quotaCost: cost,
    reason: params.reason.trim(),
    dateRangeFrom: resolved.dateRangeFrom,
    dateRangeTo: resolved.dateRangeTo,
    createdAt: nowMs,
  };

  const nextState: PostponeState = {
    monthKey: currentMonthKey,
    remainingTokens: state.remainingTokens - cost,
    lastPostponeDate: todayDate,
    history: [entry, ...state.history],
  };

  return {
    ok: true,
    nextTasks,
    nextState,
    entry,
  };
}

export function getHistoryForMonth(state: PostponeState, monthKey: string): PostponeHistoryEntry[] {
  return state.history.filter((entry) => entry.shamsiMonthKey === monthKey);
}

export function formatDateRangeLabel(from: string | null, to: string | null): string {
  if (!from) return "";
  if (!to || from === to) return toShamsi(from);
  return `از ${toShamsi(from)} تا ${toShamsi(to)}`;
}

export function getDayOffsetDiff(fromDate: string, toDate: string): number {
  return dayDiff(fromDate, toDate);
}
