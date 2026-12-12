import { getApiBaseUrl } from "./sync";
import {
  CallScenario,
  CallScenarioStore,
  CallScheduleType,
  CallStep,
  CallStepType,
  CallTriggerMode,
  Habit,
  HabitGroupStore,
  HabitStore,
  MotivationStore,
  NoteFolderStore,
  NoteStore,
  PlannerEntry,
  PlannerPreset,
  PlannerPresetStore,
  PlannerStore,
  PostponeStore,
  RecurringActivityStore,
  Task,
  TaskInterval,
  TaskStore,
  TimelineEntryStore,
  TopicStore,
  WeekdayIndex,
  calculateHabitStreak,
  computeHabitPeriodStats,
  formatHabitWeekdaysPersian,
  isDailyHabitSchedule,
  isHabitScheduledForDate,
  normalizeHabitWeekdays,
  sanitizeScheduleHistory,
} from "./store";
import { getCallRuntimeMeta } from "./callScenarios";
import {
  TaharatStore,
  formatDurationPersian,
  formatShamsiDateTime,
} from "./taharat";
import {
  MONTH_NAMES,
  addDays,
  dayDiff,
  daysInJalaliMonth,
  getGregorianToday,
  getTodayJalali,
  gregorianToJalali,
  jalaliToGregorian,
  timeToMinutes,
  toPersianDigits,
  toShamsi,
  todayShamsi,
  todayShamsiShort,
  toShamsiShort,
} from "./shamsi";
import {
  hasTimeSlotEnded,
  parseMinutesValue,
  resolvePlannerTimerLane,
} from "./plannerTimer";
import { AppSettingsService } from "./appSettings";
import { getHistoryForMonth, isValidIsoDate } from "./postpone";
import {
  getSubtaskLiveSeconds,
  parseDescriptionLines,
  reconcileEditedDescriptionSubtasks,
} from "./subtaskTiming";

export type AiMemoryCategory =
  | "timing"
  | "efficiency"
  | "excuse"
  | "promise"
  | "routine"
  | "insight";

export type AiMemoryStatus = "hypothesis" | "confirmed";

export interface AiMemoryItem {
  id: string;
  category: AiMemoryCategory;
  date: string;
  text: string;
  confidence: number;
  status: AiMemoryStatus;
  sensitive?: boolean;
  updatedAt: number;
}

export interface AiMemoryChangeEvent {
  id: string;
  op: "added" | "updated" | "merged" | "removed";
  itemId: string;
  category: AiMemoryCategory;
  text: string;
  previousText?: string;
  status: AiMemoryStatus;
  previousStatus?: AiMemoryStatus;
  oldConfidence?: number;
  newConfidence?: number;
}

export interface AiMemoryUpdateOp {
  op: "add" | "update" | "merge" | "remove";
  targetId?: string;
  mergeIds?: string[];
  category: AiMemoryCategory;
  text: string;
  confidence: number;
  status: AiMemoryStatus;
  sensitive?: boolean;
}

export const MAX_AI_MEMORY_ITEMS = 100;
export const AI_MEMORY_CACHE_KEY = "focusflow_ai_memory_cache";
export const AI_MEMORY_DIRTY_KEY = "focusflow_ai_memory_dirty";
export const AI_MEMORY_UPDATED_EVENT = "focusflow-ai-memory-updated";
export const AI_STRICT_MODE_KEY = "focusflow_ai_strict_mode";
export const AI_LAST_ARCHIVED_MONTH_KEY = "focusflow_last_archived_month";

const LEGACY_AI_STORAGE_KEYS = [
  "focusflow_ai_settings",
  "focusflow_ai_daily_chat",
  "focusflow_ai_chat_history",
  "focusflow_ai_api_key",
  "focusflow_gemini_api_key",
] as const;

let legacyStorageCleaned = false;

export function cleanupLegacyAiStorage(): void {
  if (legacyStorageCleaned || typeof localStorage === "undefined") return;
  legacyStorageCleaned = true;
  try {
    for (const key of LEGACY_AI_STORAGE_KEYS) {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage removal errors
  }
}

cleanupLegacyAiStorage();

export const AI_MEMORY_CATEGORY_LABELS: Record<AiMemoryCategory, string> = {
  timing: "زمان‌سنجی",
  efficiency: "بهره‌وری",
  excuse: "بهانه/تعویق",
  promise: "قول و تعهد",
  routine: "روتین/محدودیت",
  insight: "نکته کلیدی",
};

const VALID_CATEGORIES = new Set<AiMemoryCategory>([
  "timing",
  "efficiency",
  "excuse",
  "promise",
  "routine",
  "insight",
]);

const MEMORY_TIMEOUT_MS = 8000;

function generateId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function buildApiUrl(path: string): string {
  const base = getApiBaseUrl();
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  return base ? `${base}${cleanPath}` : cleanPath;
}

const TIMEOUT_ERROR_MESSAGE = "زمان انتظار پاسخ تمام شد؛ دوباره تلاش کنید";

export function isAbortOrTimeoutError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === "string") {
    return /abort|request_timeout|timeout/i.test(err);
  }
  if (typeof err === "object") {
    const e = err as Record<string, any>;
    const msg = String(e?.message || e?.reason?.message || e?.cause?.message || "");
    const name = String(e?.name || e?.cause?.name || "");
    return (
      name === "AbortError" ||
      name === "TimeoutError" ||
      msg === "REQUEST_TIMEOUT" ||
      /signal is aborted|aborted without reason|request_timeout|the user aborted a request/i.test(msg)
    );
  }
  return false;
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error("REQUEST_TIMEOUT")),
    timeoutMs
  );
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } catch (err) {
    if (controller.signal.aborted || isAbortOrTimeoutError(err)) {
      throw new Error(TIMEOUT_ERROR_MESSAGE);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function copyTextSafely(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below for Android WebView / restricted contexts
    }
  }

  if (typeof document === "undefined") return false;
  let textarea: HTMLTextAreaElement | null = null;
  try {
    textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.left = "-9999px";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    return Boolean(ok);
  } catch {
    return false;
  } finally {
    if (textarea && textarea.parentNode) {
      textarea.parentNode.removeChild(textarea);
    }
  }
}

export function normalizeCategory(raw: unknown): AiMemoryCategory {
  if (typeof raw === "string" && VALID_CATEGORIES.has(raw as AiMemoryCategory)) {
    return raw as AiMemoryCategory;
  }
  return "insight";
}

export function clampConfidence(raw: unknown, fallback: number = 5): number {
  const num = Math.round(Number(raw));
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(10, num));
}

export function sanitizeMemoryItems(rawItems: unknown): AiMemoryItem[] {
  if (!Array.isArray(rawItems)) return [];
  const result: AiMemoryItem[] = [];
  const seenIds = new Set<string>();
  const defaultDate = todayShamsiShort();

  for (const raw of rawItems) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const text = typeof obj.text === "string" ? obj.text.trim() : "";
    if (!text) continue;
    const id =
      typeof obj.id === "string" && obj.id.trim()
        ? obj.id.trim()
        : generateId("mem");
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const status: AiMemoryStatus =
      obj.status === "confirmed" ? "confirmed" : "hypothesis";
    const confidence = clampConfidence(
      obj.confidence,
      status === "confirmed" ? 10 : 5
    );
    const date =
      typeof obj.date === "string" && obj.date.trim()
        ? obj.date.trim()
        : defaultDate;
    const updatedAt =
      Number.isFinite(Number(obj.updatedAt)) && Number(obj.updatedAt) > 0
        ? Number(obj.updatedAt)
        : Date.now();

    const item: AiMemoryItem = {
      id,
      category: normalizeCategory(obj.category),
      date,
      text,
      confidence,
      status,
      updatedAt,
    };
    if (obj.sensitive === true) {
      item.sensitive = true;
    }
    result.push(item);
    if (result.length >= MAX_AI_MEMORY_ITEMS) break;
  }

  return result;
}

export function getCachedAiMemory(): AiMemoryItem[] {
  cleanupLegacyAiStorage();
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(AI_MEMORY_CACHE_KEY);
    if (!raw) return [];
    return sanitizeMemoryItems(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function setCachedAiMemory(items: AiMemoryItem[]): AiMemoryItem[] {
  const sanitized = sanitizeMemoryItems(items).slice(0, MAX_AI_MEMORY_ITEMS);
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(AI_MEMORY_CACHE_KEY, JSON.stringify(sanitized));
    } catch {}
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(AI_MEMORY_UPDATED_EVENT, { detail: sanitized }));
  }
  return sanitized;
}

function isMemoryDirty(): boolean {
  if (typeof localStorage === "undefined") return false;
  return localStorage.getItem(AI_MEMORY_DIRTY_KEY) === "true";
}

function setMemoryDirty(dirty: boolean): void {
  if (typeof localStorage === "undefined") return;
  try {
    if (dirty) {
      localStorage.setItem(AI_MEMORY_DIRTY_KEY, "true");
    } else {
      localStorage.removeItem(AI_MEMORY_DIRTY_KEY);
    }
  } catch {}
}

export async function fetchAiMemory(): Promise<AiMemoryItem[]> {
  cleanupLegacyAiStorage();
  const cached = getCachedAiMemory();
  const memoryUrl = buildApiUrl("/api/ai/memory");

  if (isMemoryDirty()) {
    try {
      const pushRes = await fetchWithTimeout(
        memoryUrl,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({ items: cached }),
        },
        MEMORY_TIMEOUT_MS
      );
      if (pushRes.ok) {
        const pushJson = await pushRes.json().catch(() => null);
        setMemoryDirty(false);
        return setCachedAiMemory(pushJson?.items ?? cached);
      }
    } catch {
      return cached;
    }
  }

  try {
    const res = await fetchWithTimeout(
      `${memoryUrl}?t=${Date.now()}`,
      {
        method: "GET",
        cache: "no-store",
      },
      MEMORY_TIMEOUT_MS
    );
    if (!res.ok) {
      return cached;
    }
    const json = await res.json().catch(() => null);
    if (json && Array.isArray(json.items)) {
      const sanitized = setCachedAiMemory(json.items);
      setMemoryDirty(false);
      return sanitized;
    }
    return cached;
  } catch {
    return cached;
  }
}

export async function saveAiMemory(items: AiMemoryItem[]): Promise<AiMemoryItem[]> {
  const sanitized = setCachedAiMemory(items);
  const memoryUrl = buildApiUrl("/api/ai/memory");

  try {
    const res = await fetchWithTimeout(
      memoryUrl,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ items: sanitized }),
      },
      MEMORY_TIMEOUT_MS
    );
    if (res.ok) {
      const json = await res.json().catch(() => null);
      setMemoryDirty(false);
      return setCachedAiMemory(json?.items ?? sanitized);
    }
    setMemoryDirty(true);
    return sanitized;
  } catch {
    setMemoryDirty(true);
    return sanitized;
  }
}

function enforceMemoryCap(items: AiMemoryItem[]): AiMemoryItem[] {
  if (items.length <= MAX_AI_MEMORY_ITEMS) return items;
  const copy = [...items];
  while (copy.length > MAX_AI_MEMORY_ITEMS) {
    let dropIdx = -1;
    let oldestHypoTime = Infinity;
    for (let i = 0; i < copy.length; i++) {
      if (copy[i].status !== "confirmed" && copy[i].updatedAt < oldestHypoTime) {
        oldestHypoTime = copy[i].updatedAt;
        dropIdx = i;
      }
    }
    if (dropIdx === -1) {
      let oldestTime = Infinity;
      for (let i = 0; i < copy.length; i++) {
        if (copy[i].updatedAt < oldestTime) {
          oldestTime = copy[i].updatedAt;
          dropIdx = i;
        }
      }
    }
    if (dropIdx === -1) dropIdx = 0;
    copy.splice(dropIdx, 1);
  }
  return copy;
}

export function applyMemoryUpdates(
  currentItems: AiMemoryItem[],
  updates: AiMemoryUpdateOp[]
): { nextItems: AiMemoryItem[]; changes: AiMemoryChangeEvent[] } {
  if (!Array.isArray(updates) || updates.length === 0) {
    return { nextItems: currentItems, changes: [] };
  }

  let next = currentItems.map((item) => ({ ...item }));
  const changes: AiMemoryChangeEvent[] = [];
  const todayDate = todayShamsiShort();

  for (const rawOp of updates) {
    if (!rawOp || typeof rawOp !== "object") continue;
    const now = Date.now();
    const op = rawOp.op;
    const category = normalizeCategory(rawOp.category);
    const status: AiMemoryStatus =
      rawOp.status === "confirmed" ? "confirmed" : "hypothesis";
    const confidence = clampConfidence(
      rawOp.confidence,
      status === "confirmed" ? 10 : 5
    );
    const text = typeof rawOp.text === "string" ? rawOp.text.trim() : "";

    if (op === "remove") {
      if (!rawOp.targetId) continue;
      const idx = next.findIndex((i) => i.id === rawOp.targetId);
      if (idx === -1) continue;
      const removed = next[idx];
      next.splice(idx, 1);
      changes.push({
        id: generateId("chg"),
        op: "removed",
        itemId: removed.id,
        category: removed.category,
        text: removed.text,
        status: removed.status,
        oldConfidence: removed.confidence,
      });
      continue;
    }

    if (op === "merge") {
      if (!text) continue;
      const mergeIds = Array.isArray(rawOp.mergeIds)
        ? rawOp.mergeIds.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        : rawOp.targetId
          ? [rawOp.targetId]
          : [];
      const matchedItems = next.filter((i) => mergeIds.includes(i.id));
      if (matchedItems.length === 0) {
        const newId = generateId("mem");
        const created: AiMemoryItem = {
          id: newId,
          category,
          date: todayDate,
          text,
          confidence,
          status,
          ...(rawOp.sensitive ? { sensitive: true } : {}),
          updatedAt: now,
        };
        next.unshift(created);
        changes.push({
          id: generateId("chg"),
          op: "added",
          itemId: newId,
          category,
          text,
          status,
          newConfidence: confidence,
        });
        continue;
      }

      const idSet = new Set(matchedItems.map((m) => m.id));
      next = next.filter((i) => !idSet.has(i.id));
      const mergedId = matchedItems[0].id;
      const anySensitive =
        rawOp.sensitive === true || matchedItems.some((m) => m.sensitive === true);
      const mergedItem: AiMemoryItem = {
        id: mergedId,
        category,
        date: todayDate,
        text,
        confidence,
        status,
        ...(anySensitive ? { sensitive: true } : {}),
        updatedAt: now,
      };
      next.unshift(mergedItem);
      changes.push({
        id: generateId("chg"),
        op: "merged",
        itemId: mergedId,
        category,
        text,
        previousText: matchedItems.map((m) => m.text).join(" + "),
        status,
        oldConfidence: Math.round(
          matchedItems.reduce((acc, m) => acc + m.confidence, 0) /
            matchedItems.length
        ),
        newConfidence: confidence,
      });
      continue;
    }

    if (op === "update" && rawOp.targetId) {
      const idx = next.findIndex((i) => i.id === rawOp.targetId);
      if (idx !== -1) {
        const existing = next[idx];
        const nextText = text || existing.text;
        const updatedItem: AiMemoryItem = {
          ...existing,
          category,
          date: todayDate,
          text: nextText,
          confidence,
          status,
          updatedAt: now,
        };
        if (rawOp.sensitive !== undefined) {
          if (rawOp.sensitive) {
            updatedItem.sensitive = true;
          } else {
            delete updatedItem.sensitive;
          }
        }
        next[idx] = updatedItem;
        changes.push({
          id: generateId("chg"),
          op: "updated",
          itemId: existing.id,
          category,
          text: nextText,
          previousText: existing.text !== nextText ? existing.text : undefined,
          status,
          previousStatus: existing.status,
          oldConfidence: existing.confidence,
          newConfidence: confidence,
        });
        continue;
      }
    }

    if (!text) continue;
    const newId = generateId("mem");
    const newItem: AiMemoryItem = {
      id: newId,
      category,
      date: todayDate,
      text,
      confidence,
      status,
      ...(rawOp.sensitive ? { sensitive: true } : {}),
      updatedAt: now,
    };
    next.unshift(newItem);
    changes.push({
      id: generateId("chg"),
      op: "added",
      itemId: newId,
      category,
      text,
      status,
      newConfidence: confidence,
    });
  }

  return {
    nextItems: enforceMemoryCap(next),
    changes,
  };
}

export function formatMemoryForExternalAi(items: AiMemoryItem[]): string {
  const intro =
    "این اطلاعات توسط یک هوش مصنوعی دیگر از سوابق کاربر استخراج شده و وحی منزل نیست. عدد x/۱۰ نشانگر میزان اطمینان است (هر چه به ۱۰ نزدیک‌تر، مطمئن‌تر). موارد [تاییدشده] قطعی هستند، اما قبل از برنامه‌ریزی جدی بر اساس موارد [حدس AI] یا اطمینان زیر ۸/۱۰، حتماً چند سوال کوتاه برای تایید واقعی از من بپرس.";

  if (!items || items.length === 0) {
    return `${intro}\n\n- هنوز نکته‌ای در حافظه ثبت نشده است.`;
  }

  const lines = items.map((item) => {
    const catLabel = AI_MEMORY_CATEGORY_LABELS[item.category] || "نکته کلیدی";
    const statusLabel = item.status === "confirmed" ? "تاییدشده" : "حدس AI";
    const confStr = toPersianDigits(item.confidence);
    return `- [${catLabel} | ${item.date} | اطمینان: ${confStr}/۱۰ | ${statusLabel}] ${item.text}`;
  });

  return `${intro}\n\n${lines.join("\n")}`;
}

// ============================================================================
// پکیج تحلیلی ۳-مقیاسه برای AI Studio + پارس، پیش‌نمایش دقیق و اعمال امن پچ (v1)
// ============================================================================

export interface ExternalAiTaskMoveAssignment {
  taskId: string;
  title: string;
  priority: Task["priority"];
  tags: string[];
  oldDate: string;
  newDate: string;
}

export interface RescheduleOverdueAssignment {
  task: Task;
  oldDate: string;
  newDate: string;
}

export function computeRescheduleOverduePlan(params: {
  mode: "to_date" | "spread_daily";
  startDate: string;
  maxPerDay?: number;
  taskIds?: string[];
}): {
  assignments: RescheduleOverdueAssignment[];
  daysCount: number;
  missingIds: string[];
} {
  const todayGreg = getGregorianToday();
  const safeStartDate = isValidIsoDate(params.startDate)
    ? params.startDate.trim()
    : addDays(todayGreg, 1);
  const allOpen = TaskStore.list().filter((t) => t.status !== "done");
  const openById = new Map(allOpen.map((t) => [t.id, t]));
  const missingIds: string[] = [];

  let targets: Task[] = [];
  if (Array.isArray(params.taskIds) && params.taskIds.length > 0) {
    const seen = new Set<string>();
    for (const rawId of params.taskIds) {
      const id = String(rawId || "").trim();
      if (!id || seen.has(id)) continue;
      const found = openById.get(id);
      if (found) {
        seen.add(id);
        targets.push(found);
      } else {
        missingIds.push(id);
      }
    }
  } else {
    targets = allOpen.filter((t) => Boolean(t.scheduled_date && t.scheduled_date < todayGreg));
  }

  const priorityRank: Record<string, number> = { high: 0, medium: 1, low: 2 };
  targets.sort((a, b) => {
    const da = a.scheduled_date || "9999-99-99";
    const db = b.scheduled_date || "9999-99-99";
    if (da !== db) return da.localeCompare(db);
    const pa = priorityRank[a.priority] ?? 1;
    const pb = priorityRank[b.priority] ?? 1;
    if (pa !== pb) return pa - pb;
    return a.title.localeCompare(b.title, "fa");
  });

  if (targets.length === 0) {
    return { assignments: [], daysCount: 0, missingIds };
  }

  const perDay =
    params.mode === "spread_daily"
      ? Math.max(1, Math.min(30, Math.round(params.maxPerDay ?? 4)))
      : targets.length;

  const assignments: RescheduleOverdueAssignment[] = targets.map((task, idx) => {
    const dayOffset = params.mode === "spread_daily" ? Math.floor(idx / perDay) : 0;
    const newDate = addDays(safeStartDate, dayOffset);
    return {
      task,
      oldDate: task.scheduled_date || "",
      newDate,
    };
  });

  const daysCount =
    params.mode === "spread_daily" ? Math.ceil(targets.length / perDay) : 1;

  return { assignments, daysCount, missingIds };
}

export const AI_PATCH_REF_MAP_KEY = "focusflow_ai_patch_ref_map";
export const AI_PATCH_REF_TTL_MS = 24 * 60 * 60 * 1000;
const SYSTEM_HABIT_ID = "system-habit-stay-in-study";

interface PersistedPatchRefEntry {
  taskId: string;
  expiresAt: number;
}

export function getPersistedPatchRefMap(now: number = Date.now()): Record<string, string> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(AI_PATCH_REF_MAP_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};

    const result: Record<string, string> = {};
    const pruned: Record<string, PersistedPatchRefEntry> = {};
    let changed = false;

    for (const [refKey, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!refKey.trim() || !val || typeof val !== "object") {
        changed = true;
        continue;
      }
      const entry = val as Record<string, unknown>;
      const taskId = typeof entry.taskId === "string" ? entry.taskId.trim() : "";
      const expiresAt = Number(entry.expiresAt);
      if (!taskId || !Number.isFinite(expiresAt) || expiresAt <= now) {
        changed = true;
        continue;
      }
      result[refKey] = taskId;
      pruned[refKey] = { taskId, expiresAt };
    }

    if (changed) {
      if (Object.keys(pruned).length > 0) {
        localStorage.setItem(AI_PATCH_REF_MAP_KEY, JSON.stringify(pruned));
      } else {
        localStorage.removeItem(AI_PATCH_REF_MAP_KEY);
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function savePersistedPatchRefEntries(
  entries: Record<string, string>,
  now: number = Date.now()
): void {
  if (typeof localStorage === "undefined") return;
  const keys = Object.keys(entries);
  if (keys.length === 0) return;

  try {
    const existingRaw = localStorage.getItem(AI_PATCH_REF_MAP_KEY);
    const parsed = existingRaw ? JSON.parse(existingRaw) : {};
    const next: Record<string, PersistedPatchRefEntry> = {};

    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (!v || typeof v !== "object") continue;
        const rec = v as Record<string, unknown>;
        const taskId = typeof rec.taskId === "string" ? rec.taskId.trim() : "";
        const expiresAt = Number(rec.expiresAt);
        if (taskId && Number.isFinite(expiresAt) && expiresAt > now) {
          next[k] = { taskId, expiresAt };
        }
      }
    }

    for (const [refKey, taskId] of Object.entries(entries)) {
      const cleanRef = refKey.trim();
      const cleanTaskId = taskId.trim();
      if (!cleanRef || !cleanTaskId) continue;
      next[cleanRef] = { taskId: cleanTaskId, expiresAt: now + AI_PATCH_REF_TTL_MS };
    }

    localStorage.setItem(AI_PATCH_REF_MAP_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

export interface ExternalAiPatchTaskCreate {
  client_ref?: string;
  title: string;
  priority?: "low" | "medium" | "high";
  scheduled_date?: string;
  tags?: string[];
  activity_id?: string;
  activity_name?: string;
  description?: string;
}

export interface ExternalAiPatchTaskEdit {
  taskId: string;
  title?: string;
  priority?: "low" | "medium" | "high";
  scheduled_date?: string;
  description?: string;
}

export interface ExternalAiPatchTaskDelete {
  taskId: string;
  reason?: string;
}

export interface ExternalAiPatchBulkReschedule {
  tags: string[];
  shiftDays?: number;
  newScheduledDate?: string;
  taskIds?: string[];
}

export interface ExternalAiPatchPlannerSlot {
  entryId?: string;
  time_slot?: string;
  plan_main?: string;
  plan_extra?: string;
  plan_rest?: string;
  subject?: string;
  task_id?: string | null;
  habit_id?: string | null;
  actual_main?: string;
  actual_extra?: string;
  actual_rest?: string;
  is_checked?: boolean;
}

export interface ExternalAiPatchPlannerDay {
  date: string;
  mode?: "merge" | "replace_day";
  delete_entry_ids?: string[];
  slots: ExternalAiPatchPlannerSlot[];
}

export interface ExternalAiPatchPlannerPresetSlot {
  time_slot: string;
  plan_main: string;
  plan_extra?: string;
  plan_rest: string;
  subject: string;
  order?: number;
}

export interface ExternalAiPatchPlannerPreset {
  mode?: "update_active" | "create_and_activate" | "update_by_id";
  presetId?: string;
  name: string;
  activate?: boolean;
  slots: ExternalAiPatchPlannerPresetSlot[];
}

export interface ExternalAiPatchNoteFormat {
  noteId: string;
  newTitle?: string;
  newContent: string;
}

export interface ExternalAiPatchNoteCreate {
  title: string;
  content: string;
  folder_id?: string | null;
  tags?: string[];
  is_pinned?: boolean;
}

export interface ExternalAiPatchHabitOp {
  op: "add" | "update" | "delete";
  habitId?: string;
  name?: string;
  color?: string;
  group_id?: string | null;
  target_weekdays?: WeekdayIndex[];
  allow_bonus_days?: boolean;
  reminder_time?: string | null;
  reminder_enabled?: boolean;
}

export interface ExternalAiPatchSrsOp {
  op: "add" | "update" | "reschedule" | "delete";
  topicId?: string;
  title?: string;
  description?: string;
  next_review_date?: string;
  reset_stage?: boolean;
}

export interface ExternalAiPatchMotivation {
  konkur_date?: string;
  final_exams_date?: string;
  add_memories?: Array<{ title: string; description: string }>;
  delete_memory_ids?: string[];
}

export interface ExternalAiPatchRescheduleOverdue {
  mode: "to_date" | "spread_daily";
  startDate: string;
  maxPerDay?: number;
  taskIds?: string[];
}

export interface ExternalAiPatchCallStep {
  id?: string;
  text: string;
  step_type: CallStepType;
  duration_minutes?: number;
  linked_habit_id?: string | null;
  linked_task_id?: string | null;
  auto_complete_linked?: boolean;
}

export interface ExternalAiPatchCallOp {
  op: "add" | "update" | "delete";
  callId?: string;
  title?: string;
  enabled?: boolean;
  trigger_mode?: CallTriggerMode;
  time?: string;
  schedule_type?: CallScheduleType;
  weekdays?: WeekdayIndex[];
  target_date?: string;
  linked_habit_id?: string | null;
  allow_snooze?: boolean;
  snooze_minutes?: number;
  allowed_views?: string[];
  steps?: ExternalAiPatchCallStep[];
}

export interface ExternalAiPatchData {
  format: "focusflow_patch_v1" | "focusflow_patch_v2";
  summary?: string;
  create_tasks?: ExternalAiPatchTaskCreate[];
  edit_tasks: ExternalAiPatchTaskEdit[];
  delete_tasks?: ExternalAiPatchTaskDelete[];
  reschedule_overdue: ExternalAiPatchRescheduleOverdue[];
  bulk_reschedule_by_tags: ExternalAiPatchBulkReschedule[];
  update_planner: ExternalAiPatchPlannerDay[];
  update_planner_preset?: ExternalAiPatchPlannerPreset;
  format_notes: ExternalAiPatchNoteFormat[];
  create_notes?: ExternalAiPatchNoteCreate[];
  manage_habits?: ExternalAiPatchHabitOp[];
  manage_srs?: ExternalAiPatchSrsOp[];
  manage_calls?: ExternalAiPatchCallOp[];
  update_motivation?: ExternalAiPatchMotivation;
  memory_updates: AiMemoryUpdateOp[];
}

export interface ParsedExternalPatchPreviewItem<T> {
  item: T;
  valid: boolean;
  warning?: string;
  previewLabel: string;
  previewDetail?: string;
}

export interface ParsedExternalPatchResult {
  ok: boolean;
  error?: string;
  patch?: ExternalAiPatchData;
  warnings: string[];
  preview: {
    createTasks: Array<
      ParsedExternalPatchPreviewItem<ExternalAiPatchTaskCreate> & {
        cleanTags: string[];
        resolvedActivityId?: string | null;
        resolvedActivityName?: string;
        parsedSubtasks?: Array<{ text: string; isChecked: boolean }>;
      }
    >;
    editTasks: Array<
      ParsedExternalPatchPreviewItem<ExternalAiPatchTaskEdit> & {
        existingTitle?: string;
        existingTags?: string[];
        existingDate?: string;
        existingPriority?: Task["priority"];
        parsedSubtasks?: Array<{ text: string; isChecked: boolean }>;
      }
    >;
    deleteTasks: Array<
      ParsedExternalPatchPreviewItem<ExternalAiPatchTaskDelete> & {
        existingTitle?: string;
        existingDate?: string;
        existingPriority?: Task["priority"];
        existingTags?: string[];
      }
    >;
    rescheduleOverdue: Array<
      ParsedExternalPatchPreviewItem<ExternalAiPatchRescheduleOverdue> & {
        matchedTaskCount: number;
        matchedTaskTitles: string[];
        daysCount: number;
        assignments: ExternalAiTaskMoveAssignment[];
      }
    >;
    bulkReschedules: Array<
      ParsedExternalPatchPreviewItem<ExternalAiPatchBulkReschedule> & {
        matchedTaskCount: number;
        matchedTaskTitles: string[];
        assignments: ExternalAiTaskMoveAssignment[];
      }
    >;
    plannerDays: Array<
      ParsedExternalPatchPreviewItem<ExternalAiPatchPlannerDay> & {
        shamsiDate: string;
        mode: "merge" | "replace_day";
        validSlotCount: number;
        existingSlotIds: string[];
        hasExistingActualData: boolean;
        deleteEntryInfos: Array<{
          id: string;
          found: boolean;
          time_slot?: string;
          subject?: string;
        }>;
        slotRefResolutions?: Record<number, { ref: string; resolvedTitle?: string; found: boolean }>;
      }
    >;
    plannerPreset:
      | (ParsedExternalPatchPreviewItem<ExternalAiPatchPlannerPreset> & {
          totalPlanMainMinutes: number;
          totalPlanExtraMinutes: number;
          totalPlanRestMinutes: number;
          targetPresetName?: string;
          currentPresetComparison?: {
            name: string;
            totalPlanMainMinutes: number;
            totalPlanExtraMinutes: number;
            totalPlanRestMinutes: number;
            slotsCount: number;
            slots: PlannerPreset["slots"];
          } | null;
        })
      | null;
    formatNotes: Array<
      ParsedExternalPatchPreviewItem<ExternalAiPatchNoteFormat> & {
        existingTitle?: string;
        existingContent?: string;
      }
    >;
    createNotes: Array<
      ParsedExternalPatchPreviewItem<ExternalAiPatchNoteCreate> & {
        resolvedFolderId: string | null;
        folderName?: string;
        cleanTags: string[];
      }
    >;
    manageHabits: Array<
      ParsedExternalPatchPreviewItem<ExternalAiPatchHabitOp> & {
        existingName?: string;
        groupName?: string;
        scheduleLabel?: string;
        isSystemProtected?: boolean;
      }
    >;
    manageSrs: Array<
      ParsedExternalPatchPreviewItem<ExternalAiPatchSrsOp> & {
        existingTitle?: string;
        existingNextReviewDate?: string;
        existingStageLabel?: string;
      }
    >;
    manageCalls: Array<
      ParsedExternalPatchPreviewItem<ExternalAiPatchCallOp> & {
        existingTitle?: string;
        scheduleLabel?: string;
        preservedAudioCount?: number;
        stepRefResolutions?: Record<number, { ref: string; resolvedTitle?: string; found: boolean }>;
      }
    >;
    updateMotivation:
      | (ParsedExternalPatchPreviewItem<ExternalAiPatchMotivation> & {
          currentKonkurDate: string;
          currentFinalExamsDate: string;
          deleteMemoriesInfo: Array<{
            id: string;
            found: boolean;
            title?: string;
            description?: string;
          }>;
        })
      | null;
    memoryUpdates: Array<
      ParsedExternalPatchPreviewItem<AiMemoryUpdateOp> & {
        existingText?: string;
        oldConfidence?: number;
        previousStatus?: AiMemoryStatus;
      }
    >;
  };
}

export interface ExternalAiPatchSelection {
  createTasks?: boolean;
  editTasks?: boolean;
  deleteTasks?: boolean;
  selectedDeleteTaskIds?: string[];
  rescheduleOverdue?: boolean;
  bulkReschedule?: boolean;
  planner?: boolean;
  plannerPreset?: boolean;
  formatNotes?: boolean;
  createNotes?: boolean;
  manageHabits?: boolean;
  allowHabitDeletes?: boolean;
  selectedDeleteHabitIds?: string[];
  manageSrs?: boolean;
  allowSrsDeletes?: boolean;
  selectedDeleteTopicIds?: string[];
  manageCalls?: boolean;
  allowCallDeletes?: boolean;
  selectedDeleteCallIds?: string[];
  updateMotivation?: boolean;
  allowMotivationMemoryDeletes?: boolean;
  selectedDeleteMemoryIds?: string[];
  memoryUpdates?: boolean;
}

export interface ApplyExternalAiPatchResult {
  tasksCreated: number;
  tasksEdited: number;
  tasksDeleted: number;
  tasksRescheduled: number;
  plannerSlotsUpdated: number;
  plannerPresetUpdated: boolean;
  notesFormatted: number;
  notesCreated: number;
  habitsChanged: number;
  srsChanged: number;
  callsChanged: number;
  motivationUpdated: boolean;
  memoryChangesCount: number;
  createdTaskRefMap?: Record<string, string>;
  warnings: string[];
}

function readAllPlannerEntriesSafe(): PlannerEntry[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem("focusflow_planner");
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PlannerEntry[]) : [];
  } catch {
    return [];
  }
}

function normalizeTagToken(tag: string): string {
  return String(tag || "")
    .trim()
    .replace(/^#+/, "")
    .toLowerCase();
}

const DELETED_ACTIVITY_LABEL = "سایر / فعالیت حذف‌شده";

function isPlannerSlotActive(s: PlannerEntry): boolean {
  return Boolean(
    (s.plan_main || "").trim() ||
      (s.plan_extra || "").trim() ||
      (s.actual_main || "").trim() ||
      (s.actual_extra || "").trim() ||
      (s.actual_rest || "").trim() ||
      (s.subject || "").trim() ||
      s.is_checked ||
      (s.elapsed_seconds || 0) > 0
  );
}

function getLocalIsoDateFromTimestamp(ts: number): string {
  const dt = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}

function formatTaskRecentIntervals(intervals?: TaskInterval[]): string {
  if (!Array.isArray(intervals) || intervals.length === 0) return "";
  const valid = intervals
    .filter(
      (iv) =>
        iv &&
        typeof iv.started_at === "number" &&
        Number.isFinite(iv.started_at) &&
        iv.started_at > 0 &&
        typeof iv.ended_at === "number" &&
        Number.isFinite(iv.ended_at) &&
        iv.ended_at >= iv.started_at
    )
    .sort((a, b) => a.started_at - b.started_at)
    .slice(-2);
  if (valid.length === 0) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return valid
    .map((iv) => {
      const s = new Date(iv.started_at);
      const e = new Date(iv.ended_at);
      return `${pad(s.getHours())}:${pad(s.getMinutes())}-${pad(e.getHours())}:${pad(e.getMinutes())}`;
    })
    .join("، ");
}

function resolveTaskPrimarySubtaskLabel(task: Task): string | null {
  const checkableLines = parseDescriptionLines(task.description || "").filter(
    (l) => l.isCheckable
  );
  if (task.active_subtask_key) {
    const matched = checkableLines.find((l) => l.subtaskKey === task.active_subtask_key);
    const label =
      matched?.text?.trim() ||
      task.active_subtask_key.replace(/#\d+$/, "").trim();
    if (label) return label;
  }
  if (checkableLines.length > 0) {
    const nextPending = checkableLines.find((l) => !l.isChecked);
    if (nextPending?.text?.trim()) {
      return nextPending.text.trim();
    }
    const doneCount = checkableLines.filter((l) => l.isChecked).length;
    return `${doneCount}/${checkableLines.length} تکمیل`;
  }
  return null;
}

function formatTaharatReadOnlySection(nowMs: number): string {
  const state = TaharatStore.getState();
  const statusLabel = state.currentStatus === "pak" ? "پاک" : "جنابت";
  const currentElapsedMs = Math.max(0, nowMs - state.currentStartedAt);
  const currentElapsedText = formatDurationPersian(currentElapsedMs, false);
  const startedInfo = formatShamsiDateTime(state.currentStartedAt);
  const line1 = `وضعیت طهارت (فقط خواندنی — بدون امکان تغییر در پچ): ${state.currentStatus} (${statusLabel}) | مدت سپری‌شده در حالت فعلی: ${currentElapsedText} (از ${startedInfo.shortDateText} ${startedInfo.timeText})`;

  const recentEvents = state.history.slice(0, 5);
  if (recentEvents.length === 0) {
    return `${line1}\n  - ۵ رویداد اخیر: هنوز تغییری ثبت نشده است.`;
  }
  const eventTokens = recentEvents.map((ev) => {
    const startDt = formatShamsiDateTime(ev.startedAt);
    const endDt = formatShamsiDateTime(ev.endedAt);
    const dur = formatDurationPersian(Math.max(0, ev.endedAt - ev.startedAt), false);
    return `${ev.status} (${startDt.shortDateText} ${startDt.timeText}-${endDt.timeText}، ${dur})`;
  });
  return `${line1}\n  - ۵ رویداد اخیر: ${eventTokens.join(" | ")}`;
}

function getTaskDoneDate(t: Task): string {
  if (t.completed_at && Number.isFinite(t.completed_at)) {
    return getLocalIsoDateFromTimestamp(t.completed_at);
  }
  if (isValidIsoDate(t.scheduled_date)) return t.scheduled_date!;
  return isValidIsoDate(t.created_date) ? t.created_date : "";
}

function gregorianToJalaliParts(
  isoDate: string
): { jy: number; jm: number; jd: number; key: string } | null {
  if (!isValidIsoDate(isoDate)) return null;
  const [y, m, d] = isoDate.split("T")[0].split("-").map(Number);
  if (!y || !m || !d) return null;
  const [jy, jm, jd] = gregorianToJalali(y, m, d);
  return {
    jy,
    jm,
    jd,
    key: `${jy}-${String(jm).padStart(2, "0")}`,
  };
}

function getTimelineEntryMinutes(durationSeconds?: number, fromTime?: string, toTime?: string): number {
  if (durationSeconds && durationSeconds > 0) {
    return Math.round(durationSeconds / 60);
  }
  if (fromTime && toTime && /^\d{1,2}:\d{2}$/.test(fromTime) && /^\d{1,2}:\d{2}$/.test(toTime)) {
    const diff = timeToMinutes(toTime) - timeToMinutes(fromTime);
    if (diff > 0) return diff;
  }
  return 0;
}

export function formatHabitCurrentShamsiMonthLine(
  habit: Habit,
  habitGroupNameById?: Map<string, string>,
  referenceGregDate: string = getGregorianToday()
): string {
  const safeRef = isValidIsoDate(referenceGregDate)
    ? referenceGregDate.trim()
    : getGregorianToday();
  const [ry, rm, rd] = safeRef.split("-").map(Number);
  const [jy, jm, jd] = gregorianToJalali(ry, rm, rd);

  const dates = habit.completed_dates || [];
  const completedSet = new Set(dates);
  const dayTokens: string[] = [];
  const elapsedMonthDates: string[] = [];

  for (let day = 1; day <= jd; day++) {
    const iso = jalaliToGregorian(jy, jm, day);
    elapsedMonthDates.push(iso);
    const scheduled = isHabitScheduledForDate(habit, iso);
    const done = completedSet.has(iso);
    const symbol = scheduled ? (done ? "✓" : "✗") : done ? "+" : "·";
    dayTokens.push(`${String(day).padStart(2, "0")}${symbol}`);
  }

  const monthStats = computeHabitPeriodStats(habit, elapsedMonthDates);
  const last7Dates: string[] = [];
  for (let offset = -6; offset <= 0; offset++) {
    last7Dates.push(addDays(safeRef, offset));
  }
  const stats7 = computeHabitPeriodStats(habit, last7Dates);
  const streak = calculateHabitStreak(dates, habit, safeRef).streakCount;

  const metaParts = [`habitId=${habit.id}`];
  if (habit.group_id) {
    const groupName = habitGroupNameById?.get(habit.group_id);
    if (groupName) metaParts.push(`group=${groupName}`);
  }
  if (habit.is_pinned) {
    metaParts.push("pinned=true");
  }
  const history = sanitizeScheduleHistory(habit.schedule_history);
  if (!isDailyHabitSchedule(habit.target_weekdays) || history.length > 0) {
    metaParts.push(`برنامه=${formatHabitWeekdaysPersian(habit.target_weekdays)}`);
  }
  if (habit.allow_bonus_days) {
    metaParts.push("bonus=true");
  }
  if (history.length > 0) {
    const histTokens = history.map(
      (entry) =>
        `${entry.effective_from === "1970-01-01" ? "پایه" : `از ${toShamsiShort(entry.effective_from)}`}: ${formatHabitWeekdaysPersian(entry.weekdays)}`
    );
    metaParts.push(`تغییر_برنامه=[${histTokens.join(" -> ")}]`);
  }

  const monthSummary = `${monthStats.doneScheduledCount}/${monthStats.scheduledCount} (${monthStats.percentage}%)${
    monthStats.bonusDoneCount > 0 ? ` (+${monthStats.bonusDoneCount} اضافه)` : ""
  }`;
  const weekSummary = `${stats7.doneScheduledCount}/${stats7.scheduledCount}${
    stats7.bonusDoneCount > 0 ? ` (+${stats7.bonusDoneCount})` : ""
  }`;

  return `  • [${metaParts.join(" | ")}] ${habit.name}: ${dayTokens.join(" ")} | ماهانه: ${monthSummary} | ۷روزه: ${weekSummary} | استریک: ${streak} روز`;
}

export function buildExternalAiBriefing(options?: {
  selectedNoteIds?: string[];
  strictMode?: boolean;
}): string {
  const strictMode = Boolean(options?.strictMode);
  const todayGreg = getGregorianToday();
  const tomorrowGreg = addDays(todayGreg, 1);
  const dayAfterTomorrowGreg = addDays(todayGreg, 2);
  const now = new Date();
  const nowMs = now.getTime();
  const pad = (n: number) => String(n).padStart(2, "0");
  const currentTime = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const [curJy, curJm] = getTodayJalali();
  const curMonthLabel = `${MONTH_NAMES[curJm - 1] || String(curJm)} ${toPersianDigits(curJy)}`;

  const allTasks = TaskStore.list();
  const allHabits = HabitStore.list();
  const allHabitGroups = HabitGroupStore.list();
  const allTopics = TopicStore.list();
  const allNotes = NoteStore.list();
  const allNoteFolders = NoteFolderStore.list();
  const allPlanner = readAllPlannerEntriesSafe();
  const allPresets = PlannerPresetStore.list();
  const activePresetId =
    typeof localStorage !== "undefined"
      ? localStorage.getItem("focusflow_active_preset_id") || "default"
      : "default";
  const allActivities = RecurringActivityStore.list();
  const allTimeline = TimelineEntryStore.list();
  const allCalls = CallScenarioStore.list();
  const callRuntimeMeta = getCallRuntimeMeta();
  const postponeState = PostponeStore.get();
  const memory = getCachedAiMemory();
  const memories = MotivationStore.getMemories();
  const konkurDate = MotivationStore.getKonkurDate();
  const finalExamsDate = MotivationStore.getFinalExamsDate();

  const appSettings = AppSettingsService.get();
  const extraColLabel = appSettings.plannerExtraColumnLabel;
  const extraColMeaning = appSettings.plannerExtraColumnMeaning;

  // --- الف) دستورالعمل نقش و قرارداد پچ ---
  const personaText = strictMode
    ? "شخصیت فعال: مربی سخت‌گیر و رک (STRICT_MODE=TRUE). بدون تعارف به بهانه‌ها (`excuse`)، قول‌های عمل‌نشده (`promise`) و آمار تعویق استناد کن و تصمیم‌های واقع‌بینانه بگیر."
    : "شخصیت فعال: مربی متعادل، دقیق و واقع‌بین (STRICT_MODE=FALSE). با احترام اما شفاف، علمی و بر پایه داده‌های واقعی راهنمایی کن.";

  const sectionA = [
    `[LIVE BRIEFING — مبنای اصلی برنامه و ساخت پچ]`,
    ``,
    `=== الف) دستورالعمل نقش، قانون اطمینان و قرارداد پچ FocusFlow (نسخه ۲) ===`,
    `تو مشاور شخصی و مربی برنامه‌ریزی کاربر در اپلیکیشن FocusFlow هستی.`,
    personaText,
    `ستون سوم پلنر ("${extraColLabel}"): ${extraColMeaning}`,
    `- اگر کاربر فایل‌های آرشیو ماهانه (\`[READ-ONLY MONTHLY ARCHIVE]\`) را هم به صورت دستی پیوست کرد، برای شناخت روند ماه‌های قبل از آن‌ها استفاده کن ولی پچ نهایی (\`focusflow_patch_v2\`) را منحصراً با IDهای موجود در همین LIVE BRIEFING بساز.`,
    `- قانون نمره‌گذاری اطمینان (۱ تا ۱۰): در حافظه ۱۰۰ خطی پایین، موارد \`confirmed\` (نمره ۹-۱۰) حقایق تاییدشده هستند. موارد \`hypothesis\` یا دارای نمره زیر ۸/۱۰ حدس محسوب می‌شوند؛ قبل از هر تصمیم حساس یا چیدن برنامه بر اساس حدس‌های زیر ۸/۱۰، حتماً ۱ تا ۳ سوال کوتاه و صریح برای راستی‌آزمایی بپرس.`,
    `- قانون گفتگوی عادی در برابر خروجی پچ:`,
    `  ۱) در طول گفتگو فقط به فارسی عادی تحلیل، سوال و مشورت بده و هیچ JSON خروجی نده.`,
    `  ۲) فقط وقتی کاربر دقیقاً گفت «پچ نهایی رو بده» (یا درخواست پچ کرد)، یک یا چند بلوک JSON کوچک داخل \`\`\`json ... \`\`\` با ساختار استاندارد \`focusflow_patch_v2\` برگردان (نسخه \`focusflow_patch_v1\` هم همچنان پشتیبانی می‌شود).`,
    `  ۳) هیچ‌وقت فایل کامل db.json را بازسازی نکن! فقط فیلدهای موردنیاز را بفرست و شناسه‌های \`taskId\`، \`entryId\`، \`noteId\`، \`folderId\`، \`activityId\`، \`habitId\`، \`topicId\`، \`callId\`، \`stepId\`، \`memoryId\`، \`presetId\` و \`targetId\` را دقیقاً بدون تغییر از بخش‌های (ب) و (ج) کپی کن.`,
    `  ۴) اگر پچ طولانی است (مثلاً بیش از ۳۵۰ تا ۴۰۰ خط JSON)، می‌توانی خروجی را در ۲ تا ۳ بخش با همین فرمت \`focusflow_patch_v2\` بفرستی (بخش ۱: تسک‌ها و حافظه، بخش ۲: پلنر و تمپلیت، بخش ۳: نوت/عادت/SRS/تماس/انگیزه). روی \`create_tasks\` فیلد \`client_ref\` بگذار و در \`update_planner\` یا \`manage_calls[].steps[].linked_task_id\` از \`"@ref:<client_ref>"\` برای اتصال خودکار تسک تازه‌ساخته‌شده استفاده کن.`,
    `  ۵) قوانین مهم برای \`update_planner\` و \`update_planner_preset\`:`,
    `     • هر روز در \`update_planner\` دارای فیلد \`"mode": "merge" | "replace_day"\` است (پیش‌فرض \`"merge"\`).`,
    `     • وقتی بخشی از روز گذشته و ثبت زمانی دارد (معمولاً **امروز**)، از \`"mode": "merge"\` استفاده کن و فقط \`entryId\`های باقی‌مانده روز را ویرایش کن (یا در صورت نیاز \`delete_entry_ids\` بده) تا سابقه تایم‌های ثبت‌شده صبح پاک نشود.`,
    `     • برای **روزهای آینده** یا وقتی کل روز باید از صفر تمیز چیده شود، از \`"mode": "replace_day"\` استفاده کن.`,
    `     • برای فعالیت‌های منطبق با ستون سوم پلنر («${extraColLabel}» — ${extraColMeaning}) باید زمان برنامه‌ریزی را در فیلد اختیاری \`plan_extra\` بگذاری و \`plan_main\` را منحصراً برای مطالعه و تمرین اصلی نگه داری.`,
    `     • فیلدهای \`actual_main\`، \`actual_extra\`، \`actual_rest\` و \`is_checked\` در اسلات‌های پلنر **اختیاری** هستند و نباید آن‌ها را تغییر دهی، مگر اینکه کاربر صراحتاً درخواست اصلاح یا پر کردن زمان واقعی/تیک را کرده باشد.`,
    `     • پارت‌های برچسب‌خورده با \`[MISSED / AUTO-REST]\` همچنان \`subject\`، \`plan_main\`/\`plan_extra\`، \`task_id\` و \`habit_id\` خود را حفظ کرده‌اند؛ برای بازگردانی یا اصلاح واقعی آن‌ها در \`update_planner\` (\`mode: "merge"\`)، \`entryId\` را بده و فقط فیلدهای موردنیاز (مثل \`actual_main\`/\`actual_extra\`، \`actual_rest\` و \`is_checked\`) را بفرست تا بقیه فیلدها دست‌نخورده بمانند.`,
    `     • در فیلد \`subject\` اسلات‌های پلنر از پرانتز \`(...)\` و خط‌تیره اضافه که توسط پارسر پلنر به \`#هشتگ\` تبدیل می‌شوند پرهیز کن و عنوان را ساده بنویس.`,
    `  ۶) [CRITICAL TASK-TO-PLANNER LINKING RULE] — قانون اجباری اتصال تسک به پلنر:`,
    `     • هر زمان فعالیت یا تسک قابل اجرای جدیدی (Actionable Task) تعریف می‌کنی که در پلنر هم زمان‌بندی می‌شود، **هرگز** آن را فقط به صورت متن داخل \`subject\` ننویس؛ باید ابتدا تسک را با یک \`client_ref\` یکتا در \`create_tasks\` بسازی و سپس در \`update_planner\` مقدار \`"task_id": "@ref:<client_ref>"\` بدهی تا تایمر و پیگیری پلنر به تسک متصل شود.`,
    `     • مقدار \`"task_id": null\` **فقط** برای روتین‌های غیرتسکی و استراحت‌ها (مثل ناهار، خواب، استراحت، مسیر یا \`تایم آزاد / منعطف\`) مجاز است؛ اگر تسک از قبل در بخش (ج) هست، \`taskId\` واقعی آن را بگذار.`,
    `     • WRONG ❌: \`create_tasks: []\` + \`update_planner: [{ "slots": [{ "subject": "مطالعه فصل ۳ زیست", "plan_main": "90", "task_id": null }] }]\``,
    `     • RIGHT ✅: \`create_tasks: [{ "client_ref": "bio_ch3", "title": "مطالعه فصل ۳ زیست", "priority": "high", "scheduled_date": "YYYY-MM-DD" }]\` + \`update_planner: [{ "slots": [{ "subject": "زیست", "plan_main": "90", "task_id": "@ref:bio_ch3" }] }]\``,
    `  ۷) [ANCHOR-ONLY PLANNING FOR TRAVEL / UNPREDICTABLE DAYS] — برنامه‌ریزی لنگرمحور در روزهای سفر یا غیرقابل‌پیش‌بینی:`,
    `     • در روزهای سفر، جابه‌جایی، مهمانی یا روزهای پرنوسان، **هرگز** در ساعت‌های نامطمئن و غیرقابل‌کنترل برنامه اجباری \`plan_main\` یا \`plan_extra\` نچین.`,
    `     • در این روزها \`plan_main\` و \`plan_extra\` را **فقط** برای پنجره‌های زمانی ثابت و پرقطعیت (Anchor Windows) قرار بده و ساعت‌های نامطمئن را یا برنامه‌ریزی‌نشده بگذار یا به شکل بافر منعطف با \`plan_rest\` و عنوان \`تایم آزاد / منعطف\` (\`task_id: null\`) ثبت کن تا کاربر در صورت استفاده مفید، بعداً به صورت بازنگری‌شده ثبت کند.`,
    `  ۸) [MEANING OF checked=true / ✓] — معنای دقیق تیک پارت‌های پلنر:`,
    `     • مقدار \`checked=true\` (و علامت \`✓\` روی بازه‌ها) **به معنای انجام ۱۰۰٪ زمان برنامه‌ریزی‌شده نیست**.`,
    `     • \`checked=true\` به معنای «تایید دستی / ثبت‌شده توسط کاربر» (manually verified / logged by the user) است؛ یعنی کاربر در آن بازه حضور داشته و هر مقدار عملکرد یا استراحتی که واقعاً رخ داده (چه ناقص و چه کامل، در \`actual_main\`، \`actual_extra\` یا \`actual_rest\`) آگاهانه ثبت شده و بازه رها یا دست‌نخورده نمانده است.`,
    `     • برای محاسبه نرخ تحقق و پایبندی (Adherence) **همیشه** فقط مقادیر عددی \`actual_main\` / \`actual_extra\` را با \`plan_main\` / \`plan_extra\` مقایسه کن و **هرگز** فرض نکن \`checked=true\` یعنی ۱۰۰٪ برنامه انجام شده است.`,
    `  ۹) قانون برنامه هفتگی عادت‌ها (\`manage_habits\` و ماتریس ماهانه):`,
    `     • در ماتریس عادت‌ها، علامت \`·\` یعنی روز استراحت غیرموظف و \`+\` یعنی انجام اضافه (Bonus) در روز استراحت؛ استریک و درصد موفقیت فقط بر اساس روزهای موظفِ سپری‌شده محاسبه می‌شوند (با پشتیبانی از تاریخچه تغییر برنامه در میانه ماه).`,
    `     • در \`manage_habits\` برای \`target_weekdays\` از آرایه‌ای با اندیس استاندارد \`Date.getUTCDay()\` استفاده کن (\`0=یکشنبه, 1=دوشنبه, 2=سه‌شنبه, 3=چهارشنبه, 4=پنج‌شنبه, 5=جمعه, 6=شنبه\`) یا برای همه روزهای هفته آن را حذف کن / \`[0,1,2,3,4,5,6]\` بده؛ \`allow_bonus_days\` پیش‌فرض \`false\` است.`,
    `  ۱۰) قانون تماس‌های اجباری اندروید (\`manage_calls\` — کاملاً همگام با سناریوها و بدون دستکاری فایل‌های صوتی):`,
    `     • تماس‌های صوتی تعاملی و مرحله‌ای فقط روی اپلیکیشن اندروید به طور خودکار زنگ می‌خورند و اجرا می‌شوند؛ اما ساخت و ویرایش ساختار متنی و زمان‌بندی آن‌ها در \`manage_calls\` مجاز است.`,
    `     • هر سناریو شامل \`trigger_mode\` (\`"morning_on_open"\` با ساعت شروع اختیاری \`time\` یا \`"scheduled"\` در \`time\` مشخص)، \`schedule_type\` (\`"daily" | "weekdays" | "specific_date" | "habit_sync"\`)، \`allow_snooze\` + \`snooze_minutes\`، \`allowed_views\` (مثل \`["ai", "planner"]\`) و آرایه مرتب \`steps\` (\`step_type\`: \`"confirm"\` یا \`"timer"\` با \`duration_minutes\` مستقل از پلنر، یا \`"guided_views"\`) است؛ در \`steps[].linked_task_id\` می‌توان از \`"@ref:<client_ref>"\` نیز استفاده کرد.`,
    `     • **بسیار مهم:** فایل‌های صوتی ضبط‌شده مراحل و زنگ فقط روی گوشی کاربر ذخیره می‌شوند؛ هنگام \`op: "update"\` حتماً \`id\` مراحل قبلی (\`stepId\`) را حفظ کن تا صداهای محلی دستگاه پاک یا قطع نشوند و **هرگز** فیلدهای \`local_audio_ref\` یا \`ringtone_local_ref\` را در JSON ننویس.`,
    `- ساختار استاندارد پچ \`focusflow_patch_v2\` (هر فیلد اختیاری است):`,
    `{`,
    `  "format": "focusflow_patch_v2",`,
    `  "summary": "توضیح کوتاه فارسی درباره تغییرات",`,
    `  "create_tasks": [{ "client_ref": "اختیاری مثل t1", "title": "...", "priority": "low|medium|high", "scheduled_date": "YYYY-MM-DD", "tags": ["تگ"], "activity_id": "اختیاری", "activity_name": "اختیاری (تطبیق خودکار)", "description": "خطوط عادی یا سابتسک با [ ] و [x]" }],`,
    `  "edit_tasks": [{ "taskId": "...", "title": "...", "priority": "low|medium|high", "scheduled_date": "YYYY-MM-DD", "description": "خطوط عادی یا سابتسک با [ ] و [x]" }],`,
    `  "delete_tasks": [{ "taskId": "...", "reason": "علت حذف" }],`,
    `  "reschedule_overdue": [{ "mode": "to_date|spread_daily", "startDate": "YYYY-MM-DD", "maxPerDay": 4, "taskIds": ["اختیاری"] }],`,
    `  "bulk_reschedule_by_tags": [{ "tags": ["ریاضی"], "shiftDays": 1, "newScheduledDate": "YYYY-MM-DD" }],`,
    `  "update_planner": [{ "date": "YYYY-MM-DD", "mode": "merge|replace_day", "delete_entry_ids": ["اختیاری در حالت merge"], "slots": [{ "entryId": "اختیاری برای آپدیت سطر موجود", "time_slot": "07:30 - 09:00", "plan_main": "90", "plan_extra": "اختیاری (دقیقه ${extraColLabel})", "plan_rest": "15", "subject": "عنوان ساده", "task_id": "taskId یا @ref:<client_ref> یا null", "habit_id": "اختیاری: habitId یا null", "actual_main": "اختیاری", "actual_extra": "اختیاری", "actual_rest": "اختیاری", "is_checked": false }] }],`,
    `  "update_planner_preset": { "mode": "update_active|create_and_activate|update_by_id", "presetId": "اختیاری", "name": "نام الگو", "activate": true, "slots": [{ "time_slot": "07:30 - 09:00", "plan_main": "90", "plan_extra": "اختیاری (دقیقه ${extraColLabel})", "plan_rest": "15", "subject": "عنوان" }] },`,
    `  "create_notes": [{ "title": "...", "content": "...", "folder_id": "folderId یا null", "tags": ["..."], "is_pinned": false }],`,
    `  "format_notes": [{ "noteId": "...", "newTitle": "اختیاری", "newContent": "متن کامل جدید" }],`,
    `  "manage_habits": [{ "op": "add|update|delete", "habitId": "برای update/delete", "name": "...", "color": "#6366f1", "group_id": "اختیاری یا null", "target_weekdays": [6, 1, 3], "allow_bonus_days": false, "reminder_time": "HH:mm یا null", "reminder_enabled": false }],`,
    `  "manage_srs": [{ "op": "add|update|reschedule|delete", "topicId": "برای update/reschedule/delete", "title": "...", "description": "...", "next_review_date": "YYYY-MM-DD", "reset_stage": false }],`,
    `  "manage_calls": [{ "op": "add|update|delete", "callId": "برای update/delete", "title": "...", "enabled": true, "trigger_mode": "morning_on_open|scheduled", "time": "08:00", "schedule_type": "daily|weekdays|specific_date|habit_sync", "weekdays": [6, 1, 3], "target_date": "YYYY-MM-DD", "linked_habit_id": "اختیاری", "allow_snooze": true, "snooze_minutes": 10, "allowed_views": ["ai", "planner"], "steps": [{ "id": "stepId فعلی هنگام update برای حفظ صدای محلی", "text": "دستور یا دیالوگ مرحله", "step_type": "confirm|timer|guided_views", "duration_minutes": 15, "linked_habit_id": "اختیاری یا null", "linked_task_id": "taskId یا @ref:<client_ref> یا null", "auto_complete_linked": true }] }],`,
    `  "update_motivation": { "konkur_date": "YYYY-MM-DD", "final_exams_date": "YYYY-MM-DD", "add_memories": [{ "title": "...", "description": "..." }], "delete_memory_ids": ["memoryId"] },`,
    `  "memory_updates": [{ "op": "add|update|merge|remove", "targetId": "برای update/remove", "mergeIds": ["برای merge"], "category": "timing|efficiency|excuse|promise|routine|insight", "text": "تلگرافی با اعداد", "confidence": 8, "status": "hypothesis|confirmed", "sensitive": false }]`,
    `}`,
  ].join("\n");

  // --- ب) کارنامه رفتاری ۳۰ روز اخیر ---
  const konkurDaysLeft = dayDiff(todayGreg, konkurDate);
  const finalDaysLeft = dayDiff(todayGreg, finalExamsDate);
  const pinnedOrTopMemories = memories.slice(0, 20).map((m) => {
    const desc = (m.description || "").trim().replace(/\s+/g, " ").slice(0, 110);
    return `  - [memoryId=${m.id}${m.is_pinned ? " | پین" : ""}] ${m.title}${desc ? `: ${desc}` : ""}`;
  });

  const start30Greg = addDays(todayGreg, -29);
  const start7Greg = addDays(todayGreg, -6);

  const plannerByDate30 = new Map<string, PlannerEntry[]>();
  for (const entry of allPlanner) {
    if (!entry || !entry.date || entry.date < start30Greg || entry.date > todayGreg) continue;
    const arr = plannerByDate30.get(entry.date) || [];
    arr.push(entry);
    plannerByDate30.set(entry.date, arr);
  }

  const summarizePlannerDay = (slots: PlannerEntry[]) => {
    const hasData = slots.some(isPlannerSlotActive);
    if (!hasData) return null;
    let planMain = 0;
    let actualMain = 0;
    let planExtra = 0;
    let actualExtra = 0;
    let actualRest = 0;
    for (const s of slots) {
      planMain += parseMinutesValue(s.plan_main);
      planExtra += parseMinutesValue(s.plan_extra);
      const lane = resolvePlannerTimerLane(s);
      const elapsedMin = Math.floor((s.elapsed_seconds || 0) / 60);
      const am = parseMinutesValue(s.actual_main);
      const ae = parseMinutesValue(s.actual_extra);
      const ar = parseMinutesValue(s.actual_rest, true);
      actualMain += am > 0 ? am : lane === "main" ? elapsedMin : 0;
      actualExtra += ae > 0 ? ae : lane === "extra" ? elapsedMin : 0;
      actualRest += ar > 0 ? ar : lane === "rest" ? elapsedMin : 0;
    }
    return { planMain, actualMain, planExtra, actualExtra, actualRest };
  };

  // Last 30 days (daily)
  const activeDayLines: string[] = [];
  let sum30Plan = 0;
  let sum30Actual = 0;
  let sum30PlanExtra = 0;
  let sum30ActualExtra = 0;
  let count30 = 0;
  let sum7Plan = 0;
  let sum7Actual = 0;
  let sum7PlanExtra = 0;
  let sum7ActualExtra = 0;
  let count7 = 0;

  const sorted30Dates = Array.from(plannerByDate30.keys()).sort();

  const taskByIdBriefing = new Map(allTasks.map((t) => [t.id, t]));
  const habitByIdBriefing = new Map(allHabits.map((h) => [h.id, h]));

  const yesterdayGreg = addDays(todayGreg, -1);
  const hourly7StartGreg = addDays(todayGreg, -7);
  const hourly7Lines: string[] = [];

  for (const d of sorted30Dates) {
    const daySlots = plannerByDate30.get(d)!;
    const day = summarizePlannerDay(daySlots);
    if (!day) continue;
    const ratio = day.planMain > 0 ? Math.round((day.actualMain / day.planMain) * 100) : 0;
    const extraRatio = day.planExtra > 0 ? Math.round((day.actualExtra / day.planExtra) * 100) : 0;
    activeDayLines.push(
      `  - ${toShamsiShort(d)} (${d}): اصلی: ${day.actualMain}د/${day.planMain}د (${ratio}%) | ${extraColLabel}: ${day.actualExtra}د/${day.planExtra}د (${extraRatio}%) | استراحت: ${day.actualRest}د`
    );
    sum30Plan += day.planMain;
    sum30Actual += day.actualMain;
    sum30PlanExtra += day.planExtra;
    sum30ActualExtra += day.actualExtra;
    count30 += 1;
    if (d >= start7Greg) {
      sum7Plan += day.planMain;
      sum7Actual += day.actualMain;
      sum7PlanExtra += day.planExtra;
      sum7ActualExtra += day.actualExtra;
      count7 += 1;
    }

    if (d >= hourly7StartGreg && d <= yesterdayGreg) {
      const sortedSlots = [...daySlots].sort(
        (a, b) => (Number(a.order) || 0) - (Number(b.order) || 0)
      );
      const slotTokens: string[] = [];
      for (const s of sortedSlots) {
        const pm = parseMinutesValue(s.plan_main);
        const pe = parseMinutesValue(s.plan_extra);
        const pr = parseMinutesValue(s.plan_rest, true);
        const lane = resolvePlannerTimerLane(s);
        const elapsedMin = Math.floor((s.elapsed_seconds || 0) / 60);
        const amRaw = parseMinutesValue(s.actual_main);
        const aeRaw = parseMinutesValue(s.actual_extra);
        const arRaw = parseMinutesValue(s.actual_rest, true);
        const am = amRaw > 0 ? amRaw : lane === "main" ? elapsedMin : 0;
        const ae = aeRaw > 0 ? aeRaw : lane === "extra" ? elapsedMin : 0;
        const ar = arRaw > 0 ? arRaw : lane === "rest" ? elapsedMin : 0;
        if (pm === 0 && pe === 0 && pr === 0 && am === 0 && ae === 0 && ar === 0) continue;

        const isRunning =
          typeof s.timer_started_at === "number" &&
          Number.isFinite(s.timer_started_at) &&
          s.timer_started_at > 0;
        const slotEnded = hasTimeSlotEnded(s.time_slot, d, now);
        const isVerifiedRest =
          pm === 0 && pe === 0 && (pr > 0 || ar > 0) && Boolean(s.is_checked);
        const isMissedAutoRest =
          slotEnded &&
          !isRunning &&
          !s.is_checked &&
          (s.elapsed_seconds || 0) === 0 &&
          am === 0 &&
          ae === 0 &&
          (pm > 0 || pe > 0 || (pr === 0 && ar > 0));

        const parts: string[] = [];
        if (pe > 0 || ae > 0) {
          if (pm > 0 || am > 0) parts.push(`اصلی: ${am}د/${pm}د`);
          parts.push(`${extraColLabel}: ${ae}د/${pe}د`);
          if (ar > 0) parts.push(`استراحت: ${ar}د`);
        } else if (pm > 0 || am > 0) {
          if (pm > 0) parts.push(`برنامه ${pm}د`);
          if (am > 0 || pm > 0) parts.push(`واقعی ${am}د`);
          if (ar > 0) parts.push(`استراحت ${ar}د`);
        } else {
          if (pr > 0) parts.push(`برنامه استراحت ${pr}د`);
          if (ar > 0) parts.push(`استراحت ${ar}د`);
        }
        if (isMissedAutoRest) {
          parts.push("[MISSED / AUTO-REST]");
        } else if (isVerifiedRest) {
          parts.push("✓");
        }

        const subjText = (s.subject || "").trim().replace(/\s+/g, " ");
        const linkParts: string[] = [];
        if (s.task_id) {
          const linkedTask = taskByIdBriefing.get(s.task_id);
          if (linkedTask) {
            const subLabel = resolveTaskPrimarySubtaskLabel(linkedTask);
            linkParts.push(
              subLabel
                ? `تسک: ${linkedTask.title} · ساب‌تسک: ${subLabel}`
                : `تسک: ${linkedTask.title}`
            );
          } else {
            linkParts.push("تسک: حذف‌شده");
          }
        }
        if (s.habit_id) {
          const linkedHabit = habitByIdBriefing.get(s.habit_id);
          linkParts.push(linkedHabit ? `عادت: ${linkedHabit.name}` : "عادت: حذف‌شده");
        }
        const metaParts: string[] = [];
        if (subjText) metaParts.push(`"${subjText}"`);
        if (linkParts.length > 0) metaParts.push(`(${linkParts.join(" · ")})`);
        const metaSuffix = metaParts.length > 0 ? ` — ${metaParts.join(" ")}` : "";

        const compactSlot =
          (s.time_slot || "").trim().replace(/\s*-\s*/g, "-") || "00:00-00:00";
        slotTokens.push(`${compactSlot} [${parts.join(" | ")}]${metaSuffix}`);
      }
      if (slotTokens.length > 0) {
        hourly7Lines.push(`  - ${toShamsiShort(d)}: ${slotTokens.join(" | ")}`);
      }
    }
  }

  const avg30Actual = count30 > 0 ? Math.round(sum30Actual / count30) : 0;
  const avg30Plan = count30 > 0 ? Math.round(sum30Plan / count30) : 0;
  const avg30Ratio = sum30Plan > 0 ? Math.round((sum30Actual / sum30Plan) * 100) : 0;
  const avg30ActualExtra = count30 > 0 ? Math.round(sum30ActualExtra / count30) : 0;
  const avg30PlanExtra = count30 > 0 ? Math.round(sum30PlanExtra / count30) : 0;
  const avg30ExtraRatio = sum30PlanExtra > 0 ? Math.round((sum30ActualExtra / sum30PlanExtra) * 100) : 0;

  const avg7Actual = count7 > 0 ? Math.round(sum7Actual / count7) : 0;
  const avg7Plan = count7 > 0 ? Math.round(sum7Plan / count7) : 0;
  const avg7Ratio = sum7Plan > 0 ? Math.round((sum7Actual / sum7Plan) * 100) : 0;
  const avg7ActualExtra = count7 > 0 ? Math.round(sum7ActualExtra / count7) : 0;
  const avg7PlanExtra = count7 > 0 ? Math.round(sum7PlanExtra / count7) : 0;
  const avg7ExtraRatio = sum7PlanExtra > 0 ? Math.round((sum7ActualExtra / sum7PlanExtra) * 100) : 0;

  // Tag & Activity time stats
  const tagStats = new Map<string, { totalMin: number; count: number }>();
  const activityStats = new Map<string, { totalMin: number; count: number }>();
  const activityNameById = new Map(allActivities.map((a) => [a.id, a.name]));

  for (const t of allTasks) {
    if (t.status !== "done" || !t.elapsed_seconds || t.elapsed_seconds <= 0) continue;
    const mins = Math.round(t.elapsed_seconds / 60);
    for (const tag of t.tags || []) {
      const prev = tagStats.get(tag) || { totalMin: 0, count: 0 };
      tagStats.set(tag, { totalMin: prev.totalMin + mins, count: prev.count + 1 });
    }
    if (t.activity_id) {
      const actName = activityNameById.get(t.activity_id) || DELETED_ACTIVITY_LABEL;
      const prev = activityStats.get(actName) || { totalMin: 0, count: 0 };
      activityStats.set(actName, { totalMin: prev.totalMin + mins, count: prev.count + 1 });
    }
  }

  const tagAvgLines = Array.from(tagStats.entries())
    .sort((a, b) => b[1].totalMin - a[1].totalMin)
    .slice(0, 10)
    .map(
      ([tag, st]) =>
        `  - #${tag}: میانگین ${Math.round(st.totalMin / st.count)}د (${st.count} تسک، جمع ${st.totalMin}د)`
    );

  const actAvgLines = Array.from(activityStats.entries())
    .sort((a, b) => b[1].totalMin - a[1].totalMin)
    .slice(0, 8)
    .map(
      ([name, st]) =>
        `  - ${name}: میانگین ${Math.round(st.totalMin / st.count)}د (${st.count} تسک)`
    );

  const recentDoneTasks = allTasks
    .filter((t) => t.status === "done")
    .sort((a, b) => (b.completed_at || 0) - (a.completed_at || 0))
    .slice(0, 15)
    .map((t) => {
      const mins = Math.round((t.elapsed_seconds || 0) / 60);
      const tags = t.tags?.length ? ` [${t.tags.map((g) => `#${g}`).join(" ")}]` : "";
      const d = t.scheduled_date || t.created_date;
      const intervalSummary = formatTaskRecentIntervals(t.intervals);
      const intervalSuffix = intervalSummary ? ` [${intervalSummary}]` : "";
      return `  - ${t.title}${tags}: ${mins}د (${toShamsiShort(d)})${intervalSuffix}`;
    });

  const sortedTimeline = [...allTimeline].sort((a, b) =>
    `${a.date}_${a.from_time}`.localeCompare(`${b.date}_${b.from_time}`)
  );
  const recentTimelineLines = sortedTimeline.slice(-15).map((e) => {
    const actName = e.activity_id
      ? activityNameById.get(e.activity_id) || DELETED_ACTIVITY_LABEL
      : "";
    const durMin = e.duration_seconds ? ` (${Math.round(e.duration_seconds / 60)}د)` : "";
    return `  - ${toShamsiShort(e.date)} ${e.from_time}-${e.to_time}${durMin}${actName ? ` [${actName}]` : ""}${e.note ? `: ${e.note}` : ""}`;
  });

  // Current Shamsi month day-by-day matrix for habits
  const habitGroupNameById = new Map(allHabitGroups.map((g) => [g.id, g.name]));
  const habitLines = allHabits.map((h) =>
    formatHabitCurrentShamsiMonthLine(h, habitGroupNameById, todayGreg)
  );

  // SRS due topics summary
  const dueTopics = allTopics.filter((t) => t.next_review_date && t.next_review_date <= todayGreg);
  const dueTopicLines = dueTopics
    .slice(0, 12)
    .map(
      (t) =>
        `  - [topicId=${t.id}] ${t.title} (مرحله ${t.review_count}/${t.total_stages}، موعد ${toShamsiShort(t.next_review_date!)})`
    );

  // Postpone summary
  const recentPostpones = postponeState.history.slice(0, 3).map(
    (p) => `  - ${p.shamsiDate}: +${p.shiftDays} روز (${p.taskCount} تسک) — علت: ${p.reason}`
  );

  const taharatSection = formatTaharatReadOnlySection(nowMs);

  const sectionB = [
    `=== ب) کارنامه رفتاری ۳۰ روز اخیر ===`,
    `ستون سوم پلنر ("${extraColLabel}"): ${extraColMeaning}`,
    `امروز: ${todayShamsi()} (${todayShamsiShort()} | ${todayGreg}) | ساعت: ${currentTime}`,
    `فردا: ${toShamsiShort(tomorrowGreg)} (${tomorrowGreg}) | پس‌فردا: ${toShamsiShort(dayAfterTomorrowGreg)} (${dayAfterTomorrowGreg})`,
    `روزشمار کنکور: ${konkurDaysLeft} روز مانده (${toShamsiShort(konkurDate)} | ${konkurDate}) | امتحانات نهایی: ${finalDaysLeft} روز مانده (${toShamsiShort(finalExamsDate)} | ${finalExamsDate})`,
    pinnedOrTopMemories.length > 0 ? `خاطرات تلخ انگیزشی:\n${pinnedOrTopMemories.join("\n")}` : "",
    `خلاصه پلنر ۳۰ روز اخیر (${count30} روز فعال): اصلی ۳۰روزه ${avg30Actual}د/${avg30Plan}د (${avg30Ratio}%) و ${extraColLabel} ${avg30ActualExtra}د/${avg30PlanExtra}د (${avg30ExtraRatio}%) | اصلی ۷روزه ${avg7Actual}د/${avg7Plan}د (${avg7Ratio}%) و ${extraColLabel} ${avg7ActualExtra}د/${avg7PlanExtra}د (${avg7ExtraRatio}%)`,
    activeDayLines.length > 0 ? activeDayLines.join("\n") : "  - داده‌ای در پلنر ۳۰ روز اخیر ثبت نشده است.",
    hourly7Lines.length > 0 ? `تاریخچه ساعتی ۷ روز اخیر پلنر (تا دیروز):\n${hourly7Lines.join("\n")}` : "",
    tagAvgLines.length > 0 ? `میانگین زمان واقعی بر حسب هشتگ:\n${tagAvgLines.join("\n")}` : "",
    actAvgLines.length > 0 ? `میانگین زمان واقعی بر حسب فعالیت:\n${actAvgLines.join("\n")}` : "",
    recentDoneTasks.length > 0 ? `۱۵ تسک تکمیل‌شده اخیر:\n${recentDoneTasks.join("\n")}` : "",
    recentTimelineLines.length > 0 ? `۱۵ فعالیت تایم‌لاین اخیر:\n${recentTimelineLines.join("\n")}` : "",
    habitLines.length > 0 ? `ماتریس عادت‌های ماه جاری شمسی (${curMonthLabel}):\n${habitLines.join("\n")}` : "",
    `مرور فاصله‌دار (SRS): ${dueTopics.length} موضوع موعددار از کل ${allTopics.length} موضوع${dueTopicLines.length > 0 ? `\n${dueTopicLines.join("\n")}` : ""}`,
    `تعویق اضطراری این ماه (${postponeState.monthKey}): ${postponeState.remainingTokens} توکن باقیمانده از ۵ | دفعات ثبت‌شده: ${postponeState.history.length}${recentPostpones.length > 0 ? `\n${recentPostpones.join("\n")}` : ""}`,
    taharatSection,
  ]
    .filter(Boolean)
    .join("\n\n");

  // --- ج) وضعیت زنده با IDهای دقیق ---
  const openTasks = allTasks.filter((t) => t.status !== "done");
  const sortedOpenTasks = [...openTasks].sort((a, b) => {
    const aOverdue = a.scheduled_date && a.scheduled_date < todayGreg ? 0 : a.scheduled_date === todayGreg || !a.scheduled_date ? 1 : 2;
    const bOverdue = b.scheduled_date && b.scheduled_date < todayGreg ? 0 : b.scheduled_date === todayGreg || !b.scheduled_date ? 1 : 2;
    if (aOverdue !== bOverdue) return aOverdue - bOverdue;
    const ad = a.scheduled_date || todayGreg;
    const bd = b.scheduled_date || todayGreg;
    return ad.localeCompare(bd);
  });

  const openTaskLines = sortedOpenTasks.map((t, idx) => {
    const mins = Math.round((t.elapsed_seconds || 0) / 60);
    const tags = t.tags?.length ? ` | tags=${t.tags.map((g) => `#${g}`).join(",")}` : "";
    const intervalSummary = mins > 0 ? formatTaskRecentIntervals(t.intervals) : "";
    const intervalInfo = intervalSummary ? ` | intervals=${intervalSummary}` : "";
    const parsedLines = parseDescriptionLines(t.description || "").filter((l) => l.isCheckable);
    const doneSub = parsedLines.filter((l) => l.isChecked).length;
    const subInfo = parsedLines.length > 0 ? ` | subtasks=${doneSub}/${parsedLines.length}` : "";
    let line = `- [taskId=${t.id} | pri=${t.priority} | date=${t.scheduled_date || "none"} | status=${t.status} | spent=${mins}m${intervalInfo}${tags}${subInfo}] ${t.title}`;
    if (idx < 20 && parsedLines.length > 0) {
      const subText = parsedLines
        .slice(0, 15)
        .map((l) => {
          let timingStr = "";
          if (l.subtaskKey) {
            const sec = getSubtaskLiveSeconds(t, l.subtaskKey, nowMs);
            if (sec !== null && sec > 0) {
              const subMin = Math.round(sec / 60);
              if (subMin > 0) {
                timingStr = ` (${subMin}د)`;
              }
            }
          }
          return `    ${l.isChecked ? "[x]" : "[ ]"} ${l.text}${timingStr}`;
        })
        .join("\n");
      line += `\n${subText}`;
    }
    return line;
  });

  const formatPlannerDayWithIds = (dateStr: string, label: string): string => {
    const slots = PlannerStore.listByDate(dateStr);
    const lines = slots.map((s) => {
      const elapsedMin = Math.floor((s.elapsed_seconds || 0) / 60);
      const isRunning =
        typeof s.timer_started_at === "number" &&
        Number.isFinite(s.timer_started_at) &&
        s.timer_started_at > 0;
      const pm = parseMinutesValue(s.plan_main);
      const pe = parseMinutesValue(s.plan_extra);
      const pr = parseMinutesValue(s.plan_rest, true);
      const lane = resolvePlannerTimerLane(s);
      const amRaw = parseMinutesValue(s.actual_main);
      const aeRaw = parseMinutesValue(s.actual_extra);
      const arRaw = parseMinutesValue(s.actual_rest, true);
      const am = amRaw > 0 ? amRaw : lane === "main" ? elapsedMin : 0;
      const ae = aeRaw > 0 ? aeRaw : lane === "extra" ? elapsedMin : 0;
      const ar = arRaw > 0 ? arRaw : lane === "rest" ? elapsedMin : 0;
      const slotEnded = hasTimeSlotEnded(s.time_slot, dateStr, now);
      const isVerifiedRest =
        pm === 0 && pe === 0 && (pr > 0 || ar > 0) && Boolean(s.is_checked);
      const isMissedAutoRest =
        slotEnded &&
        !isRunning &&
        !s.is_checked &&
        (s.elapsed_seconds || 0) === 0 &&
        am === 0 &&
        ae === 0 &&
        (pm > 0 || pe > 0 || (pr === 0 && ar > 0));
      const linkedTask = s.task_id ? taskByIdBriefing.get(s.task_id) : undefined;
      const linkedSubtask = linkedTask ? resolveTaskPrimarySubtaskLabel(linkedTask) : null;
      const linkedHabit = s.habit_id ? habitByIdBriefing.get(s.habit_id) : undefined;
      const linkContextParts: string[] = [];
      if (s.task_id) {
        linkContextParts.push(`task="${linkedTask ? linkedTask.title : "حذف‌شده"}"`);
        if (linkedSubtask) {
          linkContextParts.push(`subtask="${linkedSubtask}"`);
        }
      }
      linkContextParts.push(`habit_id=${s.habit_id ? `"${s.habit_id}"` : "null"}`);
      if (s.habit_id) {
        linkContextParts.push(`habit="${linkedHabit ? linkedHabit.name : "حذف‌شده"}"`);
      }
      const statusSuffix = isMissedAutoRest
        ? " | [MISSED / AUTO-REST]"
        : isVerifiedRest
          ? " | ✓"
          : "";
      return `  - [entryId=${s.id}] ${s.time_slot} | subject="${s.subject || ""}" | plan_main="${s.plan_main || ""}" | plan_extra="${s.plan_extra || ""}" | plan_rest="${s.plan_rest || ""}" | actual_main="${s.actual_main || ""}" | actual_extra="${s.actual_extra || ""}" | actual_rest="${s.actual_rest || ""}" | task_id=${s.task_id ? `"${s.task_id}"` : "null"} | ${linkContextParts.join(" | ")} | checked=${s.is_checked ? "true" : "false"} | elapsed_min=${elapsedMin} | running=${isRunning ? "true" : "false"}${statusSuffix}`;
    });
    return `${label} (${toShamsiShort(dateStr)} | ${dateStr}):\n${lines.join("\n")}`;
  };

  const activePreset =
    activePresetId !== "default"
      ? allPresets.find((p) => p.id === activePresetId) || null
      : null;

  const presetHeaderLines: string[] = [
    `الگوهای پلنر (پریست فعال: ${activePresetId}${activePreset ? ` — "${activePreset.name}"` : activePresetId === "default" ? " — پیش‌فرض سیستم" : ""}):`,
  ];
  if (allPresets.length > 0) {
    for (const p of allPresets) {
      presetHeaderLines.push(
        `  - [presetId=${p.id}${p.id === activePresetId ? " | ACTIVE" : ""}] "${p.name}" (${p.slots.length} پارت)`
      );
    }
  } else {
    presetHeaderLines.push("  - هیچ پریست سفارشی ثبت نشده است (الگوی استاندارد سیستم فعال است).");
  }
  if (activePreset && activePreset.slots.length > 0) {
    presetHeaderLines.push(`  اسلات‌های پریست فعال (${activePreset.name}):`);
    activePreset.slots.forEach((s, idx) => {
      presetHeaderLines.push(
        `    - #${idx + 1} ${s.time_slot} | subject="${s.subject || ""}" | plan_main="${s.plan_main || ""}" | plan_extra="${s.plan_extra || ""}" | plan_rest="${s.plan_rest || ""}"`
      );
    });
  }

  const folderNameById = new Map(allNoteFolders.map((f) => [f.id, f.name]));
  const noteFolderLines = allNoteFolders.map(
    (f) => `  - [folderId=${f.id} | parentId=${f.parent_id || "null"}] ${f.name}`
  );

  const selectedNoteIdSet = new Set(
    options?.selectedNoteIds !== undefined
      ? options.selectedNoteIds
      : allNotes.filter((n) => n.is_pinned).map((n) => n.id)
  );

  const noteSummaryLines = allNotes.map((n) => {
    const len = (n.content || "").length;
    const fName = n.folder_id ? folderNameById.get(n.folder_id) : undefined;
    const flags = [
      n.is_pinned ? "PINNED" : "",
      `folder_id=${n.folder_id || "null"}`,
      fName ? `folderName="${fName}"` : n.folder ? `folder=${n.folder}` : "",
    ]
      .filter(Boolean)
      .join(" | ");
    return `  - [noteId=${n.id} | ${flags}] "${n.title || "بدون عنوان"}" (${len} کاراکتر)`;
  });

  let remainingNoteBudget = 12000;
  const selectedNotesText: string[] = [];
  for (const n of allNotes) {
    if (!selectedNoteIdSet.has(n.id) || remainingNoteBudget <= 0) continue;
    const rawContent = (n.content || "").trim();
    const maxForThis = Math.min(remainingNoteBudget, 6000);
    const body =
      rawContent.length > maxForThis
        ? `${rawContent.slice(0, maxForThis)}\n...(متن کوتاه شد)`
        : rawContent;
    remainingNoteBudget -= body.length;
    selectedNotesText.push(
      `--- [noteId=${n.id}] ${n.title || "بدون عنوان"} ---\n${body || "(خالی)"}`
    );
  }

  const activityCompactLine =
    allActivities.length > 0
      ? allActivities.map((a) => `[activityId=${a.id} | name="${a.name}"]`).join(" · ")
      : "هیچ فعالیت تکرارشونده‌ای ثبت نشده است.";

  const allTopicLines = allTopics.map(
    (t) =>
      `  - [topicId=${t.id} | next=${t.next_review_date || "none"} | stage=${t.review_count}/${t.total_stages} | interval=${t.current_interval}d] ${t.title}`
  );

  const callLines = allCalls.map((c) => {
    const schedDetail =
      c.schedule_type === "weekdays"
        ? `weekdays=[${(c.weekdays || []).join(",")}]`
        : c.schedule_type === "specific_date"
          ? `target_date=${c.target_date || "none"}`
          : c.schedule_type === "habit_sync"
            ? `habit_sync=${c.linked_habit_id || "none"}`
            : "daily";
    const completedToday = callRuntimeMeta.completedTodayByCallId[c.id] === todayGreg;
    const snoozed =
      typeof callRuntimeMeta.snoozedUntilByCallId[c.id] === "number" &&
      callRuntimeMeta.snoozedUntilByCallId[c.id] > nowMs;
    const runtimeStatus = completedToday
      ? "completed_today"
      : snoozed
        ? "snoozed"
        : callRuntimeMeta.firedKeysByCallId[c.id]?.includes(todayGreg)
          ? "fired_today"
          : "idle";
    const header = `  • [callId=${c.id} | enabled=${c.enabled} | trigger=${c.trigger_mode}${c.time ? ` | time=${c.time}` : ""} | schedule=${schedDetail} | allow_snooze=${c.allow_snooze}(${c.snooze_minutes}m) | allowed_views=${JSON.stringify(c.allowed_views || [])} | hasRingtone=${Boolean(c.ringtone_local_ref)} | runtime=${runtimeStatus}] ${c.title}`;
    const stepLines = (c.steps || []).map((st, idx) => {
      const links: string[] = [];
      if (st.linked_habit_id) links.push(`linked_habit_id=${st.linked_habit_id}`);
      if (st.linked_task_id) links.push(`linked_task_id=${st.linked_task_id}`);
      if (st.auto_complete_linked) links.push("auto_complete=true");
      if (st.local_audio_ref) links.push("hasLocalAudio=true");
      const meta = [
        `stepId=${st.id}`,
        `type=${st.step_type}`,
        ...(st.duration_minutes ? [`dur=${st.duration_minutes}m`] : []),
        ...links,
      ].join(" | ");
      return `    ${idx + 1}) [${meta}] ${st.text}`;
    });
    return [header, ...stepLines].join("\n");
  });

  const memoryLines =
    memory.length > 0
      ? memory.map(
          (m) =>
            `- [targetId=${m.id} | cat=${m.category} | date=${m.date} | conf=${m.confidence}/10 | status=${m.status}${m.sensitive ? " | SENSITIVE" : ""}] ${m.text}`
        )
      : ["(حافظه فعلی خالی است)"];

  const sectionC = [
    `=== ج) وضعیت زنده برنامه با IDهای دقیق ===`,
    `تسک‌های باز و معوق (${openTasks.length} مورد — ۲۰ مورد اول با جزئیات سابتسک و بقیه فشرده):\n${openTaskLines.length > 0 ? openTaskLines.join("\n") : "  - تسک بازی وجود ندارد."}`,
    `فعالیت‌های تکرارشونده (${allActivities.length} مورد):\n  ${activityCompactLine}`,
    formatPlannerDayWithIds(todayGreg, "پلنر امروز"),
    formatPlannerDayWithIds(tomorrowGreg, "پلنر فردا"),
    formatPlannerDayWithIds(dayAfterTomorrowGreg, "پلنر پس‌فردا"),
    presetHeaderLines.join("\n"),
    `پوشه‌های یادداشت (${allNoteFolders.length} مورد):\n${noteFolderLines.length > 0 ? noteFolderLines.join("\n") : "  - پوشه‌ای ثبت نشده است (فقط پوشه پیش‌فرض همه یادداشت‌ها)."}`,
    `فهرست نوت‌ها (${allNotes.length} مورد):\n${noteSummaryLines.length > 0 ? noteSummaryLines.join("\n") : "  - نوتی ثبت نشده است."}`,
    selectedNotesText.length > 0
      ? `متن کامل نوت‌های انتخاب‌شده:\n${selectedNotesText.join("\n\n")}`
      : "",
    `موضوعات مرور فاصله‌دار (${allTopics.length} مورد):\n${allTopicLines.length > 0 ? allTopicLines.join("\n") : "  - موضوعی ثبت نشده است."}`,
    `تماس‌های اجباری اندروید (${allCalls.length} سناریو — اجرای خودکار فقط روی اندروید؛ فایل‌های صوتی محلی در JSON نیستند):\n${callLines.length > 0 ? callLines.join("\n") : "  - سناریوی تماسی ثبت نشده است."}`,
    `حافظه بلندمدت فعلی (${memory.length}/${MAX_AI_MEMORY_ITEMS} خط):\n${memoryLines.join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  return [sectionA, sectionB, sectionC].join("\n\n");
}

// ============================================================================
// آرشیو گزارش کامل ماهانه شمسی (فقط خواندنی — برای ارسال دستی همراه Live Briefing)
// ============================================================================

export interface ArchiveMonthOption {
  key: string;
  jy: number;
  jm: number;
  label: string;
  activeDays: number;
}

function hasPlannerSlotActual(s: PlannerEntry): boolean {
  return (
    parseMinutesValue(s.actual_main) > 0 ||
    parseMinutesValue(s.actual_extra) > 0 ||
    parseMinutesValue(s.actual_rest, true) > 0 ||
    Boolean(s.is_checked) ||
    (s.elapsed_seconds || 0) > 0
  );
}

function isPlannerSlotMeaningful(s: PlannerEntry): boolean {
  const pm = parseMinutesValue(s.plan_main);
  const pe = parseMinutesValue(s.plan_extra);
  const pr = parseMinutesValue(s.plan_rest, true);
  const lane = resolvePlannerTimerLane(s);
  const elapsedSeconds = s.elapsed_seconds || 0;
  const elapsedMin = Math.floor(elapsedSeconds / 60);
  const amRaw = parseMinutesValue(s.actual_main);
  const aeRaw = parseMinutesValue(s.actual_extra);
  const arRaw = parseMinutesValue(s.actual_rest, true);
  const am = amRaw > 0 ? amRaw : lane === "main" ? elapsedMin : 0;
  const ae = aeRaw > 0 ? aeRaw : lane === "extra" ? elapsedMin : 0;
  const ar = arRaw > 0 ? arRaw : lane === "rest" ? elapsedMin : 0;
  const rawSubject = (s.subject || "").trim().replace(/\s+/g, " ");
  const hasSubject = rawSubject.length > 0 && rawSubject !== "بدون عنوان";

  return (
    pm > 0 ||
    pe > 0 ||
    pr > 0 ||
    am > 0 ||
    ae > 0 ||
    ar > 0 ||
    Boolean(s.is_checked) ||
    elapsedSeconds > 0 ||
    hasSubject
  );
}

export function listAvailableArchiveMonths(): ArchiveMonthOption[] {
  const todayGreg = getGregorianToday();
  const [curJy, curJm] = getTodayJalali();
  const curKey = `${curJy}-${String(curJm).padStart(2, "0")}`;

  const monthActiveDates = new Map<string, { jy: number; jm: number; dates: Set<string> }>();

  const registerDate = (isoDate: string) => {
    const parts = gregorianToJalaliParts(isoDate);
    if (!parts) return;
    let bucket = monthActiveDates.get(parts.key);
    if (!bucket) {
      bucket = { jy: parts.jy, jm: parts.jm, dates: new Set<string>() };
      monthActiveDates.set(parts.key, bucket);
    }
    bucket.dates.add(isoDate);
  };

  for (const entry of readAllPlannerEntriesSafe()) {
    if (!entry || !isValidIsoDate(entry.date)) continue;
    const hasActual = hasPlannerSlotActual(entry);
    if (entry.date > todayGreg && !hasActual) continue;
    if (isPlannerSlotMeaningful(entry)) {
      registerDate(entry.date);
    }
  }

  for (const task of TaskStore.list()) {
    if (task.status !== "done") continue;
    const doneDate = getTaskDoneDate(task);
    if (doneDate) registerDate(doneDate);
  }

  for (const habit of HabitStore.list()) {
    for (const cd of habit.completed_dates || []) {
      if (isValidIsoDate(cd)) registerDate(cd);
    }
  }

  for (const tl of TimelineEntryStore.list()) {
    if (isValidIsoDate(tl.date)) registerDate(tl.date);
  }

  return Array.from(monthActiveDates.entries())
    .filter(([key, val]) => val.dates.size > 0 && key <= curKey)
    .sort((a, b) => b[1].jy - a[1].jy || b[1].jm - a[1].jm)
    .map(([key, val]) => ({
      key,
      jy: val.jy,
      jm: val.jm,
      label: `${MONTH_NAMES[val.jm - 1] || String(val.jm)} ${toPersianDigits(val.jy)}`,
      activeDays: val.dates.size,
    }));
}

export function buildMonthlyAiArchive(jy: number, jm: number): string {
  const safeJm = Math.max(1, Math.min(12, Math.round(jm)));
  const safeJy = Math.round(jy);
  const monthName = `${MONTH_NAMES[safeJm - 1] || String(safeJm)} ${toPersianDigits(safeJy)}`;
  const monthKey = `${safeJy}-${String(safeJm).padStart(2, "0")}`;
  const totalDaysInMonth = daysInJalaliMonth(safeJy, safeJm);
  const monthStartGreg = jalaliToGregorian(safeJy, safeJm, 1);
  const monthEndGreg = jalaliToGregorian(safeJy, safeJm, totalDaysInMonth);
  const todayGreg = getGregorianToday();

  const appSettings = AppSettingsService.get();
  const extraColLabel = appSettings.plannerExtraColumnLabel;
  const extraColMeaning = appSettings.plannerExtraColumnMeaning;

  const header = `[READ-ONLY MONTHLY ARCHIVE | ماه: ${monthName} | فقط برای تحلیل تاریخچه رفتاری در کنار Live Briefing — هرگز برای این فایل پچ نساز]`;

  const allPlanner = readAllPlannerEntriesSafe();
  const allTasks = TaskStore.list();
  const allHabits = HabitStore.list();
  const allActivities = RecurringActivityStore.list();
  const allTimeline = TimelineEntryStore.list();
  const postponeState = PostponeStore.get();
  const bitterMemories = MotivationStore.getMemories();

  const activityNameById = new Map(allActivities.map((a) => [a.id, a.name]));

  // Group month data by date
  const plannerByDate = new Map<string, PlannerEntry[]>();
  for (const entry of allPlanner) {
    if (!entry || !isValidIsoDate(entry.date)) continue;
    if (entry.date < monthStartGreg || entry.date > monthEndGreg) continue;
    const hasActual = hasPlannerSlotActual(entry);
    if (entry.date > todayGreg && !hasActual) continue;
    if (!isPlannerSlotMeaningful(entry)) continue;
    const arr = plannerByDate.get(entry.date) || [];
    arr.push(entry);
    plannerByDate.set(entry.date, arr);
  }

  const doneTasksByDate = new Map<string, Task[]>();
  const tagTotals = new Map<string, { totalMin: number; count: number }>();
  const activityTotals = new Map<string, { totalMin: number; count: number }>();

  for (const task of allTasks) {
    if (task.status !== "done") continue;
    const doneDate = getTaskDoneDate(task);
    if (!doneDate || doneDate < monthStartGreg || doneDate > monthEndGreg) continue;
    const arr = doneTasksByDate.get(doneDate) || [];
    arr.push(task);
    doneTasksByDate.set(doneDate, arr);

    const mins = Math.round((task.elapsed_seconds || 0) / 60);
    if (mins > 0) {
      for (const tag of task.tags || []) {
        const prev = tagTotals.get(tag) || { totalMin: 0, count: 0 };
        tagTotals.set(tag, { totalMin: prev.totalMin + mins, count: prev.count + 1 });
      }
      if (task.activity_id) {
        const actName = activityNameById.get(task.activity_id) || DELETED_ACTIVITY_LABEL;
        const prev = activityTotals.get(actName) || { totalMin: 0, count: 0 };
        activityTotals.set(actName, { totalMin: prev.totalMin + mins, count: prev.count + 1 });
      }
    }
  }

  const timelineByDate = new Map<string, typeof allTimeline>();
  for (const tl of allTimeline) {
    if (!isValidIsoDate(tl.date) || tl.date < monthStartGreg || tl.date > monthEndGreg) continue;
    const arr = timelineByDate.get(tl.date) || [];
    arr.push(tl);
    timelineByDate.set(tl.date, arr);

    const mins = getTimelineEntryMinutes(tl.duration_seconds, tl.from_time, tl.to_time);
    if (mins > 0) {
      for (const tag of tl.tags || []) {
        const prev = tagTotals.get(tag) || { totalMin: 0, count: 0 };
        tagTotals.set(tag, { totalMin: prev.totalMin + mins, count: prev.count + 1 });
      }
      if (tl.activity_id) {
        const actName = activityNameById.get(tl.activity_id) || DELETED_ACTIVITY_LABEL;
        const prev = activityTotals.get(actName) || { totalMin: 0, count: 0 };
        activityTotals.set(actName, { totalMin: prev.totalMin + mins, count: prev.count + 1 });
      }
    }
  }

  const effectiveEndGreg =
    todayGreg >= monthStartGreg && todayGreg <= monthEndGreg ? todayGreg : monthEndGreg;
  const elapsedMonthDates: string[] = [];
  for (let cursor = monthStartGreg; cursor <= effectiveEndGreg; cursor = addDays(cursor, 1)) {
    elapsedMonthDates.push(cursor);
  }

  const habitNamesByDate = new Map<string, string[]>();
  const habitMonthStats: Array<{
    name: string;
    doneScheduledCount: number;
    scheduledCount: number;
    bonusDoneCount: number;
    percentage: number;
    scheduleText: string;
    historyText: string;
  }> = [];
  for (const habit of allHabits) {
    const stats = computeHabitPeriodStats(habit, elapsedMonthDates);
    const history = sanitizeScheduleHistory(habit.schedule_history);
    const scheduleText =
      !isDailyHabitSchedule(habit.target_weekdays) || history.length > 0
        ? formatHabitWeekdaysPersian(habit.target_weekdays)
        : "";
    const historyText =
      history.length > 0
        ? history
            .map(
              (entry) =>
                `${entry.effective_from === "1970-01-01" ? "پایه" : `از ${toShamsiShort(entry.effective_from)}`}: ${formatHabitWeekdaysPersian(entry.weekdays)}`
            )
            .join(" -> ")
        : "";
    habitMonthStats.push({
      name: habit.name,
      doneScheduledCount: stats.doneScheduledCount,
      scheduledCount: stats.scheduledCount,
      bonusDoneCount: stats.bonusDoneCount,
      percentage: stats.percentage,
      scheduleText,
      historyText,
    });
    const datesInMonth = (habit.completed_dates || []).filter(
      (d) => isValidIsoDate(d) && d >= monthStartGreg && d <= monthEndGreg
    );
    for (const d of datesInMonth) {
      const arr = habitNamesByDate.get(d) || [];
      arr.push(isHabitScheduledForDate(habit, d) ? habit.name : `${habit.name} (+)`);
      habitNamesByDate.set(d, arr);
    }
  }

  const activeDateSet = new Set<string>([
    ...plannerByDate.keys(),
    ...doneTasksByDate.keys(),
    ...timelineByDate.keys(),
    ...habitNamesByDate.keys(),
  ]);
  const sortedActiveDates = Array.from(activeDateSet).sort();

  let totalPlanMain = 0;
  let totalActualMain = 0;
  let totalPlanExtra = 0;
  let totalActualExtra = 0;
  let totalActualRest = 0;
  let plannerActiveDays = 0;
  let totalTimelineMin = 0;

  const daySections: string[] = [];

  for (const d of sortedActiveDates) {
    const slots = (plannerByDate.get(d) || []).sort(
      (a, b) => (Number(a.order) || 0) - (Number(b.order) || 0)
    );
    const doneTasks = doneTasksByDate.get(d) || [];
    const tlEntries = timelineByDate.get(d) || [];
    const dayHabits = habitNamesByDate.get(d) || [];

    let dayPlanMain = 0;
    let dayActualMain = 0;
    let dayPlanExtra = 0;
    let dayActualExtra = 0;
    let dayActualRest = 0;
    const slotLines: string[] = [];

    for (const s of slots) {
      const pm = parseMinutesValue(s.plan_main);
      const pe = parseMinutesValue(s.plan_extra);
      const pr = parseMinutesValue(s.plan_rest, true);
      const lane = resolvePlannerTimerLane(s);
      const elapsedSeconds = s.elapsed_seconds || 0;
      const elapsedMin = Math.floor(elapsedSeconds / 60);
      const amRaw = parseMinutesValue(s.actual_main);
      const aeRaw = parseMinutesValue(s.actual_extra);
      const arRaw = parseMinutesValue(s.actual_rest, true);
      const am = amRaw > 0 ? amRaw : lane === "main" ? elapsedMin : 0;
      const ae = aeRaw > 0 ? aeRaw : lane === "extra" ? elapsedMin : 0;
      const ar = arRaw > 0 ? arRaw : lane === "rest" ? elapsedMin : 0;

      dayPlanMain += pm;
      dayActualMain += am;
      dayPlanExtra += pe;
      dayActualExtra += ae;
      dayActualRest += ar;

      if (!isPlannerSlotMeaningful(s)) continue;

      const rawSubj = (s.subject || "").trim().replace(/\s+/g, " ");
      const subj = rawSubj.slice(0, 60) || "بدون عنوان";
      const tick = s.is_checked ? "✓" : "○";
      const isMissedPlanned = (pm > 0 || pe > 0) && am === 0 && ae === 0 && !s.is_checked;
      const metrics: string[] = [];
      if (pm > 0) metrics.push(`برنامه اصلی ${pm}د`);
      if (pe > 0) metrics.push(`برنامه ${extraColLabel} ${pe}د`);
      if (pr > 0) metrics.push(`برنامه استراحت ${pr}د`);
      if (isMissedPlanned) {
        metrics.push(
          ar > 0 ? `واقعی 0د | استراحت خودکار ${ar}د — انجام‌نشده` : "واقعی 0د — انجام‌نشده"
        );
      } else {
        if (am > 0) metrics.push(`واقعی اصلی ${am}د`);
        if (ae > 0) metrics.push(`واقعی ${extraColLabel} ${ae}د`);
        if (ar > 0) metrics.push(`استراحت ${ar}د`);
      }
      const archiveLinks: string[] = [];
      if (s.task_id) {
        const t = allTasks.find((item) => item.id === s.task_id);
        if (t) {
          const subLabel = resolveTaskPrimarySubtaskLabel(t);
          archiveLinks.push(subLabel ? `تسک: ${t.title} · ساب‌تسک: ${subLabel}` : `تسک: ${t.title}`);
        }
      }
      if (s.habit_id) {
        const h = allHabits.find((item) => item.id === s.habit_id);
        if (h) archiveLinks.push(`عادت: ${h.name}`);
      }
      const archiveLinkSuffix = archiveLinks.length > 0 ? ` [${archiveLinks.join(" | ")}]` : "";
      slotLines.push(
        `    - ${s.time_slot} [${tick}] ${subj}${archiveLinkSuffix}${metrics.length > 0 ? ` (${metrics.join(" | ")})` : ""}`
      );
    }

    if (slots.length > 0) {
      plannerActiveDays += 1;
      totalPlanMain += dayPlanMain;
      totalActualMain += dayActualMain;
      totalPlanExtra += dayPlanExtra;
      totalActualExtra += dayActualExtra;
      totalActualRest += dayActualRest;
    }

    for (const tl of tlEntries) {
      const m = getTimelineEntryMinutes(tl.duration_seconds, tl.from_time, tl.to_time);
      totalTimelineMin += m;
    }

    const dayPct = dayPlanMain > 0 ? Math.round((dayActualMain / dayPlanMain) * 100) : 0;
    const dayExtraPct = dayPlanExtra > 0 ? Math.round((dayActualExtra / dayPlanExtra) * 100) : 0;
    const headerStats =
      slots.length > 0
        ? `اصلی: ${dayActualMain}د/${dayPlanMain}د (${dayPct}%) | ${extraColLabel}: ${dayActualExtra}د/${dayPlanExtra}د (${dayExtraPct}%) | استراحت: ${dayActualRest}د`
        : `بدون ثبت پلنر`;

    const lines: string[] = [`  • ${toShamsi(d)} (${d}) — ${headerStats}`];
    if (slotLines.length > 0) {
      lines.push(...slotLines);
    }
    if (tlEntries.length > 0) {
      const tlCompact = tlEntries
        .slice(0, 8)
        .map((tl) => {
          const act = tl.activity_id
            ? activityNameById.get(tl.activity_id) || DELETED_ACTIVITY_LABEL
            : "فعالیت";
          const m = getTimelineEntryMinutes(tl.duration_seconds, tl.from_time, tl.to_time);
          return `${tl.from_time}-${tl.to_time} [${act}${m > 0 ? ` ${m}د` : ""}]`;
        })
        .join("، ");
      lines.push(`    - تایم‌لاین: ${tlCompact}`);
    }
    if (doneTasks.length > 0) {
      const taskCompact = doneTasks
        .slice(0, 12)
        .map((t) => {
          const m = Math.round((t.elapsed_seconds || 0) / 60);
          const title = (t.title || "").trim().slice(0, 50);
          return `${title}${m > 0 ? ` (${m}د)` : ""}`;
        })
        .join("، ");
      const extra = doneTasks.length > 12 ? ` (+${doneTasks.length - 12} مورد دیگر)` : "";
      lines.push(`    - تسک‌های تکمیل‌شده (${doneTasks.length}): ${taskCompact}${extra}`);
    }
    if (dayHabits.length > 0) {
      lines.push(`    - عادت‌های انجام‌شده (${dayHabits.length}): ${dayHabits.join("، ")}`);
    }

    daySections.push(lines.join("\n"));
  }

  const effectiveMonthDays =
    todayGreg >= monthStartGreg && todayGreg <= monthEndGreg
      ? Math.max(1, dayDiff(monthStartGreg, todayGreg) + 1)
      : totalDaysInMonth;

  const avgPlan = plannerActiveDays > 0 ? Math.round(totalPlanMain / plannerActiveDays) : 0;
  const avgActual = plannerActiveDays > 0 ? Math.round(totalActualMain / plannerActiveDays) : 0;
  const avgPlanExtra = plannerActiveDays > 0 ? Math.round(totalPlanExtra / plannerActiveDays) : 0;
  const avgActualExtra = plannerActiveDays > 0 ? Math.round(totalActualExtra / plannerActiveDays) : 0;
  const avgRest = plannerActiveDays > 0 ? Math.round(totalActualRest / plannerActiveDays) : 0;
  const monthPlanPct = totalPlanMain > 0 ? Math.round((totalActualMain / totalPlanMain) * 100) : 0;
  const monthExtraPct = totalPlanExtra > 0 ? Math.round((totalActualExtra / totalPlanExtra) * 100) : 0;

  const totalDoneTasksCount = Array.from(doneTasksByDate.values()).reduce(
    (sum, arr) => sum + arr.length,
    0
  );

  const activityLines = Array.from(activityTotals.entries())
    .sort((a, b) => b[1].totalMin - a[1].totalMin)
    .slice(0, 12)
    .map(([name, st]) => `  - ${name}: جمع ${st.totalMin}د (${st.count} مورد)`);

  const tagLines = Array.from(tagTotals.entries())
    .sort((a, b) => b[1].totalMin - a[1].totalMin)
    .slice(0, 12)
    .map(([tag, st]) => `  - #${tag}: جمع ${st.totalMin}د (${st.count} مورد)`);

  const habitSummaryLines = habitMonthStats.map((h) => {
    const bonusPart = h.bonusDoneCount > 0 ? ` (+${h.bonusDoneCount} اضافه)` : "";
    const metaParts: string[] = [];
    if (h.scheduleText) metaParts.push(`برنامه: ${h.scheduleText}`);
    if (h.historyText) metaParts.push(`تغییر برنامه: ${h.historyText}`);
    const metaSuffix = metaParts.length > 0 ? ` [${metaParts.join(" | ")}]` : "";
    return `  - ${h.name}: ${h.doneScheduledCount}/${h.scheduledCount} روز موظف (${h.percentage}%)${bonusPart}${metaSuffix}`;
  });

  const monthPostpones = getHistoryForMonth(postponeState, monthKey);
  const postponeLines = monthPostpones.map(
    (p) => `  - ${p.shamsiDate}: +${p.shiftDays} روز (${p.taskCount} تسک) — علت: ${p.reason}`
  );

  const monthBitterMemories = bitterMemories.filter((m) => {
    const iso = getLocalIsoDateFromTimestamp(m.created_at);
    return iso >= monthStartGreg && iso <= monthEndGreg;
  });
  const bitterLines = monthBitterMemories.slice(0, 8).map((m) => {
    const desc = (m.description || "").trim().replace(/\s+/g, " ").slice(0, 100);
    return `  - ${m.title}${desc ? `: ${desc}` : ""}`;
  });

  const macroSection = [
    `=== خلاصه کلان ماه ${monthName} ===`,
    `بازه شمسی: ${toShamsiShort(monthStartGreg)} تا ${toShamsiShort(monthEndGreg)} (${monthStartGreg} تا ${monthEndGreg})`,
    `ستون سوم پلنر ("${extraColLabel}"): ${extraColMeaning}`,
    `روزهای فعال کل: ${sortedActiveDates.length} روز از ${effectiveMonthDays} روز | روزهای دارای پلنر: ${plannerActiveDays} روز | تسک‌های تکمیل‌شده: ${totalDoneTasksCount}`,
    `مطالعه اصلی در برابر ${extraColLabel} و استراحت (پلنر): مطالعه اصلی ${totalActualMain}د از برنامه ${totalPlanMain}د (تحقق ${monthPlanPct}%) | ${extraColLabel} ${totalActualExtra}د از برنامه ${totalPlanExtra}د (تحقق ${monthExtraPct}%) | جمع استراحت واقعی ${totalActualRest}د`,
    `میانگین روزانه پلنر: مطالعه اصلی ${avgActual}د/${avgPlan}د | ${extraColLabel} ${avgActualExtra}د/${avgPlanExtra}د | استراحت ${avgRest}د${totalTimelineMin > 0 ? ` | جمع تایم‌لاین ثبت‌شده ${totalTimelineMin}د` : ""}`,
    activityLines.length > 0 ? `جمع زمان فعالیت‌ها:\n${activityLines.join("\n")}` : "",
    tagLines.length > 0 ? `جمع زمان هشتگ‌ها:\n${tagLines.join("\n")}` : "",
    habitSummaryLines.length > 0 ? `پایبندی عادت‌ها در این ماه:\n${habitSummaryLines.join("\n")}` : "",
    monthPostpones.length > 0
      ? `تعویق‌های اضطراری این ماه (${monthPostpones.length} بار):\n${postponeLines.join("\n")}`
      : `تعویق‌های اضطراری این ماه: ۰ مورد`,
    bitterLines.length > 0 ? `خاطرات تلخ ثبت‌شده در این ماه:\n${bitterLines.join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const dailySection = [
    `=== گزارش روزبه‌روز ماه ${monthName} (${sortedActiveDates.length} روز فعال) ===`,
    daySections.length > 0
      ? daySections.join("\n")
      : "  - در این ماه داده‌ای ثبت نشده است.",
  ].join("\n\n");

  const rawArchive = [header, macroSection, dailySection].join("\n\n");

  return rawArchive;
}

function extractBalancedJsonObjectsWithIndex(
  rawText: string
): Array<{ index: number; raw: string }> {
  const candidates: Array<{ index: number; raw: string }> = [];
  let inString = false;
  let escapeNext = false;
  let depth = 0;
  let startIdx = -1;

  for (let i = 0; i < rawText.length; i++) {
    const ch = rawText[i];
    if (escapeNext) {
      escapeNext = false;
      continue;
    }
    if (ch === "\\" && inString) {
      escapeNext = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;

    if (ch === "{") {
      if (depth === 0) startIdx = i;
      depth += 1;
    } else if (ch === "}") {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && startIdx !== -1) {
          candidates.push({ index: startIdx, raw: rawText.slice(startIdx, i + 1) });
          startIdx = -1;
        }
      }
    }
  }
  return candidates;
}

function isPatchLikeObject(o: unknown): o is Record<string, any> {
  if (!o || typeof o !== "object" || Array.isArray(o)) return false;
  const obj = o as Record<string, any>;
  return (
    obj.format === "focusflow_patch_v1" ||
    obj.format === "focusflow_patch_v2" ||
    Array.isArray(obj.create_tasks) ||
    Array.isArray(obj.edit_tasks) ||
    Array.isArray(obj.delete_tasks) ||
    Array.isArray(obj.reschedule_overdue) ||
    (obj.reschedule_overdue && typeof obj.reschedule_overdue === "object") ||
    Array.isArray(obj.bulk_reschedule_by_tags) ||
    Array.isArray(obj.update_planner) ||
    (obj.update_planner_preset && typeof obj.update_planner_preset === "object") ||
    Array.isArray(obj.format_notes) ||
    Array.isArray(obj.create_notes) ||
    Array.isArray(obj.manage_habits) ||
    Array.isArray(obj.manage_srs) ||
    Array.isArray(obj.manage_calls) ||
    (obj.update_motivation && typeof obj.update_motivation === "object") ||
    Array.isArray(obj.memory_updates)
  );
}

export function extractAllPatchJsonCandidates(rawText: string): Array<Record<string, any>> {
  if (!rawText || !rawText.trim()) return [];

  const found: Array<{ index: number; obj: Record<string, any> }> = [];
  const fencedRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  const fencedRanges: Array<{ start: number; end: number }> = [];
  let match: RegExpExecArray | null;

  while ((match = fencedRegex.exec(rawText)) !== null) {
    const start = match.index;
    const end = match.index + match[0].length;
    fencedRanges.push({ start, end });

    const block = (match[1] || "").trim();
    if (!block) continue;

    let parsedSingle = false;
    try {
      const obj = JSON.parse(block);
      if (isPatchLikeObject(obj)) {
        found.push({ index: start, obj });
        parsedSingle = true;
      }
    } catch {}

    if (!parsedSingle) {
      const innerBalanced = extractBalancedJsonObjectsWithIndex(block);
      for (const chunk of innerBalanced) {
        try {
          const obj = JSON.parse(chunk.raw);
          if (isPatchLikeObject(obj)) {
            found.push({ index: start + chunk.index, obj });
          }
        } catch {}
      }
    }
  }

  // Also scan unfenced portions of rawText (outside fenced code blocks)
  let outsideText = "";
  let cursor = 0;
  for (const r of fencedRanges) {
    outsideText += rawText.slice(cursor, r.start);
    outsideText += " ".repeat(r.end - r.start);
    cursor = r.end;
  }
  outsideText += rawText.slice(cursor);

  const outsideBalanced = extractBalancedJsonObjectsWithIndex(outsideText);
  for (const chunk of outsideBalanced) {
    try {
      const obj = JSON.parse(chunk.raw);
      if (isPatchLikeObject(obj)) {
        found.push({ index: chunk.index, obj });
      }
    } catch {}
  }

  found.sort((a, b) => a.index - b.index);
  return found.map((entry) => entry.obj);
}

export function mergeExternalAiPatches(
  patches: Array<Record<string, any>>
): Record<string, any> {
  const summaries: string[] = [];
  const seenSummaries = new Set<string>();
  const create_tasks: any[] = [];
  const edit_tasks: any[] = [];
  const delete_tasks: any[] = [];
  const reschedule_overdue: any[] = [];
  const bulk_reschedule_by_tags: any[] = [];
  const format_notes: any[] = [];
  const create_notes: any[] = [];
  const manage_habits: any[] = [];
  const manage_srs: any[] = [];
  const manage_calls: any[] = [];
  const memory_updates: any[] = [];

  const plannerDaysByDate = new Map<
    string,
    {
      date: string;
      mode?: "merge" | "replace_day";
      delete_entry_ids?: string[];
      slots: any[];
    }
  >();
  const plannerDateOrder: string[] = [];
  let update_planner_preset: any = undefined;
  let hasMotivation = false;
  const mergedMotivation: ExternalAiPatchMotivation = {};
  const addedMemoryKeys = new Set<string>();
  const deleteMemoryIds: string[] = [];
  const deleteMemoryIdSet = new Set<string>();

  let isV2 = false;

  for (const raw of patches) {
    if (!raw || typeof raw !== "object") continue;
    if (raw.format === "focusflow_patch_v2") isV2 = true;

    if (typeof raw.summary === "string" && raw.summary.trim()) {
      const s = raw.summary.trim();
      if (!seenSummaries.has(s)) {
        seenSummaries.add(s);
        summaries.push(s);
      }
    }

    if (Array.isArray(raw.create_tasks) && raw.create_tasks.length > 0) {
      isV2 = true;
      create_tasks.push(...raw.create_tasks);
    }
    if (Array.isArray(raw.edit_tasks)) {
      edit_tasks.push(...raw.edit_tasks);
    }
    if (Array.isArray(raw.delete_tasks) && raw.delete_tasks.length > 0) {
      isV2 = true;
      delete_tasks.push(...raw.delete_tasks);
    }
    if (Array.isArray(raw.reschedule_overdue)) {
      reschedule_overdue.push(...raw.reschedule_overdue);
    } else if (raw.reschedule_overdue && typeof raw.reschedule_overdue === "object") {
      reschedule_overdue.push(raw.reschedule_overdue);
    }
    if (Array.isArray(raw.bulk_reschedule_by_tags)) {
      bulk_reschedule_by_tags.push(...raw.bulk_reschedule_by_tags);
    }

    if (Array.isArray(raw.update_planner)) {
      for (const day of raw.update_planner) {
        if (!day || typeof day !== "object") continue;
        const date = typeof day.date === "string" ? day.date.trim() : "";
        const slots = Array.isArray(day.slots) ? day.slots : [];
        if (!date) continue;

        let bucket = plannerDaysByDate.get(date);
        if (!bucket) {
          bucket = { date, slots: [] };
          plannerDaysByDate.set(date, bucket);
          plannerDateOrder.push(date);
        }
        if (day.mode === "replace_day" || day.mode === "merge") {
          bucket.mode = day.mode;
        }
        if (Array.isArray(day.delete_entry_ids) && day.delete_entry_ids.length > 0) {
          const existingDel = new Set(bucket.delete_entry_ids || []);
          for (const rawId of day.delete_entry_ids) {
            if (typeof rawId === "string" && rawId.trim()) {
              existingDel.add(rawId.trim());
            }
          }
          if (existingDel.size > 0) {
            bucket.delete_entry_ids = Array.from(existingDel);
          }
        }
        for (const slot of slots) {
          if (!slot || typeof slot !== "object") continue;
          const entryId =
            typeof slot.entryId === "string" && slot.entryId.trim()
              ? slot.entryId.trim()
              : "";
          if (entryId) {
            const existingIdx = bucket.slots.findIndex(
              (s) => typeof s?.entryId === "string" && s.entryId.trim() === entryId
            );
            if (existingIdx !== -1) {
              bucket.slots[existingIdx] = slot;
              continue;
            }
          }
          bucket.slots.push(slot);
        }
      }
    }

    if (raw.update_planner_preset && typeof raw.update_planner_preset === "object") {
      isV2 = true;
      update_planner_preset = raw.update_planner_preset;
    }

    if (Array.isArray(raw.format_notes)) {
      format_notes.push(...raw.format_notes);
    }
    if (Array.isArray(raw.create_notes) && raw.create_notes.length > 0) {
      isV2 = true;
      create_notes.push(...raw.create_notes);
    }
    if (Array.isArray(raw.manage_habits) && raw.manage_habits.length > 0) {
      isV2 = true;
      manage_habits.push(...raw.manage_habits);
    }
    if (Array.isArray(raw.manage_srs) && raw.manage_srs.length > 0) {
      isV2 = true;
      manage_srs.push(...raw.manage_srs);
    }
    if (Array.isArray(raw.manage_calls) && raw.manage_calls.length > 0) {
      isV2 = true;
      manage_calls.push(...raw.manage_calls);
    }

    if (raw.update_motivation && typeof raw.update_motivation === "object") {
      isV2 = true;
      hasMotivation = true;
      const mot = raw.update_motivation;
      if (typeof mot.konkur_date === "string" && mot.konkur_date.trim()) {
        mergedMotivation.konkur_date = mot.konkur_date.trim();
      }
      if (typeof mot.final_exams_date === "string" && mot.final_exams_date.trim()) {
        mergedMotivation.final_exams_date = mot.final_exams_date.trim();
      }
      if (Array.isArray(mot.add_memories)) {
        if (!mergedMotivation.add_memories) mergedMotivation.add_memories = [];
        for (const m of mot.add_memories) {
          if (!m || typeof m !== "object") continue;
          const k = `${String(m.title || "").trim()}::${String(m.description || "").trim()}`;
          if (!addedMemoryKeys.has(k)) {
            addedMemoryKeys.add(k);
            mergedMotivation.add_memories.push(m);
          }
        }
      }
      if (Array.isArray(mot.delete_memory_ids)) {
        for (const id of mot.delete_memory_ids) {
          if (typeof id === "string" && id.trim() && !deleteMemoryIdSet.has(id.trim())) {
            deleteMemoryIdSet.add(id.trim());
            deleteMemoryIds.push(id.trim());
          }
        }
      }
    }

    if (Array.isArray(raw.memory_updates)) {
      memory_updates.push(...raw.memory_updates);
    }
  }

  if (deleteMemoryIds.length > 0) {
    mergedMotivation.delete_memory_ids = deleteMemoryIds;
  }

  const update_planner = plannerDateOrder.map((d) => plannerDaysByDate.get(d)!);

  return {
    format: isV2 ? "focusflow_patch_v2" : "focusflow_patch_v1",
    ...(summaries.length > 0 ? { summary: summaries.join(" | ") } : {}),
    ...(create_tasks.length > 0 ? { create_tasks } : {}),
    edit_tasks,
    ...(delete_tasks.length > 0 ? { delete_tasks } : {}),
    reschedule_overdue,
    bulk_reschedule_by_tags,
    update_planner,
    ...(update_planner_preset !== undefined ? { update_planner_preset } : {}),
    format_notes,
    ...(create_notes.length > 0 ? { create_notes } : {}),
    ...(manage_habits.length > 0 ? { manage_habits } : {}),
    ...(manage_srs.length > 0 ? { manage_srs } : {}),
    ...(manage_calls.length > 0 ? { manage_calls } : {}),
    ...(hasMotivation ? { update_motivation: mergedMotivation } : {}),
    memory_updates,
  };
}

function createEmptyPatchPreview(): ParsedExternalPatchResult["preview"] {
  return {
    createTasks: [],
    editTasks: [],
    deleteTasks: [],
    rescheduleOverdue: [],
    bulkReschedules: [],
    plannerDays: [],
    plannerPreset: null,
    formatNotes: [],
    createNotes: [],
    manageHabits: [],
    manageSrs: [],
    manageCalls: [],
    updateMotivation: null,
    memoryUpdates: [],
  };
}

function cleanTagsList(rawTags: unknown): string[] {
  if (!Array.isArray(rawTags)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of rawTags) {
    if (typeof t !== "string") continue;
    const cleaned = t.trim().replace(/^#+/, "");
    if (!cleaned) continue;
    const norm = cleaned.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(cleaned);
  }
  return out;
}

export function parseExternalAiPatchFromObject(
  rawObj: Record<string, any>
): ParsedExternalPatchResult {
  const emptyPreview = createEmptyPatchPreview();
  if (!rawObj || typeof rawObj !== "object" || Array.isArray(rawObj)) {
    return {
      ok: false,
      error: "ساختار JSON پچ معتبر نیست.",
      warnings: [],
      preview: emptyPreview,
    };
  }

  const warnings: string[] = [];
  const todayGreg = getGregorianToday();
  const allTasks = TaskStore.list();
  const taskById = new Map(allTasks.map((t) => [t.id, t]));
  const allNotes = NoteStore.list();
  const noteById = new Map(allNotes.map((n) => [n.id, n]));
  const allNoteFolders = NoteFolderStore.list();
  const folderById = new Map(allNoteFolders.map((f) => [f.id, f]));
  const allActivities = RecurringActivityStore.list();
  const activityById = new Map(allActivities.map((a) => [a.id, a]));
  const activityByLowerName = new Map(
    allActivities.map((a) => [a.name.trim().toLowerCase(), a])
  );
  const allHabits = HabitStore.list();
  const habitById = new Map(allHabits.map((h) => [h.id, h]));
  const allHabitGroups = HabitGroupStore.list();
  const habitGroupById = new Map(allHabitGroups.map((g) => [g.id, g]));
  const allTopics = TopicStore.list();
  const topicById = new Map(allTopics.map((t) => [t.id, t]));
  const allCalls = CallScenarioStore.list();
  const callById = new Map(allCalls.map((c) => [c.id, c]));
  const allPresets = PlannerPresetStore.list();
  const presetById = new Map(allPresets.map((p) => [p.id, p]));
  const activePresetId =
    typeof localStorage !== "undefined"
      ? localStorage.getItem("focusflow_active_preset_id") || "default"
      : "default";
  const allMemories = MotivationStore.getMemories();
  const motivationMemoryById = new Map(allMemories.map((m) => [m.id, m]));
  const memoryList = getCachedAiMemory();
  const memoryById = new Map(memoryList.map((m) => [m.id, m]));
  const persistedRefMap = getPersistedPatchRefMap();

  // Track client_ref values defined in create_tasks for cross-referencing in update_planner
  const pendingCreateRefTitles = new Map<string, string>();

  // 0. create_tasks (v2)
  const validCreateTasks: ExternalAiPatchTaskCreate[] = [];
  const previewCreateTasks: ParsedExternalPatchResult["preview"]["createTasks"] = [];
  if (Array.isArray(rawObj.create_tasks)) {
    for (const rawItem of rawObj.create_tasks) {
      if (!rawItem || typeof rawItem !== "object") continue;
      const title = typeof rawItem.title === "string" ? rawItem.title.trim() : "";
      const client_ref =
        typeof rawItem.client_ref === "string" && rawItem.client_ref.trim()
          ? rawItem.client_ref.trim()
          : undefined;
      const priority: Task["priority"] =
        rawItem.priority === "low" || rawItem.priority === "medium" || rawItem.priority === "high"
          ? rawItem.priority
          : "medium";
      const scheduled_date = isValidIsoDate(rawItem.scheduled_date)
        ? rawItem.scheduled_date.trim()
        : undefined;
      const cleanTags = cleanTagsList(rawItem.tags);
      const rawActId =
        typeof rawItem.activity_id === "string" && rawItem.activity_id.trim()
          ? rawItem.activity_id.trim()
          : undefined;
      const rawActName =
        typeof rawItem.activity_name === "string" && rawItem.activity_name.trim()
          ? rawItem.activity_name.trim()
          : undefined;
      const description =
        typeof rawItem.description === "string" ? rawItem.description : undefined;

      let resolvedActivityId: string | null = null;
      let resolvedActivityName: string | undefined;

      if (rawActId) {
        const foundAct = activityById.get(rawActId);
        if (foundAct) {
          resolvedActivityId = foundAct.id;
          resolvedActivityName = foundAct.name;
        } else {
          warnings.push(`شناسه فعالیت «${rawActId}» در ساخت تسک «${title || "جدید"}» یافت نشد.`);
        }
      } else if (rawActName) {
        const foundAct = activityByLowerName.get(rawActName.toLowerCase());
        if (foundAct) {
          resolvedActivityId = foundAct.id;
          resolvedActivityName = foundAct.name;
        } else {
          warnings.push(`فعالیت «${rawActName}» برای تسک «${title || "جدید"}» پیدا نشد.`);
        }
      }

      const item: ExternalAiPatchTaskCreate = {
        ...(client_ref ? { client_ref } : {}),
        title,
        priority,
        ...(scheduled_date ? { scheduled_date } : {}),
        ...(cleanTags.length > 0 ? { tags: cleanTags } : {}),
        ...(resolvedActivityId ? { activity_id: resolvedActivityId } : {}),
        ...(rawActName ? { activity_name: rawActName } : {}),
        ...(description !== undefined ? { description } : {}),
      };

      if (!title) {
        const w = "تسک جدید بدون عنوان نادیده گرفته شد.";
        warnings.push(w);
        previewCreateTasks.push({
          item,
          valid: false,
          warning: w,
          cleanTags,
          resolvedActivityId,
          resolvedActivityName,
          previewLabel: "تسک بدون عنوان",
        });
        continue;
      }

      if (rawItem.scheduled_date !== undefined && !scheduled_date) {
        warnings.push(`تاریخ نامعتبر برای تسک جدید «${title}» نادیده گرفته شد.`);
      }

      if (client_ref) {
        pendingCreateRefTitles.set(client_ref, title);
      }

      const parsedSubtasks =
        description !== undefined
          ? parseDescriptionLines(description)
              .filter((l) => l.isCheckable)
              .map((l) => ({ text: l.text, isChecked: l.isChecked }))
          : undefined;

      validCreateTasks.push(item);
      previewCreateTasks.push({
        item,
        valid: true,
        cleanTags,
        resolvedActivityId,
        resolvedActivityName,
        parsedSubtasks,
        previewLabel: title,
        previewDetail: [
          scheduled_date ? `${toShamsiShort(scheduled_date)} (${scheduled_date})` : "",
          resolvedActivityName ? `فعالیت: ${resolvedActivityName}` : "",
          client_ref ? `مرجع: @ref:${client_ref}` : "",
        ]
          .filter(Boolean)
          .join(" · "),
      });
    }
  }

  // 1. edit_tasks
  const validEditTasks: ExternalAiPatchTaskEdit[] = [];
  const previewEditTasks: ParsedExternalPatchResult["preview"]["editTasks"] = [];
  if (Array.isArray(rawObj.edit_tasks)) {
    for (const rawItem of rawObj.edit_tasks) {
      if (!rawItem || typeof rawItem !== "object") continue;
      const taskId = typeof rawItem.taskId === "string" ? rawItem.taskId.trim() : "";
      const existing = taskById.get(taskId);
      const priority =
        rawItem.priority === "low" || rawItem.priority === "medium" || rawItem.priority === "high"
          ? rawItem.priority
          : undefined;
      const scheduled_date = isValidIsoDate(rawItem.scheduled_date)
        ? rawItem.scheduled_date.trim()
        : undefined;
      const title =
        typeof rawItem.title === "string" && rawItem.title.trim()
          ? rawItem.title.trim()
          : undefined;
      const description =
        typeof rawItem.description === "string" ? rawItem.description : undefined;

      const item: ExternalAiPatchTaskEdit = {
        taskId,
        ...(title !== undefined ? { title } : {}),
        ...(priority !== undefined ? { priority } : {}),
        ...(scheduled_date !== undefined ? { scheduled_date } : {}),
        ...(description !== undefined ? { description } : {}),
      };

      if (!existing) {
        const w = `تسک با شناسه «${taskId || "نامشخص"}» پیدا نشد و نادیده گرفته می‌شود.`;
        warnings.push(w);
        previewEditTasks.push({
          item,
          valid: false,
          warning: w,
          previewLabel: title || taskId || "تسک نامعتبر",
        });
        continue;
      }

      if (rawItem.scheduled_date !== undefined && !scheduled_date) {
        warnings.push(`تاریخ نامعتبر برای تسک «${existing.title}» نادیده گرفته شد.`);
      }

      const changesDesc: string[] = [];
      if (title && title !== existing.title) changesDesc.push(`عنوان جدید: ${title}`);
      if (priority && priority !== existing.priority) changesDesc.push(`اولویت: ${priority}`);
      if (scheduled_date) changesDesc.push(`تاریخ: ${toShamsiShort(scheduled_date)} (${scheduled_date})`);
      if (description !== undefined) changesDesc.push("به‌روزرسانی توضیحات/سابتسک‌ها");

      const parsedSubtasks =
        description !== undefined
          ? parseDescriptionLines(description)
              .filter((l) => l.isCheckable)
              .map((l) => ({ text: l.text, isChecked: l.isChecked }))
          : undefined;

      validEditTasks.push(item);
      previewEditTasks.push({
        item,
        valid: true,
        existingTitle: existing.title,
        existingTags: existing.tags || [],
        existingDate: existing.scheduled_date,
        existingPriority: existing.priority,
        parsedSubtasks,
        previewLabel: title || existing.title,
        previewDetail: changesDesc.join(" · ") || "بدون تغییر محسوس",
      });
    }
  }

  // 1B. delete_tasks (v2)
  const validDeleteTasks: ExternalAiPatchTaskDelete[] = [];
  const previewDeleteTasks: ParsedExternalPatchResult["preview"]["deleteTasks"] = [];
  if (Array.isArray(rawObj.delete_tasks)) {
    const seenDeleteIds = new Set<string>();
    for (const rawDel of rawObj.delete_tasks) {
      if (!rawDel || typeof rawDel !== "object") continue;
      const taskId = typeof rawDel.taskId === "string" ? rawDel.taskId.trim() : "";
      const reason =
        typeof rawDel.reason === "string" && rawDel.reason.trim()
          ? rawDel.reason.trim()
          : undefined;
      if (!taskId || seenDeleteIds.has(taskId)) continue;
      seenDeleteIds.add(taskId);

      const item: ExternalAiPatchTaskDelete = {
        taskId,
        ...(reason ? { reason } : {}),
      };
      const existing = taskById.get(taskId);
      if (!existing) {
        const w = `تسک پیشنهادی برای حذف با شناسه «${taskId}» پیدا نشد.`;
        warnings.push(w);
        previewDeleteTasks.push({
          item,
          valid: false,
          warning: w,
          previewLabel: taskId,
        });
        continue;
      }

      validDeleteTasks.push(item);
      previewDeleteTasks.push({
        item,
        valid: true,
        existingTitle: existing.title,
        existingDate: existing.scheduled_date,
        existingPriority: existing.priority,
        existingTags: existing.tags || [],
        previewLabel: existing.title,
        previewDetail: reason || "پیشنهاد حذف توسط AI",
      });
    }
  }

  // 2. bulk_reschedule_by_tags
  const validBulkReschedules: ExternalAiPatchBulkReschedule[] = [];
  const previewBulkReschedules: ParsedExternalPatchResult["preview"]["bulkReschedules"] = [];
  if (Array.isArray(rawObj.bulk_reschedule_by_tags)) {
    for (const rawRule of rawObj.bulk_reschedule_by_tags) {
      if (!rawRule || typeof rawRule !== "object") continue;
      const rawTags: string[] = cleanTagsList(rawRule.tags);
      const newScheduledDate = isValidIsoDate(rawRule.newScheduledDate)
        ? rawRule.newScheduledDate.trim()
        : undefined;
      const shiftDays =
        typeof rawRule.shiftDays === "number" && Number.isFinite(rawRule.shiftDays)
          ? Math.round(rawRule.shiftDays)
          : undefined;
      const taskIds = Array.isArray(rawRule.taskIds)
        ? rawRule.taskIds
            .filter((x: unknown): x is string => typeof x === "string" && x.trim().length > 0)
            .map((x: string) => x.trim())
        : undefined;

      const rule: ExternalAiPatchBulkReschedule = {
        tags: rawTags,
        ...(shiftDays !== undefined ? { shiftDays } : {}),
        ...(newScheduledDate !== undefined ? { newScheduledDate } : {}),
        ...(taskIds && taskIds.length > 0 ? { taskIds } : {}),
      };

      if ((rawTags.length === 0 && (!taskIds || taskIds.length === 0)) || (!newScheduledDate && shiftDays === undefined)) {
        const w = "قانون انتقال گروهی با هشتگ یا تاریخ/تعداد روز نامعتبر نادیده گرفته شد.";
        warnings.push(w);
        previewBulkReschedules.push({
          item: rule,
          valid: false,
          warning: w,
          matchedTaskCount: 0,
          matchedTaskTitles: [],
          assignments: [],
          previewLabel: rawTags.map((t) => `#${t}`).join(" ") || "قانون نامعتبر",
        });
        continue;
      }

      const normSet = new Set(rawTags.map(normalizeTagToken).filter(Boolean));
      const idSet = new Set(taskIds || []);
      const matched = allTasks.filter((t) => {
        if (t.status === "done") return false;
        if (idSet.size > 0 && idSet.has(t.id)) return true;
        if (normSet.size > 0 && (t.tags || []).some((tg) => normSet.has(normalizeTagToken(tg)))) {
          return true;
        }
        return false;
      });

      const assignments: ExternalAiTaskMoveAssignment[] = [];
      for (const task of matched) {
        let nextDate: string | null = null;
        if (newScheduledDate) {
          nextDate = newScheduledDate;
        } else if (shiftDays !== undefined) {
          const base = isValidIsoDate(task.scheduled_date) ? task.scheduled_date! : todayGreg;
          nextDate = addDays(base, shiftDays);
        }
        if (nextDate) {
          assignments.push({
            taskId: task.id,
            title: task.title,
            priority: task.priority,
            tags: task.tags || [],
            oldDate: task.scheduled_date || "",
            newDate: nextDate,
          });
        }
      }

      if (matched.length === 0) {
        warnings.push(
          `هیچ تسک بازی با هشتگ ${rawTags.map((t) => `#${t}`).join("، ")} پیدا نشد.`
        );
      }

      validBulkReschedules.push(rule);
      previewBulkReschedules.push({
        item: rule,
        valid: matched.length > 0,
        ...(matched.length === 0 ? { warning: "تسک بازی با این هشتگ یافت نشد" } : {}),
        matchedTaskCount: matched.length,
        matchedTaskTitles: matched.slice(0, 6).map((m) => m.title),
        assignments,
        previewLabel: rawTags.map((t) => `#${t}`).join(" ") || `${toPersianDigits(matched.length)} تسک انتخابی`,
        previewDetail: newScheduledDate
          ? `${toPersianDigits(matched.length)} تسک ← ${toShamsiShort(newScheduledDate)} (${newScheduledDate})`
          : `${toPersianDigits(matched.length)} تسک · جابجایی ${shiftDays! > 0 ? `+${toPersianDigits(shiftDays!)}` : toPersianDigits(shiftDays!)} روز`,
      });
    }
  }

  // 3. update_planner
  const validPlannerDays: ExternalAiPatchPlannerDay[] = [];
  const previewPlannerDays: ParsedExternalPatchResult["preview"]["plannerDays"] = [];
  if (Array.isArray(rawObj.update_planner)) {
    for (const rawDay of rawObj.update_planner) {
      if (!rawDay || typeof rawDay !== "object") continue;
      const date = isValidIsoDate(rawDay.date) ? rawDay.date.trim() : "";
      const mode: "merge" | "replace_day" =
        rawDay.mode === "replace_day" ? "replace_day" : "merge";
      const rawSlots = Array.isArray(rawDay.slots) ? rawDay.slots : [];
      const rawDeleteIds = Array.isArray(rawDay.delete_entry_ids)
        ? Array.from(
            new Set<string>(
              rawDay.delete_entry_ids
                .filter((x: unknown): x is string => typeof x === "string" && x.trim().length > 0)
                .map((x: string) => x.trim())
            )
          )
        : [];

      if (
        !date ||
        (rawSlots.length === 0 && (mode !== "merge" || rawDeleteIds.length === 0))
      ) {
        const w = `برنامه پلنر برای تاریخ «${String(rawDay.date || "نامشخص")}» معتبر نیست.`;
        warnings.push(w);
        previewPlannerDays.push({
          item: { date: date || String(rawDay.date || ""), mode, slots: [] },
          valid: false,
          warning: w,
          shamsiDate: date ? toShamsiShort(date) : "نامعتبر",
          mode,
          validSlotCount: 0,
          existingSlotIds: [],
          hasExistingActualData: false,
          deleteEntryInfos: [],
          previewLabel: date || "تاریخ نامعتبر",
        });
        continue;
      }

      const existingDaySlots = PlannerStore.listByDate(date);
      const existingDayById = new Map(existingDaySlots.map((s) => [s.id, s]));
      const hasExistingActualData = existingDaySlots.some((s) =>
        Boolean(
          (s.actual_main || "").trim() ||
            (s.actual_extra || "").trim() ||
            (s.actual_rest || "").trim() ||
            s.is_checked ||
            (s.elapsed_seconds || 0) > 0
        )
      );

      const deleteEntryInfos: Array<{
        id: string;
        found: boolean;
        time_slot?: string;
        subject?: string;
      }> = [];
      const validDeleteIds: string[] = [];
      if (mode === "merge" && rawDeleteIds.length > 0) {
        for (const delId of rawDeleteIds) {
          const foundEntry = existingDayById.get(delId);
          if (foundEntry) {
            validDeleteIds.push(delId);
            deleteEntryInfos.push({
              id: delId,
              found: true,
              time_slot: foundEntry.time_slot,
              subject: foundEntry.subject,
            });
          } else {
            warnings.push(
              `شناسه حذفی «${delId}» در پلنر تاریخ ${toShamsiShort(date)} یافت نشد.`
            );
            deleteEntryInfos.push({ id: delId, found: false });
          }
        }
      }

      const slots: ExternalAiPatchPlannerSlot[] = [];
      const slotRefResolutions: Record<
        number,
        { ref: string; resolvedTitle?: string; found: boolean }
      > = {};

      for (const s of rawSlots) {
        if (!s || typeof s !== "object") continue;
        const entryId =
          typeof s.entryId === "string" && s.entryId.trim() ? s.entryId.trim() : undefined;
        const hasTimeSlot = typeof s.time_slot === "string" && s.time_slot.trim().length > 0;
        const time_slot = hasTimeSlot ? s.time_slot.trim() : undefined;
        const hasPlanMain = "plan_main" in s && s.plan_main !== undefined && s.plan_main !== null;
        const plan_main = hasPlanMain ? String(s.plan_main) : undefined;
        const hasPlanExtra = "plan_extra" in s && s.plan_extra !== undefined && s.plan_extra !== null;
        const plan_extra = hasPlanExtra ? String(s.plan_extra) : undefined;
        const hasPlanRest = "plan_rest" in s && s.plan_rest !== undefined && s.plan_rest !== null;
        const plan_rest = hasPlanRest ? String(s.plan_rest) : undefined;
        const hasSubject = "subject" in s && typeof s.subject === "string";
        const subject = hasSubject ? s.subject.trim() : undefined;
        const task_id =
          s.task_id === null
            ? null
            : typeof s.task_id === "string" && s.task_id.trim()
              ? s.task_id.trim()
              : undefined;
        const habit_id =
          s.habit_id === null
            ? null
            : typeof s.habit_id === "string" && s.habit_id.trim()
              ? s.habit_id.trim()
              : undefined;

        const hasActualMain =
          "actual_main" in s && s.actual_main !== undefined && s.actual_main !== null;
        const hasActualExtra =
          "actual_extra" in s && s.actual_extra !== undefined && s.actual_extra !== null;
        const hasActualRest =
          "actual_rest" in s && s.actual_rest !== undefined && s.actual_rest !== null;
        const hasIsChecked = "is_checked" in s && typeof s.is_checked === "boolean";

        if (
          !time_slot &&
          !hasSubject &&
          !plan_main &&
          !plan_extra &&
          !plan_rest &&
          task_id === undefined &&
          habit_id === undefined &&
          !hasActualMain &&
          !hasActualExtra &&
          !hasActualRest &&
          !hasIsChecked
        ) {
          continue;
        }

        const slotIdx = slots.length;
        if (typeof task_id === "string" && task_id.startsWith("@ref:")) {
          const refKey = task_id.slice(5).trim();
          const pendingTitle = pendingCreateRefTitles.get(refKey);
          const persistedTaskId = persistedRefMap[refKey];
          const persistedTask = persistedTaskId ? taskById.get(persistedTaskId) : undefined;
          if (pendingTitle) {
            slotRefResolutions[slotIdx] = {
              ref: refKey,
              resolvedTitle: pendingTitle,
              found: true,
            };
          } else if (persistedTask) {
            slotRefResolutions[slotIdx] = {
              ref: refKey,
              resolvedTitle: persistedTask.title,
              found: true,
            };
          } else {
            slotRefResolutions[slotIdx] = { ref: refKey, found: false };
            warnings.push(
              `مرجع تسک «@ref:${refKey}» در پارت ${time_slot || "#"} (${toShamsiShort(date)}) یافت نشد.`
            );
          }
        }

        slots.push({
          ...(entryId ? { entryId } : {}),
          ...(mode === "replace_day"
            ? {
                time_slot: time_slot || "00:00 - 00:00",
                plan_main: plan_main ?? "",
                ...(hasPlanExtra ? { plan_extra } : {}),
                plan_rest: plan_rest ?? "",
                subject: subject ?? "",
              }
            : {
                ...(time_slot !== undefined ? { time_slot } : {}),
                ...(hasPlanMain ? { plan_main } : {}),
                ...(hasPlanExtra ? { plan_extra } : {}),
                ...(hasPlanRest ? { plan_rest } : {}),
                ...(hasSubject ? { subject } : {}),
              }),
          ...(task_id !== undefined ? { task_id } : {}),
          ...(habit_id !== undefined ? { habit_id } : {}),
          ...(hasActualMain ? { actual_main: String(s.actual_main).trim() } : {}),
          ...(hasActualExtra ? { actual_extra: String(s.actual_extra).trim() } : {}),
          ...(hasActualRest ? { actual_rest: String(s.actual_rest).trim() } : {}),
          ...(hasIsChecked ? { is_checked: s.is_checked } : {}),
        });
      }

      if (slots.length === 0 && (mode !== "merge" || validDeleteIds.length === 0)) {
        const w = `هیچ اسلات یا حذف معتبری برای پلنر تاریخ ${toShamsiShort(date)} وجود ندارد.`;
        warnings.push(w);
        continue;
      }

      const dayItem: ExternalAiPatchPlannerDay = {
        date,
        mode,
        ...(mode === "merge" && validDeleteIds.length > 0
          ? { delete_entry_ids: validDeleteIds }
          : {}),
        slots,
      };
      validPlannerDays.push(dayItem);
      previewPlannerDays.push({
        item: dayItem,
        valid: true,
        shamsiDate: toShamsiShort(date),
        mode,
        validSlotCount: slots.length,
        existingSlotIds: slots
          .map((sl) => sl.entryId)
          .filter((id): id is string => Boolean(id && existingDayById.has(id))),
        hasExistingActualData,
        deleteEntryInfos,
        slotRefResolutions,
        previewLabel: `${toShamsiShort(date)} (${date})`,
        previewDetail: `${toPersianDigits(slots.length)} پارت زمانی`,
      });
    }
  }

  // 3B. update_planner_preset (v2)
  let validPlannerPreset: ExternalAiPatchPlannerPreset | undefined;
  let previewPlannerPreset: ParsedExternalPatchResult["preview"]["plannerPreset"] = null;
  if (rawObj.update_planner_preset && typeof rawObj.update_planner_preset === "object") {
    const rawPreset = rawObj.update_planner_preset;
    const mode: NonNullable<ExternalAiPatchPlannerPreset["mode"]> =
      rawPreset.mode === "create_and_activate" ||
      rawPreset.mode === "update_by_id" ||
      rawPreset.mode === "update_active"
        ? rawPreset.mode
        : "update_active";
    const presetId =
      typeof rawPreset.presetId === "string" && rawPreset.presetId.trim()
        ? rawPreset.presetId.trim()
        : undefined;
    const activePreset =
      activePresetId !== "default" ? presetById.get(activePresetId) || null : null;
    const targetPreset =
      mode === "update_by_id"
        ? presetId
          ? presetById.get(presetId) || null
          : null
        : mode === "update_active"
          ? activePreset
          : null;

    const name =
      typeof rawPreset.name === "string" && rawPreset.name.trim()
        ? rawPreset.name.trim()
        : targetPreset?.name || "الگوی پیشنهادی AI";
    const activate =
      typeof rawPreset.activate === "boolean"
        ? rawPreset.activate
        : mode === "create_and_activate" || mode === "update_active";

    const rawSlots = Array.isArray(rawPreset.slots) ? rawPreset.slots : [];
    const slots: ExternalAiPatchPlannerPresetSlot[] = [];
    for (let i = 0; i < rawSlots.length; i++) {
      const s = rawSlots[i];
      if (!s || typeof s !== "object") continue;
      const time_slot = typeof s.time_slot === "string" ? s.time_slot.trim() : "";
      const plan_main = s.plan_main !== undefined && s.plan_main !== null ? String(s.plan_main) : "";
      const hasPlanExtra = "plan_extra" in s && s.plan_extra !== undefined && s.plan_extra !== null;
      const plan_extra = hasPlanExtra ? String(s.plan_extra) : "";
      const plan_rest = s.plan_rest !== undefined && s.plan_rest !== null ? String(s.plan_rest) : "";
      const subject = typeof s.subject === "string" ? s.subject.trim() : "";
      if (!time_slot && !subject && !plan_main && !plan_extra) continue;
      slots.push({
        time_slot: time_slot || "00:00 - 00:00",
        plan_main,
        ...(hasPlanExtra ? { plan_extra } : {}),
        plan_rest,
        subject,
        order: typeof s.order === "number" && Number.isFinite(s.order) ? s.order : i,
      });
    }

    const totalPlanMainMinutes = slots.reduce(
      (sum, s) => sum + parseMinutesValue(s.plan_main),
      0
    );
    const totalPlanExtraMinutes = slots.reduce(
      (sum, s) => sum + parseMinutesValue(s.plan_extra),
      0
    );
    const totalPlanRestMinutes = slots.reduce(
      (sum, s) => sum + parseMinutesValue(s.plan_rest, true),
      0
    );

    const presetObj: ExternalAiPatchPlannerPreset = {
      mode,
      ...(presetId ? { presetId } : {}),
      name,
      activate,
      slots,
    };

    const comparisonPreset = targetPreset || activePreset;
    const currentPresetComparison = comparisonPreset
      ? {
          name: comparisonPreset.name,
          totalPlanMainMinutes: comparisonPreset.slots.reduce(
            (sum, s) => sum + parseMinutesValue(s.plan_main),
            0
          ),
          totalPlanExtraMinutes: comparisonPreset.slots.reduce(
            (sum, s) => sum + parseMinutesValue(s.plan_extra),
            0
          ),
          totalPlanRestMinutes: comparisonPreset.slots.reduce(
            (sum, s) => sum + parseMinutesValue(s.plan_rest, true),
            0
          ),
          slotsCount: comparisonPreset.slots.length,
          slots: comparisonPreset.slots,
        }
      : null;

    let isValid = slots.length > 0;
    let presetWarning: string | undefined;
    if (slots.length === 0) {
      presetWarning = "الگوی پلنر بدون اسلات معتبر نادیده گرفته شد.";
      warnings.push(presetWarning);
      isValid = false;
    } else if (mode === "update_by_id" && (!presetId || !targetPreset)) {
      presetWarning = `پریست پلنر با شناسه «${presetId || "نامشخص"}» پیدا نشد.`;
      warnings.push(presetWarning);
      isValid = false;
    }

    if (isValid) {
      validPlannerPreset = presetObj;
    }

    const modeLabels: Record<NonNullable<ExternalAiPatchPlannerPreset["mode"]>, string> = {
      update_active: "ویرایش پریست فعال",
      create_and_activate: "ساخت و فعال‌سازی پریست جدید",
      update_by_id: "ویرایش پریست مشخص",
    };

    const extraLabelForPreview = AppSettingsService.get().plannerExtraColumnLabel;
    previewPlannerPreset = {
      item: presetObj,
      valid: isValid,
      ...(presetWarning ? { warning: presetWarning } : {}),
      totalPlanMainMinutes,
      totalPlanExtraMinutes,
      totalPlanRestMinutes,
      targetPresetName: targetPreset?.name,
      currentPresetComparison,
      previewLabel: `${name} (${modeLabels[mode]})`,
      previewDetail: `${toPersianDigits(slots.length)} پارت · مطالعه ${toPersianDigits(totalPlanMainMinutes)}د${totalPlanExtraMinutes > 0 ? ` · ${extraLabelForPreview} ${toPersianDigits(totalPlanExtraMinutes)}د` : ""} · استراحت ${toPersianDigits(totalPlanRestMinutes)}د`,
    };
  }

  // 4. format_notes
  const validFormatNotes: ExternalAiPatchNoteFormat[] = [];
  const previewFormatNotes: ParsedExternalPatchResult["preview"]["formatNotes"] = [];
  if (Array.isArray(rawObj.format_notes)) {
    for (const rawNote of rawObj.format_notes) {
      if (!rawNote || typeof rawNote !== "object") continue;
      const noteId = typeof rawNote.noteId === "string" ? rawNote.noteId.trim() : "";
      const existing = noteById.get(noteId);
      const newTitle =
        typeof rawNote.newTitle === "string" && rawNote.newTitle.trim()
          ? rawNote.newTitle.trim()
          : undefined;
      const newContent = typeof rawNote.newContent === "string" ? rawNote.newContent : "";

      const item: ExternalAiPatchNoteFormat = {
        noteId,
        ...(newTitle !== undefined ? { newTitle } : {}),
        newContent,
      };

      if (!existing) {
        const w = `یادداشت با شناسه «${noteId || "نامشخص"}» پیدا نشد و نادیده گرفته می‌شود.`;
        warnings.push(w);
        previewFormatNotes.push({
          item,
          valid: false,
          warning: w,
          previewLabel: newTitle || noteId || "نوت نامعتبر",
        });
        continue;
      }

      validFormatNotes.push(item);
      previewFormatNotes.push({
        item,
        valid: true,
        existingTitle: existing.title || "بدون عنوان",
        existingContent: existing.content || "",
        previewLabel: newTitle ? `${existing.title || "بدون عنوان"} ← ${newTitle}` : existing.title || "بدون عنوان",
        previewDetail: `${toPersianDigits((existing.content || "").length)} ← ${toPersianDigits(newContent.length)} کاراکتر`,
      });
    }
  }

  // 4B. create_notes (v2)
  const validCreateNotes: ExternalAiPatchNoteCreate[] = [];
  const previewCreateNotes: ParsedExternalPatchResult["preview"]["createNotes"] = [];
  if (Array.isArray(rawObj.create_notes)) {
    for (const rawNote of rawObj.create_notes) {
      if (!rawNote || typeof rawNote !== "object") continue;
      const title = typeof rawNote.title === "string" ? rawNote.title.trim() : "";
      const content = typeof rawNote.content === "string" ? rawNote.content : "";
      const rawFolderId =
        typeof rawNote.folder_id === "string" && rawNote.folder_id.trim()
          ? rawNote.folder_id.trim()
          : null;
      const cleanTags = cleanTagsList(rawNote.tags);
      const is_pinned = Boolean(rawNote.is_pinned);

      let resolvedFolderId: string | null = null;
      let folderName: string | undefined;
      if (rawFolderId) {
        const folder = folderById.get(rawFolderId);
        if (folder) {
          resolvedFolderId = folder.id;
          folderName = folder.name;
        } else {
          warnings.push(`پوشه یادداشت با شناسه «${rawFolderId}» پیدا نشد؛ نوت در ریشه ساخته می‌شود.`);
        }
      }

      const item: ExternalAiPatchNoteCreate = {
        title: title || "یادداشت جدید",
        content,
        folder_id: resolvedFolderId,
        ...(cleanTags.length > 0 ? { tags: cleanTags } : {}),
        ...(is_pinned ? { is_pinned } : {}),
      };

      if (!title && !content.trim()) {
        const w = "یادداشت جدید خالی بدون عنوان و متن نادیده گرفته شد.";
        warnings.push(w);
        previewCreateNotes.push({
          item,
          valid: false,
          warning: w,
          resolvedFolderId,
          folderName,
          cleanTags,
          previewLabel: "یادداشت خالی",
        });
        continue;
      }

      validCreateNotes.push(item);
      previewCreateNotes.push({
        item,
        valid: true,
        resolvedFolderId,
        folderName,
        cleanTags,
        previewLabel: item.title,
        previewDetail: `${folderName ? `پوشه: ${folderName} · ` : ""}${toPersianDigits(content.length)} کاراکتر`,
      });
    }
  }

  // 4C. manage_habits (v2)
  const validManageHabits: ExternalAiPatchHabitOp[] = [];
  const previewManageHabits: ParsedExternalPatchResult["preview"]["manageHabits"] = [];
  if (Array.isArray(rawObj.manage_habits)) {
    for (const rawHabit of rawObj.manage_habits) {
      if (!rawHabit || typeof rawHabit !== "object") continue;
      const op =
        rawHabit.op === "add" || rawHabit.op === "update" || rawHabit.op === "delete"
          ? rawHabit.op
          : null;
      if (!op) continue;

      const habitId =
        typeof rawHabit.habitId === "string" && rawHabit.habitId.trim()
          ? rawHabit.habitId.trim()
          : undefined;
      const name =
        typeof rawHabit.name === "string" && rawHabit.name.trim()
          ? rawHabit.name.trim()
          : undefined;
      const color =
        typeof rawHabit.color === "string" && rawHabit.color.trim()
          ? rawHabit.color.trim()
          : undefined;
      const rawGroupId =
        rawHabit.group_id === null
          ? null
          : typeof rawHabit.group_id === "string" && rawHabit.group_id.trim()
            ? rawHabit.group_id.trim()
            : undefined;
      const reminder_time =
        rawHabit.reminder_time === null
          ? null
          : typeof rawHabit.reminder_time === "string" && rawHabit.reminder_time.trim()
            ? rawHabit.reminder_time.trim()
            : undefined;
      const reminder_enabled =
        typeof rawHabit.reminder_enabled === "boolean" ? rawHabit.reminder_enabled : undefined;
      const allow_bonus_days =
        typeof rawHabit.allow_bonus_days === "boolean" ? rawHabit.allow_bonus_days : undefined;

      let target_weekdays: WeekdayIndex[] | undefined = undefined;
      let weekdaysInvalidWarning: string | undefined;
      if (rawHabit.target_weekdays !== undefined) {
        if (!Array.isArray(rawHabit.target_weekdays)) {
          weekdaysInvalidWarning = "فیلد target_weekdays نامعتبر بود و نادیده گرفته شد.";
        } else if (rawHabit.target_weekdays.length === 0) {
          target_weekdays = normalizeHabitWeekdays([]);
        } else {
          const validNums = rawHabit.target_weekdays.filter(
            (n: unknown): n is number =>
              typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 6
          );
          if (validNums.length === 0) {
            weekdaysInvalidWarning = "مقادیر target_weekdays خارج از بازه ۰ تا ۶ بود و نادیده گرفته شد.";
          } else {
            target_weekdays = normalizeHabitWeekdays(validNums);
          }
        }
      }
      if (weekdaysInvalidWarning) {
        warnings.push(weekdaysInvalidWarning);
      }
      const scheduleLabel =
        target_weekdays !== undefined ? formatHabitWeekdaysPersian(target_weekdays) : undefined;

      let resolvedGroupId = rawGroupId;
      let groupName: string | undefined;
      if (typeof rawGroupId === "string") {
        const g = habitGroupById.get(rawGroupId);
        if (g) {
          groupName = g.name;
        } else {
          warnings.push(`گروه عادت با شناسه «${rawGroupId}» پیدا نشد.`);
          resolvedGroupId = undefined;
        }
      }

      const item: ExternalAiPatchHabitOp = {
        op,
        ...(habitId ? { habitId } : {}),
        ...(name ? { name } : {}),
        ...(color ? { color } : {}),
        ...(resolvedGroupId !== undefined ? { group_id: resolvedGroupId } : {}),
        ...(target_weekdays !== undefined ? { target_weekdays } : {}),
        ...(allow_bonus_days !== undefined ? { allow_bonus_days } : {}),
        ...(reminder_time !== undefined ? { reminder_time } : {}),
        ...(reminder_enabled !== undefined ? { reminder_enabled } : {}),
      };

      const detailParts: string[] = [];
      if (groupName) detailParts.push(`گروه: ${groupName}`);
      if (scheduleLabel) detailParts.push(`برنامه: ${scheduleLabel}`);
      if (allow_bonus_days !== undefined) {
        detailParts.push(allow_bonus_days ? "ثبت اضافه: مجاز" : "ثبت اضافه: قفل");
      }

      if (op === "add") {
        if (!name) {
          const w = "عادت جدید بدون نام نادیده گرفته شد.";
          warnings.push(w);
          previewManageHabits.push({
            item,
            valid: false,
            warning: w,
            scheduleLabel,
            previewLabel: "عادت بدون نام",
          });
          continue;
        }
        validManageHabits.push(item);
        previewManageHabits.push({
          item,
          valid: true,
          groupName,
          scheduleLabel,
          previewLabel: name,
          previewDetail: detailParts.length > 0 ? `افزودن عادت (${detailParts.join(" · ")})` : "افزودن عادت جدید",
        });
        continue;
      }

      const existing = habitId ? habitById.get(habitId) : undefined;
      if (!existing) {
        const w = `عادت با شناسه «${habitId || "نامشخص"}» پیدا نشد.`;
        warnings.push(w);
        previewManageHabits.push({
          item,
          valid: false,
          warning: w,
          scheduleLabel,
          previewLabel: name || habitId || "عادت نامعتبر",
        });
        continue;
      }

      if (op === "delete" && existing.id === SYSTEM_HABIT_ID) {
        const w = "عادت سیستمی «ماندن در محیط درس» قابل حذف نیست.";
        warnings.push(w);
        previewManageHabits.push({
          item,
          valid: false,
          isSystemProtected: true,
          warning: w,
          existingName: existing.name,
          scheduleLabel,
          previewLabel: existing.name,
        });
        continue;
      }

      validManageHabits.push(item);
      previewManageHabits.push({
        item,
        valid: true,
        existingName: existing.name,
        groupName,
        scheduleLabel,
        previewLabel: name || existing.name,
        previewDetail:
          op === "delete"
            ? "حذف عادت"
            : detailParts.length > 0
              ? `ویرایش (${detailParts.join(" · ")})`
              : "ویرایش عادت",
      });
    }
  }

  // 4D. manage_srs (v2)
  const validManageSrs: ExternalAiPatchSrsOp[] = [];
  const previewManageSrs: ParsedExternalPatchResult["preview"]["manageSrs"] = [];
  if (Array.isArray(rawObj.manage_srs)) {
    for (const rawSrs of rawObj.manage_srs) {
      if (!rawSrs || typeof rawSrs !== "object") continue;
      const op =
        rawSrs.op === "add" ||
        rawSrs.op === "update" ||
        rawSrs.op === "reschedule" ||
        rawSrs.op === "delete"
          ? rawSrs.op
          : null;
      if (!op) continue;

      const topicId =
        typeof rawSrs.topicId === "string" && rawSrs.topicId.trim()
          ? rawSrs.topicId.trim()
          : undefined;
      const title =
        typeof rawSrs.title === "string" && rawSrs.title.trim()
          ? rawSrs.title.trim()
          : undefined;
      const description =
        typeof rawSrs.description === "string" ? rawSrs.description : undefined;
      const next_review_date = isValidIsoDate(rawSrs.next_review_date)
        ? rawSrs.next_review_date.trim()
        : undefined;
      const reset_stage = typeof rawSrs.reset_stage === "boolean" ? rawSrs.reset_stage : undefined;

      const item: ExternalAiPatchSrsOp = {
        op,
        ...(topicId ? { topicId } : {}),
        ...(title ? { title } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(next_review_date ? { next_review_date } : {}),
        ...(reset_stage !== undefined ? { reset_stage } : {}),
      };

      if (op === "add") {
        if (!title) {
          const w = "موضوع SRS جدید بدون عنوان نادیده گرفته شد.";
          warnings.push(w);
          previewManageSrs.push({
            item,
            valid: false,
            warning: w,
            previewLabel: "موضوع بدون عنوان",
          });
          continue;
        }
        validManageSrs.push(item);
        previewManageSrs.push({
          item,
          valid: true,
          previewLabel: title,
          previewDetail: next_review_date
            ? `مرور اول: ${toShamsiShort(next_review_date)} (${next_review_date})`
            : "افزودن موضوع مرور فاصله‌دار",
        });
        continue;
      }

      const existing = topicId ? topicById.get(topicId) : undefined;
      if (!existing) {
        const w = `موضوع SRS با شناسه «${topicId || "نامشخص"}» پیدا نشد.`;
        warnings.push(w);
        previewManageSrs.push({
          item,
          valid: false,
          warning: w,
          previewLabel: title || topicId || "موضوع نامعتبر",
        });
        continue;
      }

      if (op === "reschedule" && !next_review_date && !reset_stage) {
        const w = `تغییر زمان موضوع «${existing.title}» بدون تاریخ مرور معتبر نادیده گرفته شد.`;
        warnings.push(w);
        previewManageSrs.push({
          item,
          valid: false,
          warning: w,
          existingTitle: existing.title,
          existingNextReviewDate: existing.next_review_date,
          previewLabel: existing.title,
        });
        continue;
      }

      validManageSrs.push(item);
      previewManageSrs.push({
        item,
        valid: true,
        existingTitle: existing.title,
        existingNextReviewDate: existing.next_review_date,
        existingStageLabel: `${toPersianDigits(existing.review_count)}/${toPersianDigits(existing.total_stages)}`,
        previewLabel: title || existing.title,
        previewDetail:
          op === "delete"
            ? "حذف موضوع مرور"
            : [
                next_review_date ? `موعد جدید: ${toShamsiShort(next_review_date)}` : "",
                reset_stage ? "ریست مرحله به ۰" : "",
              ]
                .filter(Boolean)
                .join(" · ") || "ویرایش موضوع",
      });
    }
  }

  // 4D-calls. manage_calls (v2)
  const validManageCalls: ExternalAiPatchCallOp[] = [];
  const previewManageCalls: ParsedExternalPatchResult["preview"]["manageCalls"] = [];
  const validAllowedViewIds = new Set([
    "tasks",
    "kanban",
    "planner",
    "calendar",
    "habits",
    "going_up",
    "srs",
    "quiz",
    "motivation",
    "notes",
    "postpone",
    "taharat",
    "calls",
    "ai",
    "settings",
  ]);
  if (Array.isArray(rawObj.manage_calls)) {
    for (const rawCall of rawObj.manage_calls) {
      if (!rawCall || typeof rawCall !== "object") continue;
      const op =
        rawCall.op === "add" || rawCall.op === "update" || rawCall.op === "delete"
          ? rawCall.op
          : null;
      if (!op) continue;

      const callId =
        typeof rawCall.callId === "string" && rawCall.callId.trim()
          ? rawCall.callId.trim()
          : undefined;
      const title =
        typeof rawCall.title === "string" && rawCall.title.trim()
          ? rawCall.title.trim()
          : undefined;
      const enabled = typeof rawCall.enabled === "boolean" ? rawCall.enabled : undefined;
      const trigger_mode: CallTriggerMode | undefined =
        rawCall.trigger_mode === "morning_on_open"
          ? "morning_on_open"
          : rawCall.trigger_mode === "scheduled"
            ? "scheduled"
            : undefined;
      const time =
        typeof rawCall.time === "string" && /^\d{1,2}:\d{2}$/.test(rawCall.time.trim())
          ? rawCall.time.trim()
          : undefined;
      const schedule_type: CallScheduleType | undefined =
        rawCall.schedule_type === "daily" ||
        rawCall.schedule_type === "weekdays" ||
        rawCall.schedule_type === "specific_date" ||
        rawCall.schedule_type === "habit_sync"
          ? rawCall.schedule_type
          : undefined;

      let weekdays: WeekdayIndex[] | undefined;
      if (Array.isArray(rawCall.weekdays)) {
        const nums = rawCall.weekdays.filter(
          (n: unknown): n is number =>
            typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 6
        );
        if (nums.length > 0) weekdays = normalizeHabitWeekdays(nums);
      }

      const target_date = isValidIsoDate(rawCall.target_date)
        ? rawCall.target_date.trim()
        : undefined;
      const linked_habit_id =
        rawCall.linked_habit_id === null
          ? null
          : typeof rawCall.linked_habit_id === "string" && rawCall.linked_habit_id.trim()
            ? rawCall.linked_habit_id.trim()
            : undefined;
      const allow_snooze =
        typeof rawCall.allow_snooze === "boolean" ? rawCall.allow_snooze : undefined;
      const snooze_minutes =
        typeof rawCall.snooze_minutes === "number" &&
        Number.isFinite(rawCall.snooze_minutes) &&
        rawCall.snooze_minutes > 0
          ? Math.min(120, Math.max(1, Math.round(rawCall.snooze_minutes)))
          : undefined;
      const allowed_views: string[] | undefined = Array.isArray(rawCall.allowed_views)
        ? Array.from(
            new Set<string>(
              rawCall.allowed_views
                .filter((v: unknown): v is string => typeof v === "string" && validAllowedViewIds.has(v.trim()))
                .map((v: string) => v.trim())
            )
          )
        : undefined;

      const stepRefResolutions: Record<
        number,
        { ref: string; resolvedTitle?: string; found: boolean }
      > = {};
      let steps: ExternalAiPatchCallStep[] | undefined;
      if (Array.isArray(rawCall.steps)) {
        const parsedSteps: ExternalAiPatchCallStep[] = [];
        for (const rawStep of rawCall.steps) {
          if (!rawStep || typeof rawStep !== "object") continue;
          const stText = typeof rawStep.text === "string" ? rawStep.text.trim() : "";
          if (!stText) continue;
          const stType: CallStepType =
            rawStep.step_type === "timer" || rawStep.step_type === "guided_views"
              ? rawStep.step_type
              : "confirm";
          const stDurRaw = Number(rawStep.duration_minutes);
          const stDur =
            stType === "timer"
              ? Number.isFinite(stDurRaw) && stDurRaw > 0
                ? Math.min(240, Math.max(1, Math.round(stDurRaw)))
                : 10
              : undefined;
          const stLinkedHabit =
            rawStep.linked_habit_id === null
              ? null
              : typeof rawStep.linked_habit_id === "string" && rawStep.linked_habit_id.trim()
                ? rawStep.linked_habit_id.trim()
                : undefined;
          const stLinkedTask =
            rawStep.linked_task_id === null
              ? null
              : typeof rawStep.linked_task_id === "string" && rawStep.linked_task_id.trim()
                ? rawStep.linked_task_id.trim()
                : undefined;

          const curIdx = parsedSteps.length;
          if (typeof stLinkedTask === "string" && stLinkedTask.startsWith("@ref:")) {
            const refKey = stLinkedTask.slice(5).trim();
            const pendingTitle = pendingCreateRefTitles.get(refKey);
            const persistedTaskId = persistedRefMap[refKey];
            const persistedTaskTitle = persistedTaskId
              ? taskById.get(persistedTaskId)?.title
              : undefined;
            const resolvedTitle = pendingTitle || persistedTaskTitle;
            const found = Boolean(resolvedTitle);
            stepRefResolutions[curIdx] = {
              ref: refKey,
              ...(resolvedTitle ? { resolvedTitle } : {}),
              found,
            };
            if (!found) {
              warnings.push(
                `مرجع «@ref:${refKey}» در مرحله تماس «${title || callId || "تماس"}» پیدا نشد.`
              );
            }
          }

          parsedSteps.push({
            ...(typeof rawStep.id === "string" && rawStep.id.trim()
              ? { id: rawStep.id.trim() }
              : {}),
            text: stText,
            step_type: stType,
            ...(stDur !== undefined ? { duration_minutes: stDur } : {}),
            ...(stLinkedHabit !== undefined ? { linked_habit_id: stLinkedHabit } : {}),
            ...(stLinkedTask !== undefined ? { linked_task_id: stLinkedTask } : {}),
            ...(typeof rawStep.auto_complete_linked === "boolean"
              ? { auto_complete_linked: rawStep.auto_complete_linked }
              : {}),
          });
        }
        steps = parsedSteps;
      }

      const item: ExternalAiPatchCallOp = {
        op,
        ...(callId ? { callId } : {}),
        ...(title ? { title } : {}),
        ...(enabled !== undefined ? { enabled } : {}),
        ...(trigger_mode ? { trigger_mode } : {}),
        ...(time ? { time } : {}),
        ...(schedule_type ? { schedule_type } : {}),
        ...(weekdays ? { weekdays } : {}),
        ...(target_date ? { target_date } : {}),
        ...(linked_habit_id !== undefined ? { linked_habit_id } : {}),
        ...(allow_snooze !== undefined ? { allow_snooze } : {}),
        ...(snooze_minutes !== undefined ? { snooze_minutes } : {}),
        ...(allowed_views !== undefined ? { allowed_views } : {}),
        ...(steps !== undefined ? { steps } : {}),
      };

      const scheduleLabel =
        schedule_type === "weekdays" && weekdays
          ? `روزهای: ${formatHabitWeekdaysPersian(weekdays)}`
          : schedule_type === "specific_date" && target_date
            ? `تاریخ: ${toShamsiShort(target_date)}`
            : schedule_type === "habit_sync"
              ? `سینک عادت${linked_habit_id && habitById.get(linked_habit_id) ? `: ${habitById.get(linked_habit_id)!.name}` : ""}`
              : schedule_type === "daily"
                ? "هر روز"
                : undefined;

      if (op === "add") {
        if (!title || !steps || steps.length === 0) {
          const w = "سناریوی تماس جدید بدون عنوان یا بدون مرحله معتبر نادیده گرفته شد.";
          warnings.push(w);
          previewManageCalls.push({
            item,
            valid: false,
            warning: w,
            scheduleLabel,
            previewLabel: title || "تماس بدون عنوان",
          });
          continue;
        }
        validManageCalls.push(item);
        previewManageCalls.push({
          item,
          valid: true,
          scheduleLabel,
          ...(Object.keys(stepRefResolutions).length > 0 ? { stepRefResolutions } : {}),
          previewLabel: title,
          previewDetail: [
            trigger_mode === "morning_on_open"
              ? `صبح${time ? ` (${time})` : ""}`
              : time
                ? `ساعت ${time}`
                : "زمان‌بندی‌شده",
            scheduleLabel || "",
            `${toPersianDigits(steps.length)} مرحله`,
          ]
            .filter(Boolean)
            .join(" · "),
        });
        continue;
      }

      const existing = callId ? callById.get(callId) : undefined;
      if (!existing) {
        const w = `سناریوی تماس با شناسه «${callId || "نامشخص"}» پیدا نشد.`;
        warnings.push(w);
        previewManageCalls.push({
          item,
          valid: false,
          warning: w,
          scheduleLabel,
          previewLabel: title || callId || "تماس نامعتبر",
        });
        continue;
      }

      let preservedAudioCount = 0;
      if (op === "update") {
        if (existing.ringtone_local_ref) preservedAudioCount += 1;
        const existingStepById = new Map(existing.steps.map((s) => [s.id, s]));
        if (steps) {
          for (const st of steps) {
            if (st.id && existingStepById.get(st.id)?.local_audio_ref) {
              preservedAudioCount += 1;
            }
          }
        } else {
          preservedAudioCount += existing.steps.filter((s) => Boolean(s.local_audio_ref)).length;
        }
      }

      validManageCalls.push(item);
      previewManageCalls.push({
        item,
        valid: true,
        existingTitle: existing.title,
        scheduleLabel,
        preservedAudioCount,
        ...(Object.keys(stepRefResolutions).length > 0 ? { stepRefResolutions } : {}),
        previewLabel: title || existing.title,
        previewDetail:
          op === "delete"
            ? "حذف سناریوی تماس"
            : [
                trigger_mode === "morning_on_open"
                  ? `صبح${time ? ` (${time})` : ""}`
                  : time
                    ? `ساعت ${time}`
                    : "",
                scheduleLabel || "",
                steps ? `${toPersianDigits(steps.length)} مرحله` : "",
              ]
                .filter(Boolean)
                .join(" · ") || "ویرایش سناریوی تماس",
      });
    }
  }

  // 4E. update_motivation (v2)
  let validMotivation: ExternalAiPatchMotivation | undefined;
  let previewMotivation: ParsedExternalPatchResult["preview"]["updateMotivation"] = null;
  if (rawObj.update_motivation && typeof rawObj.update_motivation === "object") {
    const rawMot = rawObj.update_motivation;
    const konkur_date = isValidIsoDate(rawMot.konkur_date)
      ? rawMot.konkur_date.trim()
      : undefined;
    const final_exams_date = isValidIsoDate(rawMot.final_exams_date)
      ? rawMot.final_exams_date.trim()
      : undefined;

    if (rawMot.konkur_date !== undefined && !konkur_date) {
      warnings.push("تاریخ کنکور نامعتبر در update_motivation نادیده گرفته شد.");
    }
    if (rawMot.final_exams_date !== undefined && !final_exams_date) {
      warnings.push("تاریخ امتحانات نهایی نامعتبر در update_motivation نادیده گرفته شد.");
    }

    const add_memories: Array<{ title: string; description: string }> = [];
    if (Array.isArray(rawMot.add_memories)) {
      for (const m of rawMot.add_memories) {
        if (!m || typeof m !== "object") continue;
        const t = typeof m.title === "string" ? m.title.trim() : "";
        const d = typeof m.description === "string" ? m.description.trim() : "";
        if (!t) continue;
        add_memories.push({ title: t, description: d });
      }
    }

    const delete_memory_ids: string[] = [];
    const deleteMemoriesInfo: Array<{
      id: string;
      found: boolean;
      title?: string;
      description?: string;
    }> = [];
    if (Array.isArray(rawMot.delete_memory_ids)) {
      const seen = new Set<string>();
      for (const rawId of rawMot.delete_memory_ids) {
        const id = typeof rawId === "string" ? rawId.trim() : "";
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const found = motivationMemoryById.get(id);
        if (!found) {
          warnings.push(`خاطره انگیزشی با شناسه «${id}» پیدا نشد.`);
          deleteMemoriesInfo.push({ id, found: false });
        } else {
          delete_memory_ids.push(id);
          deleteMemoriesInfo.push({
            id,
            found: true,
            title: found.title,
            description: found.description,
          });
        }
      }
    }

    const hasAny =
      Boolean(konkur_date) ||
      Boolean(final_exams_date) ||
      add_memories.length > 0 ||
      delete_memory_ids.length > 0;

    if (hasAny) {
      validMotivation = {
        ...(konkur_date ? { konkur_date } : {}),
        ...(final_exams_date ? { final_exams_date } : {}),
        ...(add_memories.length > 0 ? { add_memories } : {}),
        ...(delete_memory_ids.length > 0 ? { delete_memory_ids } : {}),
      };
      previewMotivation = {
        item: validMotivation,
        valid: true,
        currentKonkurDate: MotivationStore.getKonkurDate(),
        currentFinalExamsDate: MotivationStore.getFinalExamsDate(),
        deleteMemoriesInfo,
        previewLabel: "تنظیمات انگیزه و روزشمارها",
        previewDetail: [
          konkur_date ? `کنکور: ${toShamsiShort(konkur_date)}` : "",
          final_exams_date ? `نهایی: ${toShamsiShort(final_exams_date)}` : "",
          add_memories.length > 0 ? `+${toPersianDigits(add_memories.length)} خاطره` : "",
          delete_memory_ids.length > 0 ? `${toPersianDigits(delete_memory_ids.length)} حذف` : "",
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }
  }

  // 5. memory_updates
  const validMemoryUpdates: AiMemoryUpdateOp[] = [];
  const previewMemoryUpdates: ParsedExternalPatchResult["preview"]["memoryUpdates"] = [];
  if (Array.isArray(rawObj.memory_updates)) {
    for (const rawMem of rawObj.memory_updates) {
      if (!rawMem || typeof rawMem !== "object") continue;
      const rawOpStr = rawMem.op;
      if (
        rawOpStr !== "add" &&
        rawOpStr !== "update" &&
        rawOpStr !== "merge" &&
        rawOpStr !== "remove"
      ) {
        continue;
      }
      const op: AiMemoryUpdateOp["op"] = rawOpStr;

      const targetId =
        typeof rawMem.targetId === "string" && rawMem.targetId.trim()
          ? rawMem.targetId.trim()
          : undefined;
      const mergeIds = Array.isArray(rawMem.mergeIds)
        ? rawMem.mergeIds.filter((x: unknown): x is string => typeof x === "string" && x.trim().length > 0)
        : undefined;
      const category = normalizeCategory(rawMem.category);
      const status: AiMemoryStatus = rawMem.status === "confirmed" ? "confirmed" : "hypothesis";
      const confidence = clampConfidence(rawMem.confidence, status === "confirmed" ? 10 : 5);
      const text = typeof rawMem.text === "string" ? rawMem.text.trim() : "";

      const memOp: AiMemoryUpdateOp = {
        op,
        ...(targetId ? { targetId } : {}),
        ...(mergeIds ? { mergeIds } : {}),
        category,
        text,
        confidence,
        status,
        ...(rawMem.sensitive === true ? { sensitive: true } : {}),
      };

      const existing = targetId ? memoryById.get(targetId) : undefined;
      if ((op === "remove" || op === "update") && (!targetId || !existing)) {
        const w = `آیتم حافظه با شناسه «${targetId || "نامشخص"}» برای ${op === "remove" ? "حذف" : "به‌روزرسانی"} پیدا نشد.`;
        warnings.push(w);
        previewMemoryUpdates.push({
          item: memOp,
          valid: false,
          warning: w,
          previewLabel: text || targetId || "آیتم نامعتبر",
        });
        continue;
      }
      if (op !== "remove" && !text) {
        warnings.push("تغییر حافظه بدون متن نادیده گرفته شد.");
        continue;
      }

      const opLabels: Record<AiMemoryUpdateOp["op"], string> = {
        add: "افزودن",
        update: "ویرایش",
        merge: "ادغام",
        remove: "حذف",
      };

      validMemoryUpdates.push(memOp);
      previewMemoryUpdates.push({
        item: memOp,
        valid: true,
        existingText: existing?.text,
        oldConfidence: existing?.confidence,
        previousStatus: existing?.status,
        previewLabel: `${opLabels[op]} · ${AI_MEMORY_CATEGORY_LABELS[category]} (${toPersianDigits(confidence)}/۱۰)`,
        previewDetail: op === "remove" ? existing?.text : text,
      });
    }
  }

  // 6. reschedule_overdue
  const validRescheduleOverdue: ExternalAiPatchRescheduleOverdue[] = [];
  const previewRescheduleOverdue: ParsedExternalPatchResult["preview"]["rescheduleOverdue"] = [];
  const rawOverdueList = Array.isArray(rawObj.reschedule_overdue)
    ? rawObj.reschedule_overdue
    : rawObj.reschedule_overdue && typeof rawObj.reschedule_overdue === "object"
      ? [rawObj.reschedule_overdue]
      : [];

  for (const rawRule of rawOverdueList) {
    if (!rawRule || typeof rawRule !== "object") continue;
    const mode: "to_date" | "spread_daily" =
      rawRule.mode === "spread_daily" ? "spread_daily" : "to_date";
    const startDate = isValidIsoDate(rawRule.startDate) ? rawRule.startDate.trim() : "";
    const maxPerDay =
      typeof rawRule.maxPerDay === "number" && Number.isFinite(rawRule.maxPerDay) && rawRule.maxPerDay > 0
        ? Math.max(1, Math.min(30, Math.round(rawRule.maxPerDay)))
        : undefined;
    const taskIds = Array.isArray(rawRule.taskIds)
      ? rawRule.taskIds
          .filter((x: unknown): x is string => typeof x === "string" && x.trim().length > 0)
          .map((x: string) => x.trim())
      : undefined;

    const rule: ExternalAiPatchRescheduleOverdue = {
      mode,
      startDate,
      ...(maxPerDay !== undefined ? { maxPerDay } : {}),
      ...(taskIds && taskIds.length > 0 ? { taskIds } : {}),
    };

    if (!startDate) {
      const w = "قانون انتقال تسک‌های عقب‌افتاده بدون تاریخ شروع معتبر (startDate) نادیده گرفته شد.";
      warnings.push(w);
      previewRescheduleOverdue.push({
        item: rule,
        valid: false,
        warning: w,
        matchedTaskCount: 0,
        matchedTaskTitles: [],
        daysCount: 0,
        assignments: [],
        previewLabel: "انتقال تسک‌های عقب‌افتاده",
      });
      continue;
    }

    const plan = computeRescheduleOverduePlan({
      mode,
      startDate,
      maxPerDay,
      taskIds,
    });

    if (plan.assignments.length === 0) {
      warnings.push("تسک عقب‌افتاده بازی برای انتقال یافت نشد.");
    }

    const assignments: ExternalAiTaskMoveAssignment[] = plan.assignments.map((a) => ({
      taskId: a.task.id,
      title: a.task.title,
      priority: a.task.priority,
      tags: a.task.tags || [],
      oldDate: a.oldDate,
      newDate: a.newDate,
    }));

    validRescheduleOverdue.push(rule);
    previewRescheduleOverdue.push({
      item: rule,
      valid: plan.assignments.length > 0,
      ...(plan.assignments.length === 0 ? { warning: "تسک عقب‌افتاده‌ای یافت نشد" } : {}),
      matchedTaskCount: plan.assignments.length,
      matchedTaskTitles: plan.assignments.slice(0, 6).map((a) => a.task.title),
      daysCount: plan.daysCount,
      assignments,
      previewLabel:
        mode === "spread_daily"
          ? `پخش روزانه معوق‌ها از ${toShamsiShort(startDate)}`
          : `انتقال همه معوق‌ها به ${toShamsiShort(startDate)}`,
      previewDetail:
        plan.assignments.length > 0
          ? mode === "spread_daily"
            ? `${toPersianDigits(plan.assignments.length)} تسک در ${toPersianDigits(plan.daysCount)} روز (سقف ${toPersianDigits(maxPerDay ?? 4)} در روز)`
            : `${toPersianDigits(plan.assignments.length)} تسک به ${toShamsiShort(startDate)} (${startDate})`
          : undefined,
    });
  }

  const totalItems =
    previewCreateTasks.length +
    previewEditTasks.length +
    previewDeleteTasks.length +
    previewRescheduleOverdue.length +
    previewBulkReschedules.length +
    previewPlannerDays.length +
    (previewPlannerPreset ? 1 : 0) +
    previewFormatNotes.length +
    previewCreateNotes.length +
    previewManageHabits.length +
    previewManageSrs.length +
    previewManageCalls.length +
    (previewMotivation ? 1 : 0) +
    previewMemoryUpdates.length;

  if (totalItems === 0) {
    return {
      ok: false,
      error: "JSON پیدا شد اما هیچ تغییر قابل اعمالی در آن وجود نداشت.",
      warnings,
      preview: emptyPreview,
    };
  }

  const hasAnyV2Payload =
    rawObj.format === "focusflow_patch_v2" ||
    validCreateTasks.length > 0 ||
    validDeleteTasks.length > 0 ||
    Boolean(validPlannerPreset) ||
    validCreateNotes.length > 0 ||
    validManageHabits.length > 0 ||
    validManageSrs.length > 0 ||
    validManageCalls.length > 0 ||
    Boolean(validMotivation);

  return {
    ok: true,
    warnings,
    patch: {
      format: hasAnyV2Payload ? "focusflow_patch_v2" : "focusflow_patch_v1",
      summary: typeof rawObj.summary === "string" ? rawObj.summary.trim() : undefined,
      ...(validCreateTasks.length > 0 ? { create_tasks: validCreateTasks } : {}),
      edit_tasks: validEditTasks,
      ...(validDeleteTasks.length > 0 ? { delete_tasks: validDeleteTasks } : {}),
      reschedule_overdue: validRescheduleOverdue,
      bulk_reschedule_by_tags: validBulkReschedules,
      update_planner: validPlannerDays,
      ...(validPlannerPreset ? { update_planner_preset: validPlannerPreset } : {}),
      format_notes: validFormatNotes,
      ...(validCreateNotes.length > 0 ? { create_notes: validCreateNotes } : {}),
      ...(validManageHabits.length > 0 ? { manage_habits: validManageHabits } : {}),
      ...(validManageSrs.length > 0 ? { manage_srs: validManageSrs } : {}),
      ...(validManageCalls.length > 0 ? { manage_calls: validManageCalls } : {}),
      ...(validMotivation ? { update_motivation: validMotivation } : {}),
      memory_updates: validMemoryUpdates,
    },
    preview: {
      createTasks: previewCreateTasks,
      editTasks: previewEditTasks,
      deleteTasks: previewDeleteTasks,
      rescheduleOverdue: previewRescheduleOverdue,
      bulkReschedules: previewBulkReschedules,
      plannerDays: previewPlannerDays,
      plannerPreset: previewPlannerPreset,
      formatNotes: previewFormatNotes,
      createNotes: previewCreateNotes,
      manageHabits: previewManageHabits,
      manageSrs: previewManageSrs,
      manageCalls: previewManageCalls,
      updateMotivation: previewMotivation,
      memoryUpdates: previewMemoryUpdates,
    },
  };
}

export function parseExternalAiPatch(rawText: string): ParsedExternalPatchResult {
  const emptyPreview = createEmptyPatchPreview();

  if (!rawText || !rawText.trim()) {
    return {
      ok: false,
      error: "متن پچ خالی است. خروجی JSON دریافتی از AI Studio را اینجا پیست کنید.",
      warnings: [],
      preview: emptyPreview,
    };
  }

  const candidates = extractAllPatchJsonCandidates(rawText);
  if (candidates.length === 0) {
    return {
      ok: false,
      error: "هیچ بلوک JSON معتبری با ساختار پچ FocusFlow در متن پیدا نشد.",
      warnings: [],
      preview: emptyPreview,
    };
  }

  const mergedObj =
    candidates.length === 1 ? candidates[0] : mergeExternalAiPatches(candidates);
  return parseExternalAiPatchFromObject(mergedObj);
}

export async function applyExternalAiPatch(
  patch: ExternalAiPatchData,
  selection?: ExternalAiPatchSelection
): Promise<ApplyExternalAiPatchResult> {
  const applyCreateTasks = selection?.createTasks !== false;
  const applyEditTasks = selection?.editTasks !== false;
  const applyDeleteTasks = selection?.deleteTasks === true; // strict opt-in
  const applyRescheduleOverdue = selection?.rescheduleOverdue !== false;
  const applyBulkReschedule = selection?.bulkReschedule !== false;
  const applyPlanner = selection?.planner !== false;
  const applyPlannerPreset = selection?.plannerPreset !== false;
  const applyFormatNotes = selection?.formatNotes !== false;
  const applyCreateNotes = selection?.createNotes !== false;
  const applyManageHabits = selection?.manageHabits !== false;
  const allowHabitDeletes = selection?.allowHabitDeletes === true; // strict opt-in
  const applyManageSrs = selection?.manageSrs !== false;
  const allowSrsDeletes = selection?.allowSrsDeletes === true; // strict opt-in
  const applyManageCalls = selection?.manageCalls !== false;
  const allowCallDeletes = selection?.allowCallDeletes === true; // strict opt-in
  const applyUpdateMotivation = selection?.updateMotivation !== false;
  const allowMotivationMemoryDeletes = selection?.allowMotivationMemoryDeletes === true; // strict opt-in
  const applyMemory = selection?.memoryUpdates !== false;

  const warnings: string[] = [];
  let tasksCreated = 0;
  let tasksEdited = 0;
  let tasksDeleted = 0;
  let tasksRescheduled = 0;
  let plannerSlotsUpdated = 0;
  let plannerPresetUpdated = false;
  let notesFormatted = 0;
  let notesCreated = 0;
  let habitsChanged = 0;
  let srsChanged = 0;
  let callsChanged = 0;
  let motivationUpdated = false;
  let memoryChangesCount = 0;

  const todayGreg = getGregorianToday();
  const clientRefMap: Record<string, string> = { ...getPersistedPatchRefMap() };
  const newlyCreatedRefEntries: Record<string, string> = {};

  // 0. create_tasks
  if (applyCreateTasks && Array.isArray(patch.create_tasks) && patch.create_tasks.length > 0) {
    const allActivities = RecurringActivityStore.list();
    const activityById = new Map(allActivities.map((a) => [a.id, a]));
    const activityByLowerName = new Map(
      allActivities.map((a) => [a.name.trim().toLowerCase(), a])
    );

    for (const item of patch.create_tasks) {
      const title = typeof item.title === "string" ? item.title.trim() : "";
      if (!title) continue;

      let resolvedActivityId: string | null = null;
      if (item.activity_id && activityById.has(item.activity_id.trim())) {
        resolvedActivityId = item.activity_id.trim();
      } else if (item.activity_name && item.activity_name.trim()) {
        const matchedAct = activityByLowerName.get(item.activity_name.trim().toLowerCase());
        if (matchedAct) {
          resolvedActivityId = matchedAct.id;
        }
      }

      const priority: Task["priority"] =
        item.priority === "low" || item.priority === "medium" || item.priority === "high"
          ? item.priority
          : "medium";
      const scheduled_date = isValidIsoDate(item.scheduled_date)
        ? item.scheduled_date.trim()
        : undefined;
      const tags = cleanTagsList(item.tags);

      const created = TaskStore.create({
        title,
        priority,
        status: "todo",
        kanban_column: "todo",
        elapsed_seconds: 0,
        timer_started_at: null,
        timeline_slot: null,
        timeline_date: null,
        intervals: [],
        activity_id: resolvedActivityId,
        ...(scheduled_date ? { scheduled_date } : {}),
        ...(tags.length > 0 ? { tags } : {}),
        ...(typeof item.description === "string" ? { description: item.description } : {}),
      });
      tasksCreated += 1;

      if (typeof item.client_ref === "string" && item.client_ref.trim()) {
        const refKey = item.client_ref.trim();
        clientRefMap[refKey] = created.id;
        newlyCreatedRefEntries[refKey] = created.id;
      }
    }

    if (Object.keys(newlyCreatedRefEntries).length > 0) {
      savePersistedPatchRefEntries(newlyCreatedRefEntries);
    }
  }

  // 1. edit_tasks (with subtask timing preservation)
  if (applyEditTasks && Array.isArray(patch.edit_tasks)) {
    const now = Date.now();
    for (const item of patch.edit_tasks) {
      const existing = TaskStore.list().find((t) => t.id === item.taskId);
      if (!existing) {
        warnings.push(`تسک «${item.taskId}» هنگام اعمال یافت نشد.`);
        continue;
      }

      const taskPatch: Partial<Task> = {};
      if (typeof item.title === "string" && item.title.trim()) {
        taskPatch.title = item.title.trim();
      }
      if (item.priority === "low" || item.priority === "medium" || item.priority === "high") {
        taskPatch.priority = item.priority;
      }
      if (isValidIsoDate(item.scheduled_date)) {
        taskPatch.scheduled_date = item.scheduled_date.trim();
      }
      if (typeof item.description === "string") {
        const reconciled = reconcileEditedDescriptionSubtasks(existing, item.description, now);
        Object.assign(taskPatch, reconciled);
      }

      if (Object.keys(taskPatch).length > 0) {
        const updated = TaskStore.update(existing.id, taskPatch);
        if (updated) tasksEdited += 1;
      }
    }
  }

  // 1B. delete_tasks (strict opt-in)
  if (applyDeleteTasks && Array.isArray(patch.delete_tasks)) {
    const allowedIds = Array.isArray(selection?.selectedDeleteTaskIds)
      ? new Set(selection.selectedDeleteTaskIds)
      : null;

    for (const delItem of patch.delete_tasks) {
      if (!delItem?.taskId) continue;
      if (allowedIds !== null && !allowedIds.has(delItem.taskId)) continue;
      const existing = TaskStore.list().find((t) => t.id === delItem.taskId);
      if (!existing) {
        warnings.push(`تسک «${delItem.taskId}» برای حذف یافت نشد.`);
        continue;
      }
      TaskStore.delete(existing.id);
      tasksDeleted += 1;
    }
  }

  // 2. reschedule_overdue
  if (applyRescheduleOverdue && Array.isArray(patch.reschedule_overdue)) {
    for (const rule of patch.reschedule_overdue) {
      const plan = computeRescheduleOverduePlan({
        mode: rule.mode,
        startDate: rule.startDate,
        maxPerDay: rule.maxPerDay,
        taskIds: rule.taskIds,
      });
      for (const assign of plan.assignments) {
        if (assign.task.scheduled_date !== assign.newDate) {
          const updated = TaskStore.update(assign.task.id, { scheduled_date: assign.newDate });
          if (updated) tasksRescheduled += 1;
        }
      }
    }
  }

  // 3. bulk_reschedule_by_tags
  if (applyBulkReschedule && Array.isArray(patch.bulk_reschedule_by_tags)) {
    for (const rule of patch.bulk_reschedule_by_tags) {
      const normTags = new Set((rule.tags || []).map(normalizeTagToken).filter(Boolean));
      const idSet = new Set(rule.taskIds || []);
      if (normTags.size === 0 && idSet.size === 0) continue;

      const openMatching = TaskStore.list().filter((t) => {
        if (t.status === "done") return false;
        if (idSet.size > 0 && idSet.has(t.id)) return true;
        if (normTags.size > 0 && (t.tags || []).some((tg) => normTags.has(normalizeTagToken(tg)))) {
          return true;
        }
        return false;
      });

      for (const task of openMatching) {
        let nextDate: string | null = null;
        if (isValidIsoDate(rule.newScheduledDate)) {
          nextDate = rule.newScheduledDate.trim();
        } else if (typeof rule.shiftDays === "number" && Number.isFinite(rule.shiftDays)) {
          const base = isValidIsoDate(task.scheduled_date) ? task.scheduled_date : todayGreg;
          nextDate = addDays(base, Math.round(rule.shiftDays));
        }

        if (nextDate && nextDate !== task.scheduled_date) {
          const updated = TaskStore.update(task.id, { scheduled_date: nextDate });
          if (updated) tasksRescheduled += 1;
        }
      }
    }
  }

  // 3B. update_planner_preset (before update_planner so untouched future days refresh cleanly first)
  if (applyPlannerPreset && patch.update_planner_preset && Array.isArray(patch.update_planner_preset.slots) && patch.update_planner_preset.slots.length > 0) {
    const pData = patch.update_planner_preset;
    const mode = pData.mode || "update_active";
    const normalizedSlots: PlannerPreset["slots"] = pData.slots.map((s, idx) => ({
      time_slot: s.time_slot || "00:00 - 00:00",
      is_checked: false,
      plan_main: s.plan_main || "",
      plan_extra: s.plan_extra || "",
      plan_side: "",
      plan_rest: s.plan_rest || "",
      plan_music: "",
      actual_main: "",
      actual_extra: "",
      actual_side: "",
      actual_rest: "",
      actual_music: "",
      subject: s.subject || "",
      order: s.order !== undefined ? s.order : idx,
    }));

    const existingPresets = PlannerPresetStore.list();
    const activePresetId =
      typeof localStorage !== "undefined"
        ? localStorage.getItem("focusflow_active_preset_id") || "default"
        : "default";

    let targetId: string | null = null;
    if (mode === "create_and_activate") {
      const created = PlannerPresetStore.save(
        pData.name?.trim() || "الگوی پیشنهادی AI",
        normalizedSlots
      );
      targetId = created.id;
      if (pData.activate !== false) {
        PlannerPresetStore.setActivePreset(created.id);
      }
      plannerPresetUpdated = true;
    } else if (mode === "update_by_id") {
      if (pData.presetId && existingPresets.some((p) => p.id === pData.presetId)) {
        const updated = PlannerPresetStore.update(pData.presetId, {
          name: pData.name,
          slots: normalizedSlots,
        });
        if (updated) {
          targetId = updated.id;
          if (pData.activate === true) {
            PlannerPresetStore.setActivePreset(updated.id);
          }
          plannerPresetUpdated = true;
        }
      } else {
        warnings.push(`پریست پلنر «${pData.presetId || "نامشخص"}» برای ویرایش یافت نشد.`);
      }
    } else {
      // update_active
      if (activePresetId !== "default" && existingPresets.some((p) => p.id === activePresetId)) {
        const updated = PlannerPresetStore.update(activePresetId, {
          name: pData.name,
          slots: normalizedSlots,
        });
        if (updated) {
          targetId = updated.id;
          if (pData.activate !== false) {
            PlannerPresetStore.setActivePreset(updated.id);
          }
          plannerPresetUpdated = true;
        }
      } else {
        // Active preset was "default" -> create & activate a custom preset
        const created = PlannerPresetStore.save(
          pData.name?.trim() || "الگوی پیشنهادی AI",
          normalizedSlots
        );
        targetId = created.id;
        PlannerPresetStore.setActivePreset(created.id);
        plannerPresetUpdated = true;
      }
    }

    if (plannerPresetUpdated && targetId) {
      PlannerStore.refreshUntouchedFutureDays(todayGreg);
    }
  }

  // 4. update_planner (resolves @ref:<client_ref>, supports merge and replace_day)
  if (applyPlanner && Array.isArray(patch.update_planner)) {
    const resolvePlannerSlotTaskId = (
      rawTaskId: string | null | undefined,
      dateStr: string
    ): string | null | undefined => {
      let resolved: string | null | undefined = rawTaskId;
      if (typeof rawTaskId === "string" && rawTaskId.trim().startsWith("@ref:")) {
        const refKey = rawTaskId.trim().slice(5).trim();
        const mappedId = clientRefMap[refKey];
        if (mappedId) {
          resolved = mappedId;
        } else {
          warnings.push(
            `مرجع «@ref:${refKey}» در پلنر تاریخ ${toShamsiShort(dateStr)} یافت نشد و لینک تسک خالی گذاشته شد.`
          );
          resolved = null;
        }
      }
      return resolved;
    };

    for (const day of patch.update_planner) {
      if (!isValidIsoDate(day.date) || !Array.isArray(day.slots)) continue;
      const dateStr = day.date.trim();

      if (day.mode === "replace_day") {
        if (day.slots.length === 0) continue;
        const resolvedSlots = day.slots.map((slot, idx) => {
          const resolvedTaskId = resolvePlannerSlotTaskId(slot.task_id, dateStr);
          return {
            time_slot: slot.time_slot || "00:00 - 00:00",
            plan_main: slot.plan_main ?? "",
            plan_extra: slot.plan_extra ?? "",
            plan_rest: slot.plan_rest ?? "",
            subject: slot.subject ?? "",
            is_checked: typeof slot.is_checked === "boolean" ? slot.is_checked : false,
            actual_main: slot.actual_main !== undefined ? slot.actual_main : "",
            actual_extra: slot.actual_extra !== undefined ? slot.actual_extra : "",
            actual_rest: slot.actual_rest !== undefined ? slot.actual_rest : "",
            task_id: resolvedTaskId !== undefined ? resolvedTaskId : null,
            habit_id: slot.habit_id !== undefined ? slot.habit_id : null,
            order: idx,
          };
        });
        const replaced = PlannerStore.replaceDayEntries(dateStr, resolvedSlots);
        plannerSlotsUpdated += replaced.length;
        continue;
      }

      // Default mode: "merge"
      const existingDaySlots = PlannerStore.listByDate(dateStr);
      const existingDayIds = new Set(existingDaySlots.map((s) => s.id));

      if (Array.isArray(day.delete_entry_ids) && day.delete_entry_ids.length > 0) {
        for (const rawDelId of day.delete_entry_ids) {
          const delId = typeof rawDelId === "string" ? rawDelId.trim() : "";
          if (!delId) continue;
          if (!existingDayIds.has(delId)) {
            warnings.push(
              `شناسه «${delId}» برای حذف در پلنر تاریخ ${toShamsiShort(dateStr)} یافت نشد یا متعلق به این روز نبود.`
            );
            continue;
          }
          PlannerStore.delete(delId);
          existingDayIds.delete(delId);
          plannerSlotsUpdated += 1;
        }
      }

      for (const slot of day.slots) {
        const resolvedTaskId = resolvePlannerSlotTaskId(slot.task_id, dateStr);
        const entryId = slot.entryId?.trim();
        const existingEntry =
          entryId && existingDayIds.has(entryId) ? PlannerStore.get(entryId) : null;

        if (existingEntry) {
          const updatePayload: Partial<PlannerEntry> = {
            ...(slot.time_slot !== undefined ? { time_slot: slot.time_slot || existingEntry.time_slot } : {}),
            ...(slot.plan_main !== undefined ? { plan_main: slot.plan_main } : {}),
            ...(slot.plan_extra !== undefined ? { plan_extra: slot.plan_extra } : {}),
            ...(slot.plan_rest !== undefined ? { plan_rest: slot.plan_rest } : {}),
            ...(slot.subject !== undefined ? { subject: slot.subject } : {}),
            ...(resolvedTaskId !== undefined ? { task_id: resolvedTaskId } : {}),
            ...(slot.habit_id !== undefined ? { habit_id: slot.habit_id } : {}),
            ...(slot.actual_main !== undefined ? { actual_main: slot.actual_main } : {}),
            ...(slot.actual_extra !== undefined ? { actual_extra: slot.actual_extra } : {}),
            ...(slot.actual_rest !== undefined ? { actual_rest: slot.actual_rest } : {}),
            ...(typeof slot.is_checked === "boolean" ? { is_checked: slot.is_checked } : {}),
          };
          const updated = PlannerStore.update(existingEntry.id, updatePayload);
          if (updated) plannerSlotsUpdated += 1;
        } else {
          PlannerStore.create(dateStr, {
            time_slot: slot.time_slot || "00:00 - 00:00",
            plan_main: slot.plan_main || "",
            plan_extra: slot.plan_extra || "",
            plan_rest: slot.plan_rest || "",
            subject: slot.subject || "",
            ...(resolvedTaskId !== undefined ? { task_id: resolvedTaskId } : {}),
            ...(slot.habit_id !== undefined ? { habit_id: slot.habit_id } : {}),
            ...(slot.actual_main !== undefined ? { actual_main: slot.actual_main } : {}),
            ...(slot.actual_extra !== undefined ? { actual_extra: slot.actual_extra } : {}),
            ...(slot.actual_rest !== undefined ? { actual_rest: slot.actual_rest } : {}),
            ...(typeof slot.is_checked === "boolean" ? { is_checked: slot.is_checked } : {}),
          });
          plannerSlotsUpdated += 1;
        }
      }
    }
  }

  // 5. create_notes
  if (applyCreateNotes && Array.isArray(patch.create_notes) && patch.create_notes.length > 0) {
    const existingFolders = new Set(NoteFolderStore.list().map((f) => f.id));
    for (const noteItem of patch.create_notes) {
      const title = (noteItem.title || "").trim() || "یادداشت جدید";
      const content = typeof noteItem.content === "string" ? noteItem.content : "";
      if (!title && !content.trim()) continue;
      const validFolderId =
        typeof noteItem.folder_id === "string" && existingFolders.has(noteItem.folder_id)
          ? noteItem.folder_id
          : null;
      NoteStore.create({
        title,
        content,
        folder: validFolderId || "all",
        folder_id: validFolderId,
        tags: cleanTagsList(noteItem.tags),
        is_pinned: Boolean(noteItem.is_pinned),
      });
      notesCreated += 1;
    }
  }

  // 5B. format_notes (without calling NoteStore.saveSnapshot)
  if (applyFormatNotes && Array.isArray(patch.format_notes)) {
    for (const notePatch of patch.format_notes) {
      const existing = NoteStore.list().find((n) => n.id === notePatch.noteId);
      if (!existing) {
        warnings.push(`یادداشت «${notePatch.noteId}» هنگام اعمال یافت نشد.`);
        continue;
      }
      const updated = NoteStore.update(existing.id, {
        ...(typeof notePatch.newTitle === "string" && notePatch.newTitle.trim()
          ? { title: notePatch.newTitle.trim() }
          : {}),
        content: notePatch.newContent,
      });
      if (updated) notesFormatted += 1;
    }
  }

  // 6. manage_habits
  if (Array.isArray(patch.manage_habits) && patch.manage_habits.length > 0) {
    const validGroupIds = new Set(HabitGroupStore.list().map((g) => g.id));
    const allowedDeleteHabitIds = Array.isArray(selection?.selectedDeleteHabitIds)
      ? new Set(selection.selectedDeleteHabitIds)
      : null;

    for (const opItem of patch.manage_habits) {
      if (opItem.op === "delete") {
        if (!allowHabitDeletes || !opItem.habitId) continue;
        if (opItem.habitId === SYSTEM_HABIT_ID) {
          warnings.push("عادت سیستمی «ماندن در محیط درس» قابل حذف نیست.");
          continue;
        }
        if (allowedDeleteHabitIds !== null && !allowedDeleteHabitIds.has(opItem.habitId)) {
          continue;
        }
        const existing = HabitStore.list().find((h) => h.id === opItem.habitId);
        if (!existing) {
          warnings.push(`عادت «${opItem.habitId}» برای حذف یافت نشد.`);
          continue;
        }
        HabitStore.delete(existing.id);
        habitsChanged += 1;
        continue;
      }

      if (!applyManageHabits) continue;

      if (opItem.op === "add") {
        if (!opItem.name?.trim()) continue;
        const resolvedGroup =
          typeof opItem.group_id === "string" && validGroupIds.has(opItem.group_id)
            ? opItem.group_id
            : null;
        HabitStore.create({
          name: opItem.name.trim(),
          color: opItem.color || "#6366f1",
          completed_dates: [],
          group_id: resolvedGroup,
          ...(opItem.target_weekdays !== undefined
            ? { target_weekdays: normalizeHabitWeekdays(opItem.target_weekdays) }
            : {}),
          ...(opItem.allow_bonus_days !== undefined
            ? { allow_bonus_days: opItem.allow_bonus_days }
            : {}),
          reminder_time: opItem.reminder_time ?? null,
          reminder_enabled: Boolean(opItem.reminder_enabled && opItem.reminder_time),
        });
        habitsChanged += 1;
      } else if (opItem.op === "update" && opItem.habitId) {
        const existing = HabitStore.list().find((h) => h.id === opItem.habitId);
        if (!existing) {
          warnings.push(`عادت «${opItem.habitId}» برای ویرایش یافت نشد.`);
          continue;
        }
        const updateData: Record<string, any> = {};
        if (opItem.name?.trim() && existing.id !== SYSTEM_HABIT_ID) {
          updateData.name = opItem.name.trim();
        }
        if (opItem.color?.trim()) {
          updateData.color = opItem.color.trim();
        }
        if (opItem.group_id !== undefined) {
          updateData.group_id =
            opItem.group_id === null
              ? null
              : validGroupIds.has(opItem.group_id)
                ? opItem.group_id
                : existing.group_id ?? null;
        }
        if (opItem.target_weekdays !== undefined) {
          updateData.target_weekdays = normalizeHabitWeekdays(opItem.target_weekdays);
        }
        if (opItem.allow_bonus_days !== undefined) {
          updateData.allow_bonus_days = opItem.allow_bonus_days;
        }
        if (opItem.reminder_time !== undefined) {
          updateData.reminder_time = opItem.reminder_time;
        }
        if (opItem.reminder_enabled !== undefined) {
          updateData.reminder_enabled = opItem.reminder_enabled;
        }
        if (Object.keys(updateData).length > 0) {
          const updated = HabitStore.update(existing.id, updateData);
          if (updated) habitsChanged += 1;
        }
      }
    }
  }

  // 7. manage_srs
  if (Array.isArray(patch.manage_srs) && patch.manage_srs.length > 0) {
    const allowedDeleteTopicIds = Array.isArray(selection?.selectedDeleteTopicIds)
      ? new Set(selection.selectedDeleteTopicIds)
      : null;

    for (const srsItem of patch.manage_srs) {
      if (srsItem.op === "delete") {
        if (!allowSrsDeletes || !srsItem.topicId) continue;
        if (allowedDeleteTopicIds !== null && !allowedDeleteTopicIds.has(srsItem.topicId)) {
          continue;
        }
        const existing = TopicStore.list().find((t) => t.id === srsItem.topicId);
        if (!existing) {
          warnings.push(`موضوع SRS «${srsItem.topicId}» برای حذف یافت نشد.`);
          continue;
        }
        TopicStore.delete(existing.id);
        srsChanged += 1;
        continue;
      }

      if (!applyManageSrs) continue;

      if (srsItem.op === "add") {
        if (!srsItem.title?.trim()) continue;
        const nextDate = isValidIsoDate(srsItem.next_review_date)
          ? srsItem.next_review_date.trim()
          : addDays(todayGreg, 1);
        TopicStore.create({
          title: srsItem.title.trim(),
          ...(srsItem.description !== undefined ? { description: srsItem.description } : {}),
          last_reviewed_date: todayGreg,
          next_review_date: nextDate,
          current_interval: 1,
          review_count: 0,
          total_stages: 4,
        });
        srsChanged += 1;
      } else if ((srsItem.op === "update" || srsItem.op === "reschedule") && srsItem.topicId) {
        const existing = TopicStore.list().find((t) => t.id === srsItem.topicId);
        if (!existing) {
          warnings.push(`موضوع SRS «${srsItem.topicId}» یافت نشد.`);
          continue;
        }
        const topicPatch: Record<string, any> = {};
        if (srsItem.title?.trim()) topicPatch.title = srsItem.title.trim();
        if (srsItem.description !== undefined) topicPatch.description = srsItem.description;
        if (isValidIsoDate(srsItem.next_review_date)) {
          topicPatch.next_review_date = srsItem.next_review_date.trim();
        }
        if (srsItem.reset_stage) {
          topicPatch.review_count = 0;
          topicPatch.current_interval = 1;
          if (!topicPatch.next_review_date) {
            topicPatch.next_review_date = addDays(todayGreg, 1);
          }
        }
        if (Object.keys(topicPatch).length > 0) {
          const updated = TopicStore.update(existing.id, topicPatch);
          if (updated) srsChanged += 1;
        }
      }
    }
  }

  // 7B. manage_calls (preserving device-local audio refs on update)
  if (Array.isArray(patch.manage_calls) && patch.manage_calls.length > 0) {
    const allowedDeleteCallIds = Array.isArray(selection?.selectedDeleteCallIds)
      ? new Set(selection.selectedDeleteCallIds)
      : null;

    const resolveCallStepTaskId = (
      rawTaskId: string | null | undefined,
      label: string
    ): string | null | undefined => {
      if (rawTaskId === undefined) return undefined;
      if (rawTaskId === null) return null;
      const trimmed = rawTaskId.trim();
      if (trimmed.startsWith("@ref:")) {
        const refKey = trimmed.slice(5).trim();
        const mappedId = clientRefMap[refKey];
        if (mappedId) return mappedId;
        warnings.push(
          `مرجع «@ref:${refKey}» در تماس «${label}» پیدا نشد و لینک تسک خالی شد.`
        );
        return null;
      }
      return trimmed || null;
    };

    for (const callItem of patch.manage_calls) {
      if (callItem.op === "delete") {
        if (!allowCallDeletes || !callItem.callId) continue;
        if (allowedDeleteCallIds !== null && !allowedDeleteCallIds.has(callItem.callId)) {
          continue;
        }
        const existing = CallScenarioStore.get(callItem.callId);
        if (!existing) {
          warnings.push(`سناریوی تماس «${callItem.callId}» برای حذف یافت نشد.`);
          continue;
        }
        CallScenarioStore.delete(existing.id);
        callsChanged += 1;
        continue;
      }

      if (!applyManageCalls) continue;

      if (callItem.op === "add") {
        if (!callItem.title?.trim() || !Array.isArray(callItem.steps) || callItem.steps.length === 0) {
          continue;
        }
        const resolvedSteps: CallStep[] = callItem.steps.map((st, idx) => ({
          id:
            typeof st.id === "string" && st.id.trim()
              ? st.id.trim()
              : `step_${Date.now().toString(36)}_${idx}`,
          text: st.text,
          step_type: st.step_type,
          ...(st.duration_minutes !== undefined ? { duration_minutes: st.duration_minutes } : {}),
          ...(st.linked_habit_id !== undefined ? { linked_habit_id: st.linked_habit_id } : {}),
          ...(st.linked_task_id !== undefined
            ? { linked_task_id: resolveCallStepTaskId(st.linked_task_id, callItem.title || "جدید") ?? null }
            : {}),
          ...(st.auto_complete_linked !== undefined
            ? { auto_complete_linked: st.auto_complete_linked }
            : {}),
        }));
        CallScenarioStore.create({
          title: callItem.title.trim(),
          enabled: callItem.enabled !== false,
          trigger_mode: callItem.trigger_mode === "morning_on_open" ? "morning_on_open" : "scheduled",
          ...(callItem.time ? { time: callItem.time } : {}),
          schedule_type: callItem.schedule_type || "daily",
          ...(callItem.weekdays ? { weekdays: callItem.weekdays } : {}),
          ...(callItem.target_date ? { target_date: callItem.target_date } : {}),
          ...(callItem.linked_habit_id ? { linked_habit_id: callItem.linked_habit_id } : {}),
          allow_snooze: Boolean(callItem.allow_snooze ?? true),
          snooze_minutes: callItem.snooze_minutes ?? 10,
          ...(callItem.allowed_views ? { allowed_views: callItem.allowed_views } : {}),
          steps: resolvedSteps,
        });
        callsChanged += 1;
      } else if (callItem.op === "update" && callItem.callId) {
        const existing = CallScenarioStore.get(callItem.callId);
        if (!existing) {
          warnings.push(`سناریوی تماس «${callItem.callId}» برای ویرایش یافت نشد.`);
          continue;
        }
        const existingStepById = new Map(existing.steps.map((s) => [s.id, s]));
        const updateData: Partial<CallScenario> = {};
        if (callItem.title?.trim()) updateData.title = callItem.title.trim();
        if (callItem.enabled !== undefined) updateData.enabled = callItem.enabled;
        if (callItem.trigger_mode !== undefined) updateData.trigger_mode = callItem.trigger_mode;
        if (callItem.time !== undefined) updateData.time = callItem.time;
        if (callItem.schedule_type !== undefined) updateData.schedule_type = callItem.schedule_type;
        if (callItem.weekdays !== undefined) updateData.weekdays = callItem.weekdays;
        if (callItem.target_date !== undefined) updateData.target_date = callItem.target_date;
        if (callItem.linked_habit_id !== undefined) {
          updateData.linked_habit_id = callItem.linked_habit_id || undefined;
        }
        if (callItem.allow_snooze !== undefined) updateData.allow_snooze = callItem.allow_snooze;
        if (callItem.snooze_minutes !== undefined) updateData.snooze_minutes = callItem.snooze_minutes;
        if (callItem.allowed_views !== undefined) updateData.allowed_views = callItem.allowed_views;
        // Preserve existing ringtone_local_ref / ringtone_local_label implicitly (never overwritten by AI)
        if (Array.isArray(callItem.steps) && callItem.steps.length > 0) {
          updateData.steps = callItem.steps.map((st, idx) => {
            const matchedPrev = st.id ? existingStepById.get(st.id) : undefined;
            const resolvedTaskId = resolveCallStepTaskId(
              st.linked_task_id,
              callItem.title || existing.title
            );
            return {
              id: st.id?.trim() || `step_${Date.now().toString(36)}_${idx}`,
              text: st.text,
              step_type: st.step_type,
              ...(st.duration_minutes !== undefined
                ? { duration_minutes: st.duration_minutes }
                : {}),
              ...(st.linked_habit_id !== undefined
                ? { linked_habit_id: st.linked_habit_id }
                : {}),
              ...(resolvedTaskId !== undefined ? { linked_task_id: resolvedTaskId } : {}),
              ...(st.auto_complete_linked !== undefined
                ? { auto_complete_linked: st.auto_complete_linked }
                : {}),
              ...(matchedPrev?.local_audio_ref
                ? { local_audio_ref: matchedPrev.local_audio_ref }
                : {}),
              ...(matchedPrev?.local_audio_label
                ? { local_audio_label: matchedPrev.local_audio_label }
                : {}),
            };
          });
        }
        const updated = CallScenarioStore.update(existing.id, updateData);
        if (updated) callsChanged += 1;
      }
    }
  }

  // 8. update_motivation
  if (patch.update_motivation) {
    const mot = patch.update_motivation;
    if (applyUpdateMotivation) {
      if (isValidIsoDate(mot.konkur_date)) {
        MotivationStore.setKonkurDate(mot.konkur_date.trim());
        motivationUpdated = true;
      }
      if (isValidIsoDate(mot.final_exams_date)) {
        MotivationStore.setFinalExamsDate(mot.final_exams_date.trim());
        motivationUpdated = true;
      }
      if (Array.isArray(mot.add_memories)) {
        for (const mem of mot.add_memories) {
          if (mem?.title?.trim()) {
            MotivationStore.addMemory(mem.title.trim(), (mem.description || "").trim());
            motivationUpdated = true;
          }
        }
      }
    }

    if (
      allowMotivationMemoryDeletes &&
      Array.isArray(mot.delete_memory_ids) &&
      mot.delete_memory_ids.length > 0
    ) {
      const allowedMemIds = Array.isArray(selection?.selectedDeleteMemoryIds)
        ? new Set(selection.selectedDeleteMemoryIds)
        : null;
      const existingIds = new Set(MotivationStore.getMemories().map((m) => m.id));
      for (const id of mot.delete_memory_ids) {
        if (!id || !existingIds.has(id)) continue;
        if (allowedMemIds !== null && !allowedMemIds.has(id)) continue;
        MotivationStore.deleteMemory(id);
        motivationUpdated = true;
      }
    }
  }

  // 9. memory_updates
  if (applyMemory && Array.isArray(patch.memory_updates) && patch.memory_updates.length > 0) {
    const currentMemory = getCachedAiMemory();
    const { nextItems, changes } = applyMemoryUpdates(currentMemory, patch.memory_updates);
    if (changes.length > 0) {
      await saveAiMemory(nextItems);
      memoryChangesCount = changes.length;
    }
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("tasks-updated"));
    if (habitsChanged > 0) {
      window.dispatchEvent(new CustomEvent("focusflow-habits-updated"));
    }
    if (callsChanged > 0 || habitsChanged > 0) {
      window.dispatchEvent(new CustomEvent("focusflow-reminders-reschedule"));
    }
    if (motivationUpdated) {
      window.dispatchEvent(new CustomEvent("motivation-updated"));
    }
    window.dispatchEvent(
      new CustomEvent("focusflow-data-changed", { detail: { key: "external_ai_patch" } })
    );
  }

  return {
    tasksCreated,
    tasksEdited,
    tasksDeleted,
    tasksRescheduled,
    plannerSlotsUpdated,
    plannerPresetUpdated,
    notesFormatted,
    notesCreated,
    habitsChanged,
    srsChanged,
    callsChanged,
    motivationUpdated,
    memoryChangesCount,
    ...(Object.keys(newlyCreatedRefEntries).length > 0
      ? { createdTaskRefMap: newlyCreatedRefEntries }
      : {}),
    warnings,
  };
}
