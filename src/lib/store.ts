import { AudioStorageService } from "./audioStorage";
import { LAST_INTRO_TIME_KEY, parseIntroTimestamp, pickNewestIntroTimestamp } from "./introTiming";
import { TasksImportMode, filterTasksByTags, mergeImportedTasks } from "./taskExchange";
import {
  SubtaskTimingEntry,
  sanitizeImportedSubtaskTimings,
} from "./subtaskTiming";
import {
  PostponeState,
  isValidIsoDate,
  normalizePostponeState,
} from "./postpone";
import { addDays, getGregorianToday, getJalaliMonthKey } from "./shamsi";

export interface TaskInterval {
  id: string;
  started_at: number;
  ended_at: number;
  elapsed_seconds: number;
  status_at_end: "todo" | "done" | "in_progress";
}
export interface Task {
  id: string;
  title: string;
  description?: string;
  comment?: string;
  tags?: string[];
  scheduled_date?: string;
  status: "todo" | "in_progress" | "done";
  priority: "low" | "medium" | "high";
  kanban_column: "todo" | "in_progress" | "done";
  created_date: string;
  elapsed_seconds: number;
  timer_started_at?: number | null;
  timeline_slot?: string | null;
  timeline_date?: string | null;
  activity_id?: string | null;
  completed_at?: number | null;
  intervals?: TaskInterval[];
  reminder_time?: string | null;
  reminder_enabled?: boolean;
  active_subtask_key?: string | null;
  active_subtask_started_at?: number | null;
  last_subtask_checkpoint_seconds?: number;
  subtask_timings?: Record<string, SubtaskTimingEntry>;
  last_postponed_on?: string;
  updated_at?: number;
}
export interface RecurringActivity {
  id: string;
  name: string;
  color: string;
  created_date: string;
  tags?: string[];
  updated_at?: number;
}
export type WeekdayIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface HabitScheduleHistoryEntry {
  effective_from: string; // YYYY-MM-DD
  weekdays: WeekdayIndex[];
}

export interface HabitGroup {
  id: string;
  name: string;
  color: string;
  created_date: string;
  order?: number;
  updated_at?: number;
}
export interface HabitDateMtime {
  checked: boolean;
  updated_at: number;
}
export interface Habit {
  id: string;
  name: string;
  color: string;
  completed_dates: string[];
  created_date: string;
  streakCount?: number;
  lastCompletedDate?: string;
  is_pinned?: boolean;
  group_id?: string | null;
  order?: number;
  target_weekdays?: WeekdayIndex[];
  allow_bonus_days?: boolean;
  schedule_history?: HabitScheduleHistoryEntry[];
  reminder_time?: string | null;
  reminder_enabled?: boolean;
  reminder_days?: number[];
  reminder_sound?: string;
  reminder_vibration?: string;
  reminder_custom_sound?: string;
  date_mtimes?: Record<string, HabitDateMtime>;
  updated_at?: number;
}
export interface StudyTopic {
  id: string;
  title: string;
  description?: string;
  last_reviewed_date?: string;
  next_review_date?: string;
  current_interval: number;
  review_count: number;
  total_stages: number;
  created_date: string;
  updated_at?: number;
}
export interface QuizSubject {
  id: string;
  name: string;
  color: string;
  chapters: QuizChapter[];
  created_date: string;
  updated_at?: number;
}
export interface QuizChapter {
  id: string;
  name: string;
}
export interface QuizEntry {
  id: string;
  subject_id: string;
  chapter_id: string | null;
  count: number;
  date: string;
  note?: string;
  tags?: string[];
  created_date: string;
  updated_at?: number;
}
export interface TimelineActivityEntry {
  id: string;
  activity_id: string;
  date: string;
  from_time: string;
  to_time: string;
  note?: string;
  created_date: string;
  slot_ids: string[];
  duration_seconds?: number;
  tags?: string[];
  updated_at?: number;
}
export type NoteSortMode = "date_desc" | "date_asc" | "updated_desc" | "title_asc";
export type NoteType = "text" | "ledger" | "debt";

export interface NoteLedgerItem {
  id: string;
  description: string;
  amount: number;
  kind: "income" | "expense";
  settled: boolean;
  timestamp: string;
  entry_date?: string; // ISO Gregorian YYYY-MM-DD
  settled_at?: string;
}

export interface NoteVersion {
  id: string;
  title: string;
  content: string;
  saved_at: number;
  note_type?: NoteType;
  ledger_items?: NoteLedgerItem[];
}
export interface NoteFolder {
  id: string;
  name: string;
  parent_id?: string | null;
  color?: string;
  order?: number;
  is_pinned?: boolean;
  sort_mode?: NoteSortMode;
  created_at: number;
  updated_at: number;
}
export interface Note {
  id: string;
  title: string;
  content: string;
  tags?: string[];
  folder?: string; // e.g. "all", "work", "personal", "study"
  folder_id?: string | null;
  is_pinned?: boolean;
  is_bold?: boolean;
  note_type?: NoteType;
  ledger_items?: NoteLedgerItem[];
  created_date: string;
  updated_at: number;
  history?: NoteVersion[];
}

export interface CalendarEvent {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD (Gregorian canonical date)
  time?: string | null; // HH:mm optional
  reminder_enabled?: boolean;
  reminder_sound?: string;
  reminder_vibration?: string;
  color: string;
  note?: string;
  created_date: string;
  updated_at: number;
}

export interface PlannerEntry {
  id: string;
  date: string; // YYYY-MM-DD
  time_slot: string; // e.g. "07:30 - 09:00"
  is_checked: boolean;
  plan_main: string;
  plan_extra?: string;
  plan_side?: string;
  plan_rest: string;
  plan_music?: string;
  actual_main: string;
  actual_extra?: string;
  actual_side?: string;
  actual_rest: string;
  actual_music?: string;
  subject: string;
  created_date: string;
  order: number;
  task_id?: string | null;
  habit_id?: string | null;
  custom_threshold?: number | null;
  timer_started_at?: number | null;
  elapsed_seconds?: number;
  updated_at?: number;
}

export type CallTriggerMode = "morning_on_open" | "scheduled";
export type CallScheduleType = "daily" | "weekdays" | "specific_date" | "habit_sync";
export type CallStepType = "confirm" | "timer" | "guided_views";

export interface CallStep {
  id: string;
  text: string;
  step_type: CallStepType;
  duration_minutes?: number;
  linked_habit_id?: string | null;
  linked_task_id?: string | null;
  auto_complete_linked?: boolean;
  local_audio_ref?: string;
  local_audio_label?: string;
}

export interface CallScenario {
  id: string;
  title: string;
  enabled: boolean;
  trigger_mode: CallTriggerMode;
  time?: string; // "HH:mm"
  schedule_type: CallScheduleType;
  weekdays?: WeekdayIndex[];
  target_date?: string; // YYYY-MM-DD
  linked_habit_id?: string;
  allow_snooze: boolean;
  snooze_minutes: number;
  allowed_views?: string[];
  ringtone_local_ref?: string;
  ringtone_local_label?: string;
  steps: CallStep[];
  created_date?: string;
  updated_at: number;
}

function generateId(): string {
  return Math.random().toString(36).substr(2, 9) + Date.now().toString(36);
}
function getToday(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
function getStore<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}
export const MODULE_MTIMES_KEY = "focusflow_module_mtimes";
export const DELETED_ITEMS_KEY = "focusflow_deleted_items";
export const DELETED_ITEMS_CLEARED_AT_KEY = "focusflow_deleted_items_cleared_at";
export const FORCE_RESTORE_AT_KEY = "focusflow_force_restore_at";
export const TOMBSTONE_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;
export const TOMBSTONE_MAX_PER_KEY = 1000;

export interface DeletedItemRecord {
  id: string;
  deleted_at: number;
}

export type DeletedItemsMap = Record<string, DeletedItemRecord[]>;

export function getModuleMtimes(): Record<string, number> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(MODULE_MTIMES_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const num = Number(v);
      if (Number.isFinite(num) && num > 0) {
        result[k] = num;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function recordModuleModified(moduleKey: string, timestamp: number = Date.now()): void {
  if (typeof localStorage === "undefined" || !moduleKey || moduleKey === "database_import") return;
  try {
    const map = getModuleMtimes();
    map[moduleKey] = Math.max(Number(map[moduleKey]) || 0, timestamp);
    localStorage.setItem(MODULE_MTIMES_KEY, JSON.stringify(map));
  } catch {}
}

export function pruneDeletedItems(
  rawMap: unknown,
  now: number = Date.now(),
  minDeletedAtExclusive: number = 0
): DeletedItemsMap {
  if (!rawMap || typeof rawMap !== "object" || Array.isArray(rawMap)) return {};
  const result: DeletedItemsMap = {};
  for (const [key, list] of Object.entries(rawMap as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const byId = new Map<string, number>();
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === "string" ? rec.id.trim() : "";
      const deletedAt = Number(rec.deleted_at);
      if (!id || !Number.isFinite(deletedAt) || deletedAt <= 0) continue;
      if (minDeletedAtExclusive > 0 && deletedAt <= minDeletedAtExclusive) continue;
      if (now - deletedAt > TOMBSTONE_RETENTION_MS) continue;
      const prev = byId.get(id) || 0;
      if (deletedAt > prev) {
        byId.set(id, deletedAt);
      }
    }
    if (byId.size > 0) {
      result[key] = Array.from(byId.entries())
        .map(([id, deleted_at]) => ({ id, deleted_at }))
        .sort((a, b) => b.deleted_at - a.deleted_at)
        .slice(0, TOMBSTONE_MAX_PER_KEY);
    }
  }
  return result;
}

export function getDeletedItemsClearedAt(): number {
  if (typeof localStorage === "undefined") return 0;
  try {
    const raw = localStorage.getItem(DELETED_ITEMS_CLEARED_AT_KEY);
    const num = raw ? parseFloat(raw) : 0;
    return Number.isFinite(num) && num > 0 ? num : 0;
  } catch {
    return 0;
  }
}

export function getDeletedItems(): DeletedItemsMap {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(DELETED_ITEMS_KEY);
    return raw ? pruneDeletedItems(JSON.parse(raw), Date.now(), getDeletedItemsClearedAt()) : {};
  } catch {
    return {};
  }
}

export function getDeletedItemsStats(): { count: number; bytes: number } {
  const map = getDeletedItems();
  let count = 0;
  for (const list of Object.values(map)) {
    if (Array.isArray(list)) {
      count += list.length;
    }
  }
  if (count === 0) {
    return { count: 0, bytes: 0 };
  }
  const jsonStr = JSON.stringify(map);
  const bytes =
    typeof TextEncoder !== "undefined"
      ? new TextEncoder().encode(jsonStr).length
      : jsonStr.length;
  return { count, bytes };
}

export function clearDeletedItemsHistory(): number {
  const now = Date.now();
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(DELETED_ITEMS_CLEARED_AT_KEY, String(now));
    localStorage.removeItem(DELETED_ITEMS_KEY);
    markLocalModified();
  }
  return now;
}

export function recordDeletedItems(
  key: string,
  ids: string[],
  deletedAt?: number
): void {
  if (typeof localStorage === "undefined" || !key || ids.length === 0) return;
  try {
    const clearedAt = getDeletedItemsClearedAt();
    const effectiveDeletedAt =
      deletedAt !== undefined ? deletedAt : Math.max(Date.now(), clearedAt + 1);
    const map = getDeletedItems();
    const existing = Array.isArray(map[key]) ? map[key] : [];
    const additions = ids
      .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      .map((id) => ({ id, deleted_at: effectiveDeletedAt }));
    if (additions.length === 0) return;
    map[key] = [...additions, ...existing];
    const pruned = pruneDeletedItems(map, Math.max(Date.now(), effectiveDeletedAt), clearedAt);
    if (Object.keys(pruned).length > 0) {
      localStorage.setItem(DELETED_ITEMS_KEY, JSON.stringify(pruned));
    } else {
      localStorage.removeItem(DELETED_ITEMS_KEY);
    }
  } catch {}
}

export function recordDeletedItem(
  key: string,
  id: string,
  deletedAt?: number
): void {
  if (!id) return;
  recordDeletedItems(key, [id], deletedAt);
}

export function markLocalModified(moduleKey?: string): void {
  if (typeof localStorage === "undefined") return;
  const now = Date.now();
  localStorage.setItem("focusflow_local_mtime", now.toString());
  if (moduleKey) {
    recordModuleModified(moduleKey, now);
  }
}

export function getLocalModifiedTime(): number {
  if (typeof localStorage === "undefined") return 0;
  const val = localStorage.getItem("focusflow_local_mtime");
  return val ? parseFloat(val) : 0;
}

function setStore<T>(key: string, data: T[], silent: boolean = false): void {
  localStorage.setItem(key, JSON.stringify(data));
  if (!silent) {
    markLocalModified(key);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("focusflow-data-changed", { detail: { key } }));
    }
  }
}

const TASKS_KEY = "focusflow_tasks";
export const TaskStore = {
  list(): Task[] {
    return getStore<Task>(TASKS_KEY).map((task) => {
      const validStatus = (task.status === "in_progress" || task.status === "done" || task.status === "todo")
        ? task.status
        : (task.kanban_column === "in_progress" || task.kanban_column === "done" || task.kanban_column === "todo")
        ? task.kanban_column
        : "todo";
      return {
        ...task,
        status: validStatus,
        kanban_column: task.kanban_column || validStatus,
      };
    }).sort(
      (a, b) => new Date(b.created_date || 0).getTime() - new Date(a.created_date || 0).getTime()
    );
  },
  create(data: Omit<Task, "id" | "created_date">): Task {
    const descText = typeof data.description === "string" ? data.description : "";
    const commentText = typeof data.comment === "string" ? data.comment.trim() : "";
    const resolvedDescription =
      descText.trim() && commentText && descText.trim() !== commentText
        ? `${commentText}\n${descText}`
        : descText.trim()
          ? descText
          : commentText;
    const { comment: _legacyComment, ...restData } = data;
    const task: Task = {
      ...restData,
      description: resolvedDescription,
      id: generateId(),
      created_date: getToday(),
      updated_at: Date.now(),
    };
    const tasks = getStore<Task>(TASKS_KEY);
    tasks.unshift(task);
    setStore(TASKS_KEY, tasks);
    return task;
  },
  update(id: string, data: Partial<Task>): Task | null {
    const tasks = getStore<Task>(TASKS_KEY);
    const idx = tasks.findIndex((t) => t.id === id);
    if (idx === -1) return null;
    tasks[idx] = { ...tasks[idx], ...data, updated_at: Date.now() };
    setStore(TASKS_KEY, tasks);
    return tasks[idx];
  },
  delete(id: string): void {
    const tasks = getStore<Task>(TASKS_KEY).filter((t) => t.id !== id);
    recordDeletedItem(TASKS_KEY, id);
    setStore(TASKS_KEY, tasks);
  },
  replaceAll(nextTasks: Task[], silent: boolean = false): void {
    setStore(TASKS_KEY, nextTasks, silent);
  },
};

const RECURRING_KEY = "focusflow_recurring_activities";
export const RecurringActivityStore = {
  list(): RecurringActivity[] {
    return getStore<RecurringActivity>(RECURRING_KEY).sort(
      (a, b) => new Date(a.created_date).getTime() - new Date(b.created_date).getTime()
    );
  },
  create(data: Omit<RecurringActivity, "id" | "created_date">): RecurringActivity {
    const item: RecurringActivity = { ...data, id: generateId(), created_date: getToday(), updated_at: Date.now() };
    const list = getStore<RecurringActivity>(RECURRING_KEY);
    list.push(item);
    setStore(RECURRING_KEY, list);
    return item;
  },
  update(id: string, data: Partial<RecurringActivity>): RecurringActivity | null {
    const list = getStore<RecurringActivity>(RECURRING_KEY);
    const idx = list.findIndex((r) => r.id === id);
    if (idx === -1) return null;
    list[idx] = { ...list[idx], ...data, updated_at: Date.now() };
    setStore(RECURRING_KEY, list);
    return list[idx];
  },
  delete(id: string): void {
    const list = getStore<RecurringActivity>(RECURRING_KEY).filter((r) => r.id !== id);
    recordDeletedItem(RECURRING_KEY, id);
    setStore(RECURRING_KEY, list);
  },
  addTag(activityId: string, tag: string): RecurringActivity | null {
    const list = getStore<RecurringActivity>(RECURRING_KEY);
    const idx = list.findIndex((r) => r.id === activityId);
    if (idx === -1) return null;
    const existingTags = list[idx].tags ?? [];
    if (!existingTags.includes(tag)) {
      list[idx].tags = [...existingTags, tag];
      list[idx].updated_at = Date.now();
      setStore(RECURRING_KEY, list);
    }
    return list[idx];
  },
  removeTag(activityId: string, tag: string): RecurringActivity | null {
    const list = getStore<RecurringActivity>(RECURRING_KEY);
    const idx = list.findIndex((r) => r.id === activityId);
    if (idx === -1) return null;
    const existingTags = list[idx].tags ?? [];
    list[idx].tags = existingTags.filter((t) => t !== tag);
    list[idx].updated_at = Date.now();
    setStore(RECURRING_KEY, list);
    return list[idx];
  },
};

export const ALL_WEEKDAYS: WeekdayIndex[] = [0, 1, 2, 3, 4, 5, 6];

export const PERSIAN_WEEKDAY_ITEMS: ReadonlyArray<{
  index: WeekdayIndex;
  shortLabel: string;
  fullLabel: string;
}> = [
  { index: 6, shortLabel: "ش", fullLabel: "شنبه" },
  { index: 0, shortLabel: "ی", fullLabel: "یکشنبه" },
  { index: 1, shortLabel: "د", fullLabel: "دوشنبه" },
  { index: 2, shortLabel: "س", fullLabel: "سه‌شنبه" },
  { index: 3, shortLabel: "چ", fullLabel: "چهارشنبه" },
  { index: 4, shortLabel: "پ", fullLabel: "پنج‌شنبه" },
  { index: 5, shortLabel: "ج", fullLabel: "جمعه" },
];

export const PERSIAN_EVEN_WEEKDAYS: WeekdayIndex[] = [6, 1, 3]; // ش، د، چ
export const PERSIAN_ODD_WEEKDAYS: WeekdayIndex[] = [0, 2, 4];  // ی، س، پ

export function getUtcWeekdayFromIsoDate(dateStr: string): WeekdayIndex | null {
  const clean = String(dateStr || "").split("T")[0].trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (
    !Number.isInteger(y) ||
    !Number.isInteger(m) ||
    !Number.isInteger(d) ||
    m < 1 ||
    m > 12 ||
    d < 1 ||
    d > 31
  ) {
    return null;
  }
  const utcDate = new Date(Date.UTC(y, m - 1, d));
  if (
    utcDate.getUTCFullYear() !== y ||
    utcDate.getUTCMonth() !== m - 1 ||
    utcDate.getUTCDate() !== d
  ) {
    return null;
  }
  return utcDate.getUTCDay() as WeekdayIndex;
}

export function normalizeHabitWeekdays(weekdays?: ReadonlyArray<number> | null): WeekdayIndex[] {
  if (!Array.isArray(weekdays) || weekdays.length === 0) {
    return [...ALL_WEEKDAYS];
  }
  const set = new Set<WeekdayIndex>();
  for (const item of weekdays) {
    const num = Number(item);
    if (Number.isInteger(num) && num >= 0 && num <= 6) {
      set.add(num as WeekdayIndex);
    }
  }
  if (set.size === 0 || set.size === 7) {
    return [...ALL_WEEKDAYS];
  }
  return Array.from(set).sort((a, b) => a - b);
}

export function areHabitWeekdaysEqual(
  a?: ReadonlyArray<number> | null,
  b?: ReadonlyArray<number> | null
): boolean {
  const normA = normalizeHabitWeekdays(a);
  const normB = normalizeHabitWeekdays(b);
  if (normA.length !== normB.length) return false;
  for (let i = 0; i < normA.length; i++) {
    if (normA[i] !== normB[i]) return false;
  }
  return true;
}

export function sanitizeScheduleHistory(
  history?: ReadonlyArray<HabitScheduleHistoryEntry> | null
): HabitScheduleHistoryEntry[] {
  if (!Array.isArray(history) || history.length === 0) return [];
  const byDate = new Map<string, WeekdayIndex[]>();
  for (const entry of history) {
    if (!entry || typeof entry !== "object") continue;
    const eff = typeof entry.effective_from === "string" ? entry.effective_from.split("T")[0].trim() : "";
    if (!isValidIsoDate(eff)) continue;
    byDate.set(eff, normalizeHabitWeekdays(entry.weekdays));
  }
  return Array.from(byDate.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([effective_from, weekdays]) => ({ effective_from, weekdays }));
}

export function getHabitWeekdaysForDate(
  habit: Pick<Habit, "target_weekdays" | "schedule_history">,
  dateStr: string
): WeekdayIndex[] {
  const cleanDate = String(dateStr || "").split("T")[0].trim();
  const history = sanitizeScheduleHistory(habit?.schedule_history);
  if (history.length > 0 && isValidIsoDate(cleanDate)) {
    let matched: HabitScheduleHistoryEntry | null = null;
    for (const entry of history) {
      if (entry.effective_from <= cleanDate) {
        matched = entry;
      } else {
        break;
      }
    }
    if (matched) {
      return [...matched.weekdays];
    }
  }
  return normalizeHabitWeekdays(habit?.target_weekdays);
}

export function isHabitScheduledForDate(
  habit: Pick<Habit, "target_weekdays" | "schedule_history">,
  dateStr: string
): boolean {
  const weekday = getUtcWeekdayFromIsoDate(dateStr);
  if (weekday === null) return false;
  return getHabitWeekdaysForDate(habit, dateStr).includes(weekday);
}

export function isDailyHabitSchedule(weekdays?: ReadonlyArray<number> | null): boolean {
  return normalizeHabitWeekdays(weekdays).length === 7;
}

export function formatHabitWeekdaysPersian(
  weekdays?: ReadonlyArray<number> | null
): string {
  const norm = normalizeHabitWeekdays(weekdays);
  if (norm.length === 7) return "همه روزها";
  const set = new Set(norm);
  return PERSIAN_WEEKDAY_ITEMS.filter((d) => set.has(d.index))
    .map((d) => d.shortLabel)
    .join("، ");
}

export function buildUpdatedHabitSchedule(
  prevHabit: Pick<Habit, "target_weekdays" | "schedule_history">,
  newWeekdaysRaw: ReadonlyArray<number> | undefined | null,
  effectiveDateStr: string = getGregorianToday()
): {
  target_weekdays: WeekdayIndex[];
  schedule_history?: HabitScheduleHistoryEntry[];
} {
  const safeEffective = isValidIsoDate(effectiveDateStr)
    ? effectiveDateStr.split("T")[0].trim()
    : getGregorianToday();
  const prevWeekdays = normalizeHabitWeekdays(prevHabit?.target_weekdays);
  const nextWeekdays = normalizeHabitWeekdays(newWeekdaysRaw);
  const existingHistory = sanitizeScheduleHistory(prevHabit?.schedule_history);

  if (existingHistory.length === 0) {
    if (areHabitWeekdaysEqual(prevWeekdays, nextWeekdays)) {
      return { target_weekdays: nextWeekdays };
    }
    const map = new Map<string, WeekdayIndex[]>();
    map.set("1970-01-01", prevWeekdays);
    map.set(safeEffective, nextWeekdays);
    const sorted = Array.from(map.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([effective_from, weekdays]) => ({ effective_from, weekdays }));
    return {
      target_weekdays: nextWeekdays,
      schedule_history: sorted,
    };
  }

  const map = new Map<string, WeekdayIndex[]>();
  for (const entry of existingHistory) {
    map.set(entry.effective_from, entry.weekdays);
  }
  map.set(safeEffective, nextWeekdays);
  const sorted = Array.from(map.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([effective_from, weekdays]) => ({ effective_from, weekdays }));

  return {
    target_weekdays: nextWeekdays,
    schedule_history: sorted,
  };
}

export function computeHabitPeriodStats(
  habit: Pick<Habit, "completed_dates" | "target_weekdays" | "schedule_history">,
  dates: ReadonlyArray<string>
): {
  scheduledCount: number;
  doneScheduledCount: number;
  missedScheduledCount: number;
  restCount: number;
  bonusDoneCount: number;
  percentage: number;
} {
  const completedSet = new Set((habit.completed_dates || []).filter(isValidIsoDate));
  let scheduledCount = 0;
  let doneScheduledCount = 0;
  let missedScheduledCount = 0;
  let restCount = 0;
  let bonusDoneCount = 0;

  for (const dateStr of dates) {
    if (!isValidIsoDate(dateStr)) continue;
    const scheduled = isHabitScheduledForDate(habit, dateStr);
    const done = completedSet.has(dateStr);
    if (scheduled) {
      scheduledCount += 1;
      if (done) {
        doneScheduledCount += 1;
      } else {
        missedScheduledCount += 1;
      }
    } else {
      restCount += 1;
      if (done) {
        bonusDoneCount += 1;
      }
    }
  }

  const percentage =
    scheduledCount > 0 ? Math.round((doneScheduledCount / scheduledCount) * 100) : 0;

  return {
    scheduledCount,
    doneScheduledCount,
    missedScheduledCount,
    restCount,
    bonusDoneCount,
    percentage,
  };
}

export function calculateHabitStreak(
  completedDates: string[],
  habit?: Pick<Habit, "target_weekdays" | "schedule_history" | "allow_bonus_days">,
  referenceDate?: string
): { streakCount: number; lastCompletedDate: string } {
  const validDates = Array.isArray(completedDates)
    ? completedDates.map((d) => String(d || "").split("T")[0].trim()).filter(isValidIsoDate)
    : [];
  if (validDates.length === 0) {
    return { streakCount: 0, lastCompletedDate: "" };
  }

  const set = new Set(validDates);
  const today =
    referenceDate && isValidIsoDate(referenceDate)
      ? referenceDate.split("T")[0].trim()
      : getGregorianToday();

  const sortedUnique = Array.from(set).sort();
  const earliestCompleted = sortedUnique[0];
  const latestCompleted = sortedUnique[sortedUnique.length - 1];

  const scheduleSource: Pick<Habit, "target_weekdays" | "schedule_history"> = habit || {
    target_weekdays: ALL_WEEKDAYS,
  };

  let streak = 0;
  let cursor = today;
  const MAX_LOOKBACK_DAYS = 4000;

  for (let step = 0; step < MAX_LOOKBACK_DAYS; step++) {
    if (cursor < earliestCompleted) break;

    const scheduled = isHabitScheduledForDate(scheduleSource, cursor);
    if (scheduled) {
      if (set.has(cursor)) {
        streak += 1;
      } else if (cursor !== today) {
        break;
      }
    }
    // Unscheduled (rest) days never break the streak and never excuse missed scheduled days.

    cursor = addDays(cursor, -1);
  }

  let lastCompletedDate = "";
  if (set.has(today)) {
    lastCompletedDate = today;
  } else {
    const yesterday = addDays(today, -1);
    if (set.has(yesterday)) {
      lastCompletedDate = yesterday;
    } else {
      lastCompletedDate = latestCompleted;
    }
  }

  return { streakCount: streak, lastCompletedDate };
}

function applyHabitDateMtimes(
  prevHabit: Habit | undefined,
  nextHabit: Habit,
  now: number
): Habit {
  const prevSet = new Set(prevHabit?.completed_dates || []);
  const nextSet = new Set(nextHabit.completed_dates || []);
  const nextMtimes: Record<string, HabitDateMtime> = {
    ...(prevHabit?.date_mtimes || {}),
    ...(nextHabit.date_mtimes || {}),
  };

  let dateChanged = false;
  for (const d of nextSet) {
    if (!prevSet.has(d)) {
      nextMtimes[d] = { checked: true, updated_at: now };
      dateChanged = true;
    }
  }
  for (const d of prevSet) {
    if (!nextSet.has(d)) {
      nextMtimes[d] = { checked: false, updated_at: now };
      dateChanged = true;
    }
  }

  if (dateChanged || Object.keys(nextMtimes).length > 0) {
    return { ...nextHabit, date_mtimes: nextMtimes };
  }
  return nextHabit;
}

const HABITS_KEY = "focusflow_habits";
export const HabitStore = {
  list(): Habit[] {
    let list = getStore<Habit>(HABITS_KEY);
    const hasSystemHabit = list.some((h) => h.id === "system-habit-stay-in-study");
    if (!hasSystemHabit) {
      const systemHabit: Habit = {
        id: "system-habit-stay-in-study",
        name: "ماندن در محیط درس",
        color: "#6366f1",
        completed_dates: [],
        created_date: "2026-01-01",
        streakCount: 0,
        lastCompletedDate: "",
        is_pinned: true,
      };
      list.push(systemHabit);
      setStore(HABITS_KEY, list, true);
    }

    let changed = false;
    const updatedList = list.map((habit) => {
      let current = habit;
      if (current.id === "system-habit-stay-in-study" && (!current.is_pinned || current.name !== "ماندن در محیط درس")) {
        current = { ...current, is_pinned: true, name: "ماندن در محیط درس" };
        changed = true;
      }
      const { streakCount, lastCompletedDate } = calculateHabitStreak(
        current.completed_dates || [],
        current
      );
      if (current.streakCount !== streakCount || current.lastCompletedDate !== lastCompletedDate) {
        changed = true;
        return { ...current, streakCount, lastCompletedDate };
      }
      return current;
    });

    if (changed) {
      setStore(HABITS_KEY, updatedList, true);
    }

    return updatedList.sort((a, b) => {
      if (a.is_pinned && !b.is_pinned) return -1;
      if (!a.is_pinned && b.is_pinned) return 1;
      if (a.order !== undefined && b.order !== undefined) {
        return a.order - b.order;
      }
      if (a.order !== undefined) return -1;
      if (b.order !== undefined) return 1;
      return new Date(b.created_date).getTime() - new Date(a.created_date).getTime();
    });
  },
  saveAll(list: Habit[]): void {
    const now = Date.now();
    const prevMap = new Map<string, Habit>();
    for (const h of getStore<Habit>(HABITS_KEY)) {
      prevMap.set(h.id, h);
    }
    const nextList = list.map((habit) => {
      const prev = prevMap.get(habit.id);
      const withDates = applyHabitDateMtimes(prev, habit, now);
      if (!prev || JSON.stringify(prev) !== JSON.stringify(withDates)) {
        return { ...withDates, updated_at: now };
      }
      return withDates;
    });
    setStore(HABITS_KEY, nextList);
  },
  create(data: Omit<Habit, "id" | "created_date">): Habit {
    const now = Date.now();
    const initialDates = Array.isArray(data.completed_dates) ? data.completed_dates : [];
    const dateMtimes: Record<string, HabitDateMtime> = {};
    for (const d of initialDates) {
      dateMtimes[d] = { checked: true, updated_at: now };
    }
    const normalizedWeekdays =
      data.target_weekdays !== undefined
        ? normalizeHabitWeekdays(data.target_weekdays)
        : undefined;
    const sanitizedHistory =
      data.schedule_history !== undefined
        ? sanitizeScheduleHistory(data.schedule_history)
        : undefined;

    const baseHabit: Habit = {
      ...data,
      id: generateId(),
      created_date: getToday(),
      ...(normalizedWeekdays !== undefined ? { target_weekdays: normalizedWeekdays } : {}),
      ...(data.allow_bonus_days !== undefined ? { allow_bonus_days: Boolean(data.allow_bonus_days) } : {}),
      ...(sanitizedHistory && sanitizedHistory.length > 0 ? { schedule_history: sanitizedHistory } : {}),
      updated_at: now,
      ...(Object.keys(dateMtimes).length > 0 ? { date_mtimes: dateMtimes } : {}),
    };
    const { streakCount, lastCompletedDate } = calculateHabitStreak(initialDates, baseHabit);
    const habit: Habit = {
      ...baseHabit,
      streakCount,
      lastCompletedDate,
    };
    const habits = getStore<Habit>(HABITS_KEY);
    habits.unshift(habit);
    setStore(HABITS_KEY, habits);
    return habit;
  },
  update(
    id: string,
    data: Partial<Habit>,
    options?: { effectiveDate?: string }
  ): Habit | null {
    const habits = getStore<Habit>(HABITS_KEY);
    const idx = habits.findIndex((h) => h.id === id);
    if (idx === -1) return null;
    const prev = habits[idx];
    const now = Date.now();
    let merged: Habit = { ...prev, ...data, updated_at: now };
    if (data.reminder_custom_sound === undefined && "reminder_custom_sound" in data) {
      delete merged.reminder_custom_sound;
    }
    if (data.allow_bonus_days !== undefined) {
      merged.allow_bonus_days = Boolean(data.allow_bonus_days);
    }
    if (data.target_weekdays !== undefined && data.schedule_history === undefined) {
      const schedulePatch = buildUpdatedHabitSchedule(
        prev,
        data.target_weekdays,
        options?.effectiveDate || getToday()
      );
      merged.target_weekdays = schedulePatch.target_weekdays;
      if (schedulePatch.schedule_history && schedulePatch.schedule_history.length > 0) {
        merged.schedule_history = schedulePatch.schedule_history;
      }
    } else if (data.schedule_history !== undefined) {
      merged.schedule_history = sanitizeScheduleHistory(data.schedule_history);
    }
    if (data.completed_dates !== undefined) {
      merged = applyHabitDateMtimes(prev, merged, now);
    }
    const { streakCount, lastCompletedDate } = calculateHabitStreak(
      merged.completed_dates || [],
      merged
    );
    merged.streakCount = streakCount;
    merged.lastCompletedDate = lastCompletedDate;
    habits[idx] = merged;
    setStore(HABITS_KEY, habits);
    return habits[idx];
  },
  delete(id: string): void {
    if (id === "system-habit-stay-in-study") return;
    const habits = getStore<Habit>(HABITS_KEY).filter((h) => h.id !== id);
    recordDeletedItem(HABITS_KEY, id);
    setStore(HABITS_KEY, habits);
  },
};

const HABIT_GROUPS_KEY = "focusflow_habit_groups";
export const HabitGroupStore = {
  list(): HabitGroup[] {
    return getStore<HabitGroup>(HABIT_GROUPS_KEY).sort((a, b) => {
      if (a.order !== undefined && b.order !== undefined) {
        return a.order - b.order;
      }
      if (a.order !== undefined) return -1;
      if (b.order !== undefined) return 1;
      return new Date(a.created_date).getTime() - new Date(b.created_date).getTime();
    });
  },
  saveAll(list: HabitGroup[]): void {
    const now = Date.now();
    const prevMap = new Map<string, HabitGroup>();
    for (const g of getStore<HabitGroup>(HABIT_GROUPS_KEY)) {
      prevMap.set(g.id, g);
    }
    const nextList = list.map((g) => {
      const prev = prevMap.get(g.id);
      if (!prev || JSON.stringify(prev) !== JSON.stringify(g)) {
        return { ...g, updated_at: now };
      }
      return g;
    });
    setStore(HABIT_GROUPS_KEY, nextList);
  },
  create(data: Omit<HabitGroup, "id" | "created_date">): HabitGroup {
    const group: HabitGroup = {
      ...data,
      id: generateId(),
      created_date: getToday(),
      updated_at: Date.now(),
    };
    const groups = getStore<HabitGroup>(HABIT_GROUPS_KEY);
    groups.push(group);
    setStore(HABIT_GROUPS_KEY, groups);
    return group;
  },
  update(id: string, data: Partial<HabitGroup>): HabitGroup | null {
    const groups = getStore<HabitGroup>(HABIT_GROUPS_KEY);
    const idx = groups.findIndex((g) => g.id === id);
    if (idx === -1) return null;
    groups[idx] = { ...groups[idx], ...data, updated_at: Date.now() };
    setStore(HABIT_GROUPS_KEY, groups);
    return groups[idx];
  },
  delete(id: string): void {
    const now = Date.now();
    const groups = getStore<HabitGroup>(HABIT_GROUPS_KEY).filter((g) => g.id !== id);
    recordDeletedItem(HABIT_GROUPS_KEY, id, now);
    setStore(HABIT_GROUPS_KEY, groups);

    const habits = getStore<Habit>(HABITS_KEY);
    const updatedHabits = habits.map((h) => {
      if (h.group_id === id) {
        return { ...h, group_id: null, updated_at: now };
      }
      return h;
    });
    setStore(HABITS_KEY, updatedHabits);
  }
};

const TOPICS_KEY = "focusflow_topics";
export const TopicStore = {
  list(): StudyTopic[] {
    return getStore<StudyTopic>(TOPICS_KEY).sort((a, b) => {
      const ad = a.next_review_date || "9999-12-31";
      const bd = b.next_review_date || "9999-12-31";
      return ad.localeCompare(bd);
    });
  },
  create(data: Omit<StudyTopic, "id" | "created_date">): StudyTopic {
    const topic: StudyTopic = { ...data, id: generateId(), created_date: getToday(), updated_at: Date.now() };
    const topics = getStore<StudyTopic>(TOPICS_KEY);
    topics.push(topic);
    setStore(TOPICS_KEY, topics);
    return topic;
  },
  update(id: string, data: Partial<StudyTopic>): StudyTopic | null {
    const topics = getStore<StudyTopic>(TOPICS_KEY);
    const idx = topics.findIndex((t) => t.id === id);
    if (idx === -1) return null;
    topics[idx] = { ...topics[idx], ...data, updated_at: Date.now() };
    setStore(TOPICS_KEY, topics);
    return topics[idx];
  },
  delete(id: string): void {
    const topics = getStore<StudyTopic>(TOPICS_KEY).filter((t) => t.id !== id);
    recordDeletedItem(TOPICS_KEY, id);
    setStore(TOPICS_KEY, topics);
  },
};

export interface SrsReminderSettings {
  enabled: boolean;
  time: string; // HH:mm format
  sound: string; // sound preset id (e.g. study)
  vibration?: string; // vibration preset id (e.g. heartbeat)
}

const SRS_REMINDER_SETTINGS_KEY = "focusflow_srs_reminder_settings";

export const SrsReminderStore = {
  get(): SrsReminderSettings {
    try {
      const raw = localStorage.getItem(SRS_REMINDER_SETTINGS_KEY);
      if (raw) {
        return JSON.parse(raw);
      }
    } catch {}
    return {
      enabled: false,
      time: "20:00",
      sound: "study",
      vibration: "heartbeat"
    };
  },
  save(data: Partial<SrsReminderSettings>): SrsReminderSettings {
    const current = this.get();
    const updated: SrsReminderSettings = { ...current, ...data };
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(SRS_REMINDER_SETTINGS_KEY, JSON.stringify(updated));
      markLocalModified(SRS_REMINDER_SETTINGS_KEY);
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("focusflow-data-changed", { detail: { key: SRS_REMINDER_SETTINGS_KEY } }));
      window.dispatchEvent(new CustomEvent("focusflow-srs-reminder-changed", { detail: updated }));
    }
    return updated;
  }
};

const QUIZ_SUBJECTS_KEY = "focusflow_quiz_subjects";
export const QuizSubjectStore = {
  list(): QuizSubject[] {
    return getStore<QuizSubject>(QUIZ_SUBJECTS_KEY).sort(
      (a, b) => new Date(a.created_date).getTime() - new Date(b.created_date).getTime()
    );
  },
  create(data: Omit<QuizSubject, "id" | "created_date">): QuizSubject {
    const subject: QuizSubject = { ...data, id: generateId(), created_date: getToday(), updated_at: Date.now() };
    const subjects = getStore<QuizSubject>(QUIZ_SUBJECTS_KEY);
    subjects.push(subject);
    setStore(QUIZ_SUBJECTS_KEY, subjects);
    return subject;
  },
  update(id: string, data: Partial<QuizSubject>): QuizSubject | null {
    const subjects = getStore<QuizSubject>(QUIZ_SUBJECTS_KEY);
    const idx = subjects.findIndex((s) => s.id === id);
    if (idx === -1) return null;
    subjects[idx] = { ...subjects[idx], ...data, updated_at: Date.now() };
    setStore(QUIZ_SUBJECTS_KEY, subjects);
    return subjects[idx];
  },
  delete(id: string): void {
    const subjects = getStore<QuizSubject>(QUIZ_SUBJECTS_KEY).filter((s) => s.id !== id);
    recordDeletedItem(QUIZ_SUBJECTS_KEY, id);
    setStore(QUIZ_SUBJECTS_KEY, subjects);
  },
  addChapter(subjectId: string, chapterName: string): QuizSubject | null {
    const subjects = getStore<QuizSubject>(QUIZ_SUBJECTS_KEY);
    const idx = subjects.findIndex((s) => s.id === subjectId);
    if (idx === -1) return null;
    const chapter: QuizChapter = { id: generateId(), name: chapterName };
    subjects[idx].chapters.push(chapter);
    subjects[idx].updated_at = Date.now();
    setStore(QUIZ_SUBJECTS_KEY, subjects);
    return subjects[idx];
  },
  removeChapter(subjectId: string, chapterId: string): QuizSubject | null {
    const subjects = getStore<QuizSubject>(QUIZ_SUBJECTS_KEY);
    const idx = subjects.findIndex((s) => s.id === subjectId);
    if (idx === -1) return null;
    subjects[idx].chapters = subjects[idx].chapters.filter((c) => c.id !== chapterId);
    subjects[idx].updated_at = Date.now();
    setStore(QUIZ_SUBJECTS_KEY, subjects);
    return subjects[idx];
  },
};

const QUIZ_ENTRIES_KEY = "focusflow_quiz_entries";
export const QuizEntryStore = {
  list(): QuizEntry[] {
    return getStore<QuizEntry>(QUIZ_ENTRIES_KEY).sort((a, b) =>
      b.date.localeCompare(a.date)
    );
  },
  listByDate(date: string): QuizEntry[] {
    return getStore<QuizEntry>(QUIZ_ENTRIES_KEY)
      .filter((e) => e.date === date)
      .sort((a, b) => b.created_date.localeCompare(a.created_date));
  },
  listByRange(from: string, to: string): QuizEntry[] {
    return getStore<QuizEntry>(QUIZ_ENTRIES_KEY)
      .filter((e) => e.date >= from && e.date <= to)
      .sort((a, b) => a.date.localeCompare(b.date));
  },
  create(data: Omit<QuizEntry, "id" | "created_date">): QuizEntry {
    const entry: QuizEntry = { ...data, id: generateId(), created_date: getToday(), updated_at: Date.now() };
    const entries = getStore<QuizEntry>(QUIZ_ENTRIES_KEY);
    entries.push(entry);
    setStore(QUIZ_ENTRIES_KEY, entries);
    return entry;
  },
  update(id: string, data: Partial<QuizEntry>): QuizEntry | null {
    const entries = getStore<QuizEntry>(QUIZ_ENTRIES_KEY);
    const idx = entries.findIndex((e) => e.id === id);
    if (idx === -1) return null;
    entries[idx] = { ...entries[idx], ...data, updated_at: Date.now() };
    setStore(QUIZ_ENTRIES_KEY, entries);
    return entries[idx];
  },
  delete(id: string): void {
    const entries = getStore<QuizEntry>(QUIZ_ENTRIES_KEY).filter((e) => e.id !== id);
    recordDeletedItem(QUIZ_ENTRIES_KEY, id);
    setStore(QUIZ_ENTRIES_KEY, entries);
  },
};

const TIMELINE_ENTRIES_KEY = "focusflow_timeline_entries";
export const TimelineEntryStore = {
  list(): TimelineActivityEntry[] {
    return getStore<TimelineActivityEntry>(TIMELINE_ENTRIES_KEY);
  },
  listByDate(date: string): TimelineActivityEntry[] {
    return getStore<TimelineActivityEntry>(TIMELINE_ENTRIES_KEY).filter((e) => e.date === date);
  },
  listByRange(from: string, to: string): TimelineActivityEntry[] {
    return getStore<TimelineActivityEntry>(TIMELINE_ENTRIES_KEY).filter(
      (e) => e.date >= from && e.date <= to
    );
  },
  create(data: Omit<TimelineActivityEntry, "id" | "created_date">): TimelineActivityEntry {
    const entry: TimelineActivityEntry = { ...data, id: generateId(), created_date: getToday(), updated_at: Date.now() };
    const list = getStore<TimelineActivityEntry>(TIMELINE_ENTRIES_KEY);
    list.push(entry);
    setStore(TIMELINE_ENTRIES_KEY, list);
    return entry;
  },
  delete(id: string): void {
    const list = getStore<TimelineActivityEntry>(TIMELINE_ENTRIES_KEY).filter((e) => e.id !== id);
    recordDeletedItem(TIMELINE_ENTRIES_KEY, id);
    setStore(TIMELINE_ENTRIES_KEY, list);
  },
};

const NOTES_KEY = "focusflow_notes";
const MAX_NOTE_HISTORY = 15;
const NOTE_HISTORY_INTERVAL_MS = 45 * 1000;
const NOTE_HISTORY_CHAR_DELTA = 60;

function cloneLedgerItems(items?: ReadonlyArray<NoteLedgerItem>): NoteLedgerItem[] | undefined {
  if (!Array.isArray(items)) return undefined;
  return items.map((item) => ({ ...item }));
}

function areLedgerItemsEqual(
  a?: ReadonlyArray<NoteLedgerItem>,
  b?: ReadonlyArray<NoteLedgerItem>
): boolean {
  const listA = Array.isArray(a) ? a : [];
  const listB = Array.isArray(b) ? b : [];
  if (listA.length !== listB.length) return false;
  for (let i = 0; i < listA.length; i++) {
    const x = listA[i];
    const y = listB[i];
    if (
      x.id !== y.id ||
      x.description !== y.description ||
      x.amount !== y.amount ||
      x.kind !== y.kind ||
      x.settled !== y.settled ||
      x.timestamp !== y.timestamp ||
      (x.entry_date || "") !== (y.entry_date || "") ||
      (x.settled_at || "") !== (y.settled_at || "")
    ) {
      return false;
    }
  }
  return true;
}

function buildSnapshotVersion(
  id: string,
  title: string,
  content: string,
  savedAt: number,
  noteType?: NoteType,
  ledgerItems?: ReadonlyArray<NoteLedgerItem>
): NoteVersion {
  const version: NoteVersion = {
    id,
    title,
    content,
    saved_at: savedAt,
  };
  if (
    noteType === "ledger" ||
    noteType === "debt" ||
    (Array.isArray(ledgerItems) && ledgerItems.length > 0)
  ) {
    version.note_type = noteType || "text";
    version.ledger_items = cloneLedgerItems(ledgerItems) ?? [];
  }
  return version;
}

export const NoteStore = {
  list(): Note[] {
    return getStore<Note>(NOTES_KEY).sort((a, b) => {
      if (a.is_pinned && !b.is_pinned) return -1;
      if (!a.is_pinned && b.is_pinned) return 1;
      return b.updated_at - a.updated_at;
    });
  },
  create(data: Omit<Note, "id" | "created_date" | "updated_at">): Note {
    const note: Note = {
      ...data,
      id: generateId(),
      created_date: getToday(),
      updated_at: Date.now(),
      history: []
    };
    const list = getStore<Note>(NOTES_KEY);
    list.unshift(note);
    setStore(NOTES_KEY, list);
    return note;
  },
  update(id: string, data: Partial<Note>): Note | null {
    const list = getStore<Note>(NOTES_KEY);
    const idx = list.findIndex((n) => n.id === id);
    if (idx === -1) return null;
    const prev = list[idx];
    const now = Date.now();
    const { note_type: _lockedNoteType, ...safeData } = data;
    let nextHistory = Array.isArray(prev.history) ? [...prev.history] : [];

    if ("history" in safeData && Array.isArray(safeData.history)) {
      nextHistory = safeData.history.slice(0, MAX_NOTE_HISTORY);
    } else if (
      "title" in safeData ||
      "content" in safeData ||
      "ledger_items" in safeData
    ) {
      const nextTitle = safeData.title !== undefined ? safeData.title : prev.title;
      const nextContent = safeData.content !== undefined ? safeData.content : prev.content;
      const nextLedger =
        safeData.ledger_items !== undefined ? safeData.ledger_items : prev.ledger_items;

      const textChanged = nextTitle !== prev.title || nextContent !== prev.content;
      const ledgerChanged = !areLedgerItemsEqual(nextLedger, prev.ledger_items);
      const hasData = Boolean(
        prev.title.trim() ||
          prev.content.trim() ||
          (Array.isArray(prev.ledger_items) && prev.ledger_items.length > 0)
      );

      if ((textChanged || ledgerChanged) && hasData) {
        const latest = nextHistory[0];
        const differsFromLatest =
          !latest ||
          latest.title !== prev.title ||
          latest.content !== prev.content ||
          (latest.note_type ?? "text") !== (prev.note_type ?? "text") ||
          !areLedgerItemsEqual(latest.ledger_items, prev.ledger_items);
        const timeElapsed = !latest || now - latest.saved_at >= NOTE_HISTORY_INTERVAL_MS;
        const charDelta =
          !latest || Math.abs(prev.content.length - latest.content.length) >= NOTE_HISTORY_CHAR_DELTA;
        const ledgerDelta =
          !latest ||
          Math.abs((prev.ledger_items?.length || 0) - (latest.ledger_items?.length || 0)) >= 2;

        if (differsFromLatest && (timeElapsed || charDelta || ledgerDelta)) {
          nextHistory = [
            buildSnapshotVersion(
              generateId(),
              prev.title,
              prev.content,
              prev.updated_at || now,
              prev.note_type,
              prev.ledger_items
            ),
            ...nextHistory
          ].slice(0, MAX_NOTE_HISTORY);
        }
      }
    }

    list[idx] = {
      ...prev,
      ...safeData,
      ...(prev.note_type !== undefined ? { note_type: prev.note_type } : {}),
      history: nextHistory,
      updated_at: now,
    };
    setStore(NOTES_KEY, list);
    return list[idx];
  },
  saveSnapshot(
    id: string,
    titleOverride?: string,
    contentOverride?: string,
    _noteTypeOverride?: NoteType,
    ledgerItemsOverride?: ReadonlyArray<NoteLedgerItem>
  ): Note | null {
    const list = getStore<Note>(NOTES_KEY);
    const idx = list.findIndex((n) => n.id === id);
    if (idx === -1) return null;
    const prev = list[idx];
    const now = Date.now();
    const snapTitle = titleOverride !== undefined ? titleOverride : prev.title;
    const snapContent = contentOverride !== undefined ? contentOverride : prev.content;
    const lockedType = prev.note_type;
    const snapLedger =
      ledgerItemsOverride !== undefined ? cloneLedgerItems(ledgerItemsOverride) : cloneLedgerItems(prev.ledger_items);
    const prevHistory = Array.isArray(prev.history) ? [...prev.history] : [];
    const latest = prevHistory[0];

    if (
      latest &&
      latest.title === snapTitle &&
      latest.content === snapContent &&
      (latest.note_type ?? "text") === (lockedType ?? "text") &&
      areLedgerItemsEqual(latest.ledger_items, snapLedger)
    ) {
      return prev;
    }

    const nextHistory = [
      buildSnapshotVersion(generateId(), snapTitle, snapContent, now, lockedType, snapLedger),
      ...prevHistory
    ].slice(0, MAX_NOTE_HISTORY);

    list[idx] = {
      ...prev,
      title: snapTitle,
      content: snapContent,
      ...(lockedType !== undefined ? { note_type: lockedType } : {}),
      ...(snapLedger !== undefined ? { ledger_items: snapLedger } : {}),
      history: nextHistory,
      updated_at: now
    };
    setStore(NOTES_KEY, list);
    return list[idx];
  },
  restoreVersion(
    id: string,
    versionId: string,
    currentTitle?: string,
    currentContent?: string,
    _currentNoteType?: NoteType,
    currentLedgerItems?: ReadonlyArray<NoteLedgerItem>
  ): Note | null {
    const list = getStore<Note>(NOTES_KEY);
    const idx = list.findIndex((n) => n.id === id);
    if (idx === -1) return null;
    const prev = list[idx];
    const prevHistory = Array.isArray(prev.history) ? [...prev.history] : [];
    const target = prevHistory.find((v) => v.id === versionId);
    if (!target) return null;

    const now = Date.now();
    const activeTitle = currentTitle !== undefined ? currentTitle : prev.title;
    const activeContent = currentContent !== undefined ? currentContent : prev.content;
    const lockedType = prev.note_type;
    const activeLedger =
      currentLedgerItems !== undefined ? cloneLedgerItems(currentLedgerItems) : cloneLedgerItems(prev.ledger_items);
    const latest = prevHistory[0];

    const differsFromTarget =
      activeTitle !== target.title ||
      activeContent !== target.content ||
      !areLedgerItemsEqual(activeLedger, target.ledger_items);
    const differsFromLatest =
      !latest ||
      latest.title !== activeTitle ||
      latest.content !== activeContent ||
      (latest.note_type ?? "text") !== (lockedType ?? "text") ||
      !areLedgerItemsEqual(latest.ledger_items, activeLedger);

    let nextHistory = prevHistory;
    if (differsFromTarget && differsFromLatest) {
      nextHistory = [
        buildSnapshotVersion(generateId(), activeTitle, activeContent, now, lockedType, activeLedger),
        ...prevHistory
      ].slice(0, MAX_NOTE_HISTORY);
    }

    const restoredLedger =
      target.ledger_items !== undefined ? cloneLedgerItems(target.ledger_items) : prev.ledger_items;

    list[idx] = {
      ...prev,
      title: target.title,
      content: target.content,
      ...(lockedType !== undefined ? { note_type: lockedType } : {}),
      ...(restoredLedger !== undefined ? { ledger_items: restoredLedger } : {}),
      history: nextHistory,
      updated_at: now
    };
    setStore(NOTES_KEY, list);
    return list[idx];
  },
  delete(id: string): void {
    const list = getStore<Note>(NOTES_KEY).filter((n) => n.id !== id);
    recordDeletedItem(NOTES_KEY, id);
    setStore(NOTES_KEY, list);
  }
};

const NOTE_FOLDERS_KEY = "focusflow_note_folders";

function wouldFolderCreateCycle(
  folderId: string,
  targetParentId: string | null,
  folders: ReadonlyArray<Pick<NoteFolder, "id" | "parent_id">>
): boolean {
  if (!targetParentId) return false;
  if (targetParentId === folderId) return true;
  const folderMap = new Map(folders.map((f) => [f.id, f]));
  const visited = new Set<string>([folderId]);
  let cursor: string | null | undefined = targetParentId;
  while (cursor) {
    if (visited.has(cursor)) return true;
    visited.add(cursor);
    const parent = folderMap.get(cursor);
    cursor = parent?.parent_id ?? null;
  }
  return false;
}

export const NoteFolderStore = {
  list(): NoteFolder[] {
    return getStore<NoteFolder>(NOTE_FOLDERS_KEY).sort((a, b) => {
      if (a.order !== undefined && b.order !== undefined) {
        return a.order - b.order;
      }
      if (a.order !== undefined) return -1;
      if (b.order !== undefined) return 1;
      return (a.created_at || 0) - (b.created_at || 0);
    });
  },
  create(data: {
    name: string;
    parent_id?: string | null;
    color?: string;
    order?: number;
    is_pinned?: boolean;
    sort_mode?: NoteSortMode;
  }): NoteFolder {
    const now = Date.now();
    const list = getStore<NoteFolder>(NOTE_FOLDERS_KEY);
    const rawParentId = typeof data.parent_id === "string" ? data.parent_id.trim() : "";
    const resolvedParentId = rawParentId && list.some((f) => f.id === rawParentId) ? rawParentId : null;
    const folder: NoteFolder = {
      id: generateId(),
      name: data.name.trim() || "پوشه جدید",
      parent_id: resolvedParentId,
      ...(data.color ? { color: data.color } : {}),
      ...(data.order !== undefined ? { order: data.order } : {}),
      ...(data.is_pinned ? { is_pinned: true } : {}),
      ...(data.sort_mode ? { sort_mode: data.sort_mode } : {}),
      created_at: now,
      updated_at: now,
    };
    list.push(folder);
    setStore(NOTE_FOLDERS_KEY, list);
    return folder;
  },
  update(
    id: string,
    data: Partial<Pick<NoteFolder, "name" | "parent_id" | "color" | "order" | "is_pinned" | "sort_mode">>
  ): NoteFolder | null {
    const list = getStore<NoteFolder>(NOTE_FOLDERS_KEY);
    const idx = list.findIndex((f) => f.id === id);
    if (idx === -1) return null;
    const prev = list[idx];
    const nextName = data.name !== undefined ? data.name.trim() : prev.name;
    if (!nextName) return prev;

    let nextParentId = prev.parent_id ?? null;
    if (data.parent_id !== undefined) {
      const candidate = typeof data.parent_id === "string" ? data.parent_id.trim() : "";
      if (!candidate) {
        nextParentId = null;
      } else if (
        list.some((f) => f.id === candidate) &&
        !wouldFolderCreateCycle(id, candidate, list)
      ) {
        nextParentId = candidate;
      }
    }

    list[idx] = {
      ...prev,
      ...data,
      name: nextName,
      parent_id: nextParentId,
      updated_at: Date.now(),
    };
    setStore(NOTE_FOLDERS_KEY, list);
    return list[idx];
  },
  delete(id: string): void {
    const now = Date.now();
    const existing = getStore<NoteFolder>(NOTE_FOLDERS_KEY);
    const targetFolder = existing.find((f) => f.id === id);
    const remaining = existing.filter((f) => f.id !== id);
    const fallbackParentRaw =
      typeof targetFolder?.parent_id === "string" ? targetFolder.parent_id.trim() : "";
    const fallbackParentId =
      fallbackParentRaw && fallbackParentRaw !== id && remaining.some((f) => f.id === fallbackParentRaw)
        ? fallbackParentRaw
        : null;

    const reparented = remaining.map((f) => {
      if (f.parent_id === id) {
        return { ...f, parent_id: fallbackParentId, updated_at: now };
      }
      return f;
    });

    recordDeletedItem(NOTE_FOLDERS_KEY, id, now);
    setStore(NOTE_FOLDERS_KEY, reparented);

    const notes = getStore<Note>(NOTES_KEY);
    let notesChanged = false;
    const updatedNotes = notes.map((n) => {
      if (n.folder_id === id) {
        notesChanged = true;
        return { ...n, folder_id: null, updated_at: now };
      }
      return n;
    });
    if (notesChanged) {
      setStore(NOTES_KEY, updatedNotes);
    }
  },
};

const PLANNER_KEY = "focusflow_planner";
const DEFAULT_TIME_SLOTS = [
  "07:30 - 09:00",
  "09:00 - 10:30",
  "10:30 - 12:00",
  "12:00 - 13:30",
  "13:30 - 15:00",
  "15:00 - 16:30",
  "16:30 - 18:00",
  "18:00 - 19:30",
  "19:30 - 21:00",
  "21:00 - 22:30"
];

function arePlannerEntriesContentEqual(a: PlannerEntry, b: PlannerEntry): boolean {
  return (
    a.id === b.id &&
    (a.date || "") === (b.date || "") &&
    (a.time_slot || "") === (b.time_slot || "") &&
    Boolean(a.is_checked) === Boolean(b.is_checked) &&
    (a.plan_main || "") === (b.plan_main || "") &&
    (a.plan_extra || "") === (b.plan_extra || "") &&
    (a.plan_side || "") === (b.plan_side || "") &&
    (a.plan_rest || "") === (b.plan_rest || "") &&
    (a.plan_music || "") === (b.plan_music || "") &&
    (a.actual_main || "") === (b.actual_main || "") &&
    (a.actual_extra || "") === (b.actual_extra || "") &&
    (a.actual_side || "") === (b.actual_side || "") &&
    (a.actual_rest || "") === (b.actual_rest || "") &&
    (a.actual_music || "") === (b.actual_music || "") &&
    (a.subject || "") === (b.subject || "") &&
    (a.created_date || "") === (b.created_date || "") &&
    (Number(a.order) || 0) === (Number(b.order) || 0) &&
    (a.task_id ?? null) === (b.task_id ?? null) &&
    (a.habit_id ?? null) === (b.habit_id ?? null) &&
    (a.custom_threshold ?? null) === (b.custom_threshold ?? null) &&
    (a.timer_started_at ?? null) === (b.timer_started_at ?? null) &&
    (Number(a.elapsed_seconds) || 0) === (Number(b.elapsed_seconds) || 0)
  );
}

export const PlannerStore = {
  listByDate(date: string): PlannerEntry[] {
    let list = getStore<PlannerEntry>(PLANNER_KEY);
    let dayEntries = list.filter((e) => e.date === date);

    const buildTemplateSlots = () => {
      let slotsToUse = DEFAULT_TIME_SLOTS.map((slot, index) => ({
        time_slot: slot,
        is_checked: false,
        plan_main: "",
        plan_extra: "",
        plan_side: "",
        plan_rest: "",
        plan_music: "",
        actual_main: "",
        actual_extra: "",
        actual_side: "",
        actual_rest: "",
        actual_music: "",
        subject: "",
        order: index
      }));

      if (typeof localStorage !== "undefined") {
        const activePresetId = localStorage.getItem("focusflow_active_preset_id");
        if (activePresetId && activePresetId !== "default") {
          const presets = getStore<PlannerPreset>(PLANNER_PRESETS_KEY);
          const foundPreset = presets.find((p) => p.id === activePresetId);
          if (foundPreset && foundPreset.slots && foundPreset.slots.length > 0) {
            slotsToUse = foundPreset.slots.map((s, index) => ({
              time_slot: s.time_slot || "00:00 - 00:00",
              is_checked: false, // روز جدید همیشه غیرفعال و بدون تیک شروع می‌شود
              plan_main: s.plan_main || "",
              plan_extra: s.plan_extra || "",
              plan_side: s.plan_side || "",
              plan_rest: s.plan_rest || "",
              plan_music: s.plan_music || "",
              actual_main: "", // روز جدید زمان واقعی ندارد
              actual_extra: "",
              actual_side: "",
              actual_rest: "",
              actual_music: "",
              subject: s.subject || "",
              order: s.order !== undefined ? s.order : index
            }));
          }
        }
      }

      return slotsToUse;
    };

    // اگر روز انتخابی در آینده است و از قبل رکوردهایی دارد، بررسی می‌کنیم دست‌نخورده است یا خیر.
    // فقط در صورتی که الگوی فعال واقعاً تغییر کرده باشد بازتولید انجام می‌دهیم تا از ریلود و همگام‌سازی مکرر جلوگیری شود.
    const todayStr = getToday();
    if (date > todayStr && dayEntries.length > 0) {
      let hasCustomApplied = false;
      if (typeof localStorage !== "undefined") {
        hasCustomApplied = !!localStorage.getItem(`focusflow_custom_applied_${date}`);
      }

      if (!hasCustomApplied) {
        const isUntouched = dayEntries.every(e => {
          const isCheckedEmpty = !e.is_checked;
          const isActualEmpty = !(e.actual_main || "").trim() && 
                               !(e.actual_extra || "").trim() && 
                               !(e.actual_side || "").trim() && 
                               !(e.actual_rest || "").trim() && 
                               !(e.actual_music || "").trim();
          const isPlanEmpty = !(e.plan_main || "").trim() && 
                             !(e.plan_extra || "").trim() && 
                             !(e.plan_side || "").trim() && 
                             !(e.plan_rest || "").trim() && 
                             !(e.plan_music || "").trim() &&
                             !(e.subject || "").trim();
          const isTimerEmpty = !(e.elapsed_seconds && e.elapsed_seconds > 0) && !e.timer_started_at;
          const isLinkEmpty = !e.task_id && !e.habit_id && !e.custom_threshold;
          return isCheckedEmpty && isActualEmpty && isPlanEmpty && isTimerEmpty && isLinkEmpty;
        });

        if (isUntouched) {
          const expectedSlots = buildTemplateSlots();
          const sortedExisting = [...dayEntries].sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
          const alreadyMatchesTemplate =
            sortedExisting.length === expectedSlots.length &&
            sortedExisting.every((entry, idx) => {
              const slot = expectedSlots[idx];
              return (
                (entry.time_slot || "") === (slot.time_slot || "") &&
                (entry.plan_main || "") === (slot.plan_main || "") &&
                (entry.plan_extra || "") === (slot.plan_extra || "") &&
                (entry.plan_side || "") === (slot.plan_side || "") &&
                (entry.plan_rest || "") === (slot.plan_rest || "") &&
                (entry.plan_music || "") === (slot.plan_music || "") &&
                (entry.subject || "") === (slot.subject || "") &&
                (Number(entry.order) || 0) === (Number(slot.order) || 0)
              );
            });

          if (!alreadyMatchesTemplate) {
            list = list.filter((e) => e.date !== date);
            dayEntries = [];
          }
        }
      }
    }

    if (dayEntries.length === 0) {
      // مقداردهی اولیه روز با بازه‌های زمانی استاندارد یا قالب پیش‌فرض و شناسه پایدار
      const slotsToUse = buildTemplateSlots();
      const newEntries: PlannerEntry[] = slotsToUse.map((slot, index) => ({
        id: `tpl_${date}_${index}`,
        date,
        time_slot: slot.time_slot,
        is_checked: slot.is_checked,
        plan_main: slot.plan_main,
        plan_extra: slot.plan_extra,
        plan_side: slot.plan_side,
        plan_rest: slot.plan_rest,
        plan_music: slot.plan_music,
        actual_main: slot.actual_main,
        actual_extra: slot.actual_extra,
        actual_side: slot.actual_side,
        actual_rest: slot.actual_rest,
        actual_music: slot.actual_music,
        subject: slot.subject,
        created_date: date,
        order: slot.order
      }));
      list = [...list, ...newEntries];
      setStore(PLANNER_KEY, list, true);
      return newEntries;
    }
    return dayEntries.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
  },
  saveAll(list: PlannerEntry[]): void {
    const now = Date.now();
    const prevList = getStore<PlannerEntry>(PLANNER_KEY);
    const prevMap = new Map<string, PlannerEntry>();
    for (const item of prevList) {
      prevMap.set(item.id, item);
    }
    let anyChanged = prevList.length !== list.length;
    const nextList = list.map((entry, index) => {
      const prev = prevMap.get(entry.id);
      const prevAtIdx = prevList[index];
      if (!prevAtIdx || prevAtIdx.id !== entry.id) {
        anyChanged = true;
      }
      if (!prev || !arePlannerEntriesContentEqual(prev, entry)) {
        anyChanged = true;
        return { ...entry, updated_at: now };
      }
      return prev;
    });
    if (!anyChanged) {
      return;
    }
    setStore(PLANNER_KEY, nextList);
  },
  create(date: string, data: Partial<PlannerEntry>): PlannerEntry {
    const now = Date.now();
    const list = getStore<PlannerEntry>(PLANNER_KEY);
    const otherEntries = list.filter((e) => e.date !== date);
    const dayEntries = list
      .filter((e) => e.date === date)
      .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));

    const entry: PlannerEntry = {
      id: generateId(),
      date,
      time_slot: data.time_slot || "00:00 - 00:00",
      is_checked: !!data.is_checked,
      plan_main: data.plan_main || "",
      plan_extra: data.plan_extra || "",
      plan_side: data.plan_side || "",
      plan_rest: data.plan_rest || "",
      plan_music: data.plan_music || "",
      actual_main: data.actual_main || "",
      actual_extra: data.actual_extra || "",
      actual_side: data.actual_side || "",
      actual_rest: data.actual_rest || "",
      actual_music: data.actual_music || "",
      subject: data.subject || "",
      created_date: getToday(),
      order: dayEntries.length,
      ...(data.task_id !== undefined ? { task_id: data.task_id } : {}),
      ...(data.habit_id !== undefined ? { habit_id: data.habit_id } : {}),
      ...(data.custom_threshold !== undefined ? { custom_threshold: data.custom_threshold } : {}),
      ...(typeof data.elapsed_seconds === "number" ? { elapsed_seconds: data.elapsed_seconds } : {}),
      updated_at: now,
    };
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(`focusflow_custom_applied_${date}`, "custom");
    }
    dayEntries.push(entry);
    dayEntries.forEach((e, idx) => {
      if (e.order !== idx) {
        e.order = idx;
        e.updated_at = now;
      }
    });
    setStore(PLANNER_KEY, [...otherEntries, ...dayEntries]);
    return entry;
  },
  insertAt(date: string, index: number, data: Partial<PlannerEntry>, afterId?: string): PlannerEntry {
    const now = Date.now();
    const list = getStore<PlannerEntry>(PLANNER_KEY);
    const otherEntries = list.filter((e) => e.date !== date);
    const dayEntries = list
      .filter((e) => e.date === date)
      .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));

    // تعیین دقیق اندیس درج: بر اساس شناسه سطر انتخاب‌شده یا ایندکس
    let insertIndex = index;
    if (afterId) {
      const foundIdx = dayEntries.findIndex((e) => e.id === afterId);
      if (foundIdx !== -1) {
        insertIndex = foundIdx + 1;
      }
    }
    insertIndex = Math.max(0, Math.min(insertIndex, dayEntries.length));

    const entry: PlannerEntry = {
      id: generateId(),
      date,
      time_slot: data.time_slot || "00:00 - 00:00",
      is_checked: !!data.is_checked,
      plan_main: data.plan_main || "",
      plan_extra: data.plan_extra || "",
      plan_side: data.plan_side || "",
      plan_rest: data.plan_rest || "",
      plan_music: data.plan_music || "",
      actual_main: data.actual_main || "",
      actual_extra: data.actual_extra || "",
      actual_side: data.actual_side || "",
      actual_rest: data.actual_rest || "",
      actual_music: data.actual_music || "",
      subject: data.subject || "",
      created_date: getToday(),
      order: insertIndex,
      ...(data.task_id !== undefined ? { task_id: data.task_id } : {}),
      ...(data.habit_id !== undefined ? { habit_id: data.habit_id } : {}),
      ...(data.custom_threshold !== undefined ? { custom_threshold: data.custom_threshold } : {}),
      ...(typeof data.elapsed_seconds === "number" ? { elapsed_seconds: data.elapsed_seconds } : {}),
      updated_at: now,
    };

    dayEntries.splice(insertIndex, 0, entry);

    // بازتخصیص متوالی و قطعی فیلد order برای تمام سطرهای روز جاری از 0 تا N
    dayEntries.forEach((e, idx) => {
      if (e.order !== idx) {
        e.order = idx;
        e.updated_at = now;
      }
    });

    if (typeof localStorage !== "undefined") {
      localStorage.setItem(`focusflow_custom_applied_${date}`, "custom");
    }

    const updatedList = [...otherEntries, ...dayEntries];
    setStore(PLANNER_KEY, updatedList);
    return entry;
  },
  get(id: string): PlannerEntry | null {
    const list = getStore<PlannerEntry>(PLANNER_KEY);
    return list.find((e) => e.id === id) || null;
  },
  reorder(date: string, sourceIndex: number, targetIndex: number): void {
    const now = Date.now();
    const list = getStore<PlannerEntry>(PLANNER_KEY);
    const dayEntries = list.filter((e) => e.date === date).sort((a, b) => a.order - b.order);
    
    if (sourceIndex < 0 || sourceIndex >= dayEntries.length || targetIndex < 0 || targetIndex >= dayEntries.length) {
      return;
    }
    
    // جابجایی عنصر در آرایه
    const [moved] = dayEntries.splice(sourceIndex, 1);
    dayEntries.splice(targetIndex, 0, moved);
    
    // تخصیص مجدد ترتیب از ۰ تا طول آرایه جهت تمیزی و پایداری
    dayEntries.forEach((entry, idx) => {
      if (entry.order !== idx || entry.id === moved.id) {
        entry.order = idx;
        entry.updated_at = now;
      }
    });
    
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(`focusflow_custom_applied_${date}`, "custom");
    }
    // ادغام مجدد با لیست اصلی
    const remainingList = list.filter((e) => e.date !== date);
    const newList = [...remainingList, ...dayEntries];
    setStore(PLANNER_KEY, newList);
  },
  update(id: string, data: Partial<PlannerEntry>): PlannerEntry | null {
    const list = getStore<PlannerEntry>(PLANNER_KEY);
    const idx = list.findIndex((e) => e.id === id);
    if (idx === -1) return null;
    const prev = list[idx];
    const candidate: PlannerEntry = { ...prev, ...data };
    if (arePlannerEntriesContentEqual(prev, candidate)) {
      return prev;
    }
    list[idx] = { ...candidate, updated_at: Date.now() };
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(`focusflow_custom_applied_${list[idx].date}`, "custom");
    }
    setStore(PLANNER_KEY, list);
    return list[idx];
  },
  batchUpdate(updates: Array<{ id: string; data: Partial<PlannerEntry> }>): boolean {
    if (updates.length === 0) return false;
    const list = getStore<PlannerEntry>(PLANNER_KEY);
    const indexById = new Map<string, number>();
    list.forEach((item, idx) => indexById.set(item.id, idx));

    const now = Date.now();
    let changed = false;
    const touchedDates = new Set<string>();

    for (const { id, data } of updates) {
      const idx = indexById.get(id);
      if (idx === undefined) continue;
      const prev = list[idx];
      const candidate: PlannerEntry = { ...prev, ...data };
      if (arePlannerEntriesContentEqual(prev, candidate)) continue;
      list[idx] = { ...candidate, updated_at: now };
      touchedDates.add(prev.date);
      changed = true;
    }

    if (!changed) return false;
    if (typeof localStorage !== "undefined") {
      touchedDates.forEach((d) => {
        localStorage.setItem(`focusflow_custom_applied_${d}`, "custom");
      });
    }
    setStore(PLANNER_KEY, list);
    return true;
  },
  delete(id: string): void {
    const now = Date.now();
    const list = getStore<PlannerEntry>(PLANNER_KEY);
    const target = list.find((e) => e.id === id);
    if (!target) return;
    recordDeletedItem(PLANNER_KEY, id, now);
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(`focusflow_custom_applied_${target.date}`, "custom");
    }
    const otherEntries = list.filter((e) => e.date !== target.date);
    const dayEntries = list
      .filter((e) => e.date === target.date && e.id !== id)
      .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
    dayEntries.forEach((entry, idx) => {
      if (entry.order !== idx) {
        entry.order = idx;
        entry.updated_at = now;
      }
    });
    setStore(PLANNER_KEY, [...otherEntries, ...dayEntries]);
  },
  replaceDayEntries(date: string, slots: any[]): PlannerEntry[] {
    const now = Date.now();
    const list = getStore<PlannerEntry>(PLANNER_KEY);
    const removedIds = list.filter((e) => e.date === date).map((e) => e.id);
    if (removedIds.length > 0) {
      recordDeletedItems(PLANNER_KEY, removedIds, now);
    }
    const filteredList = list.filter((e) => e.date !== date);
    
    const newEntries: PlannerEntry[] = slots.map((slot, index) => ({
      id: generateId() + "_" + index + "_" + Date.now().toString(36),
      date,
      time_slot: slot.time_slot || "00:00 - 00:00",
      is_checked: !!slot.is_checked,
      plan_main: slot.plan_main || "",
      plan_extra: slot.plan_extra || "",
      plan_side: slot.plan_side || "",
      plan_rest: slot.plan_rest || "",
      plan_music: slot.plan_music || "",
      actual_main: slot.actual_main || "",
      actual_extra: slot.actual_extra || "",
      actual_side: slot.actual_side || "",
      actual_rest: slot.actual_rest || "",
      actual_music: slot.actual_music || "",
      subject: slot.subject || "",
      created_date: getToday(),
      order: slot.order !== undefined ? slot.order : index,
      task_id: slot.task_id ?? null,
      habit_id: slot.habit_id ?? null,
      custom_threshold: slot.custom_threshold ?? null,
      elapsed_seconds: typeof slot.elapsed_seconds === "number" ? slot.elapsed_seconds : 0,
      updated_at: now,
    }));
    
    const updatedList = [...filteredList, ...newEntries];
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(`focusflow_custom_applied_${date}`, "custom");
    }
    setStore(PLANNER_KEY, updatedList);
    return newEntries;
  },
  clearUntouchedFutureDays(todayDate: string): void {
    let list = getStore<PlannerEntry>(PLANNER_KEY);
    
    // پیدا کردن تمام تاریخ‌های منحصربه‌فرد که بعد از امروز هستند
    const futureDates = Array.from(new Set(
      list.filter(e => e.date > todayDate).map(e => e.date)
    ));
    
    // برای هر تاریخ آینده، بررسی می‌کنیم که آیا دست‌نخورده (فاقد عملکرد واقعی) است یا خیر
    const datesToRemove = futureDates.filter(date => {
      // اگر روی این روز در آینده، الگوی اختصاصی به طور دستی اعمال شده باشد، نباید آن را حذف کنیم تا باقی بماند
      if (typeof localStorage !== "undefined") {
        if (localStorage.getItem(`focusflow_custom_applied_${date}`)) {
          return false;
        }
      }

      const dayEntries = list.filter(e => e.date === date);
      // اگر کلاً سطری نداشت، نیازی به حذف نیست
      if (dayEntries.length === 0) return false;
      
      // بررسی می‌کنیم که آیا تمام سطرها فاقد تیک و فاقد زمان واقعی و فاقد تایمر هستند (یعنی دست‌نخورده از نظر اجرا)
      return dayEntries.every(e => {
        const isCheckedEmpty = !e.is_checked;
        const isActualEmpty = !(e.actual_main || "").trim() && 
                             !(e.actual_extra || "").trim() && 
                             !(e.actual_side || "").trim() && 
                             !(e.actual_rest || "").trim() && 
                             !(e.actual_music || "").trim();
        const isTimerEmpty = !(e.elapsed_seconds && e.elapsed_seconds > 0) && !e.timer_started_at;
        
        return isCheckedEmpty && isActualEmpty && isTimerEmpty;
      });
    });
    
    if (datesToRemove.length > 0) {
      const updatedList = list.filter(e => !datesToRemove.includes(e.date));
      setStore(PLANNER_KEY, updatedList, true);
    }
  },
  refreshUntouchedFutureDays(fromDate: string): void {
    const list = getStore<PlannerEntry>(PLANNER_KEY);
    const futureDates = Array.from(
      new Set(list.filter((e) => e.date > fromDate).map((e) => e.date))
    );

    const datesToRemove = futureDates.filter((date) => {
      if (typeof localStorage !== "undefined") {
        if (localStorage.getItem(`focusflow_custom_applied_${date}`)) {
          return false;
        }
      }

      const dayEntries = list.filter((e) => e.date === date);
      if (dayEntries.length === 0) return false;

      return dayEntries.every((e) => {
        const isTemplateId = typeof e.id === "string" && e.id.startsWith("tpl_");
        const isCheckedEmpty = !e.is_checked;
        const isActualEmpty =
          !(e.actual_main || "").trim() &&
          !(e.actual_extra || "").trim() &&
          !(e.actual_side || "").trim() &&
          !(e.actual_rest || "").trim() &&
          !(e.actual_music || "").trim();
        const isTimerEmpty =
          !(e.elapsed_seconds && e.elapsed_seconds > 0) && !e.timer_started_at;
        const isLinkEmpty = !e.task_id && !e.habit_id && !e.custom_threshold;
        return (
          isTemplateId &&
          isCheckedEmpty &&
          isActualEmpty &&
          isTimerEmpty &&
          isLinkEmpty
        );
      });
    });

    if (datesToRemove.length > 0) {
      const updatedList = list.filter((e) => !datesToRemove.includes(e.date));
      setStore(PLANNER_KEY, updatedList, true);
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("focusflow-data-changed", { detail: { key: PLANNER_KEY } })
        );
      }
    }
  },
  getGlobalThreshold(): number {
    if (typeof window === "undefined" || !window.localStorage) return 80;
    const val = localStorage.getItem("focusflow_planner_threshold");
    if (!val) return 80;
    const num = parseInt(val, 10);
    return isNaN(num) ? 80 : Math.max(10, Math.min(100, num));
  },
  setGlobalThreshold(val: number): void {
    const safeVal = Math.max(10, Math.min(100, val));
    if (typeof localStorage !== "undefined") {
      localStorage.setItem("focusflow_planner_threshold", safeVal.toString());
      markLocalModified("focusflow_planner_threshold");
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("focusflow-threshold-changed", { detail: safeVal }));
      window.dispatchEvent(new CustomEvent("focusflow-data-changed", { detail: { key: "focusflow_planner_threshold" } }));
    }
  },
  syncTaskAndHabit(entry: PlannerEntry, isCompleted: boolean, date: string): void {
    // هماهنگ‌سازی ردیاب عادت (وضعیت تسک فقط توسط کاربر در مدیریت تسک تغییر می‌کند)
    if (entry.habit_id) {
      const habits = HabitStore.list();
      const habit = habits.find((h) => h.id === entry.habit_id);
      if (habit) {
        const completed = new Set(habit.completed_dates || []);
        if (isCompleted) {
          completed.add(date);
        } else {
          completed.delete(date);
        }
        HabitStore.update(habit.id, {
          completed_dates: Array.from(completed)
        });
      }
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("focusflow-data-changed"));
      window.dispatchEvent(new CustomEvent("focusflow-habits-updated"));
    }
  }
};

export interface PlannerPreset {
  id: string;
  name: string;
  updated_at?: number;
  slots: {
    time_slot: string;
    is_checked: boolean;
    plan_main: string;
    plan_extra?: string;
    plan_side?: string;
    plan_rest: string;
    plan_music?: string;
    actual_main: string;
    actual_extra?: string;
    actual_side?: string;
    actual_rest: string;
    actual_music?: string;
    subject: string;
    order: number;
  }[];
}

const PLANNER_PRESETS_KEY = "focusflow_planner_presets";

export const PlannerPresetStore = {
  list(): PlannerPreset[] {
    return getStore<PlannerPreset>(PLANNER_PRESETS_KEY);
  },
  save(name: string, slots: PlannerPreset["slots"]): PlannerPreset {
    const list = getStore<PlannerPreset>(PLANNER_PRESETS_KEY);
    const preset: PlannerPreset = {
      id: generateId(),
      name,
      updated_at: Date.now(),
      slots: slots.map(s => ({
        time_slot: s.time_slot,
        is_checked: s.is_checked,
        plan_main: s.plan_main,
        plan_extra: s.plan_extra || "",
        plan_side: s.plan_side,
        plan_rest: s.plan_rest,
        plan_music: s.plan_music || "",
        actual_main: s.actual_main,
        actual_extra: s.actual_extra || "",
        actual_side: s.actual_side,
        actual_rest: s.actual_rest,
        actual_music: s.actual_music || "",
        subject: s.subject,
        order: s.order
      }))
    };
    list.push(preset);
    setStore(PLANNER_PRESETS_KEY, list);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("focusflow-planner-presets-changed"));
    }
    return preset;
  },
  update(
    id: string,
    data: Partial<Pick<PlannerPreset, "name" | "slots">>
  ): PlannerPreset | null {
    const list = getStore<PlannerPreset>(PLANNER_PRESETS_KEY);
    const idx = list.findIndex((p) => p.id === id);
    if (idx === -1) return null;

    const prev = list[idx];
    const nextName =
      typeof data.name === "string" && data.name.trim() ? data.name.trim() : prev.name;
    const nextSlots: PlannerPreset["slots"] = Array.isArray(data.slots)
      ? data.slots.map((s, sIdx) => ({
          time_slot: s.time_slot || "00:00 - 00:00",
          is_checked: Boolean(s.is_checked),
          plan_main: s.plan_main || "",
          plan_extra: s.plan_extra || "",
          plan_side: s.plan_side || "",
          plan_rest: s.plan_rest || "",
          plan_music: s.plan_music || "",
          actual_main: s.actual_main || "",
          actual_extra: s.actual_extra || "",
          actual_side: s.actual_side || "",
          actual_rest: s.actual_rest || "",
          actual_music: s.actual_music || "",
          subject: s.subject || "",
          order: s.order !== undefined ? s.order : sIdx,
        }))
      : prev.slots;

    list[idx] = {
      ...prev,
      name: nextName,
      slots: nextSlots,
      updated_at: Date.now(),
    };
    setStore(PLANNER_PRESETS_KEY, list);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("focusflow-planner-presets-changed"));
    }
    return list[idx];
  },
  setActivePreset(presetId: string): void {
    const resolvedId =
      typeof presetId === "string" && presetId.trim() ? presetId.trim() : "default";
    if (typeof localStorage !== "undefined") {
      localStorage.setItem("focusflow_active_preset_id", resolvedId);
    }
    markLocalModified(PLANNER_PRESETS_KEY);
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("focusflow-planner-presets-changed", {
          detail: { activePresetId: resolvedId },
        })
      );
      window.dispatchEvent(
        new CustomEvent("focusflow-data-changed", {
          detail: { key: "focusflow_active_preset_id" },
        })
      );
    }
  },
  delete(id: string): void {
    const list = getStore<PlannerPreset>(PLANNER_PRESETS_KEY).filter((p) => p.id !== id);
    recordDeletedItem(PLANNER_PRESETS_KEY, id);
    setStore(PLANNER_PRESETS_KEY, list);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("focusflow-planner-presets-changed"));
    }
  }
};

export interface BitterMemory {
  id: string;
  title: string;
  description: string;
  is_pinned: boolean;
  created_at: number;
  updated_at?: number;
}

const MEMORIES_KEY = "focusflow_memories";
const KONKUR_DATE_KEY = "focusflow_konkur_date";
const FINAL_EXAMS_DATE_KEY = "focusflow_final_exams_date";

export const MotivationStore = {
  getMemories(): BitterMemory[] {
    const memories = getStore<BitterMemory>(MEMORIES_KEY);
    return memories.sort((a, b) => {
      if (a.is_pinned && !b.is_pinned) return -1;
      if (!a.is_pinned && b.is_pinned) return 1;
      return b.created_at - a.created_at;
    });
  },
  
  addMemory(title: string, description: string): BitterMemory {
    const now = Date.now();
    const memory: BitterMemory = {
      id: generateId(),
      title,
      description,
      is_pinned: false,
      created_at: now,
      updated_at: now,
    };
    const list = getStore<BitterMemory>(MEMORIES_KEY);
    list.unshift(memory);
    setStore(MEMORIES_KEY, list);
    return memory;
  },
  
  deleteMemory(id: string): void {
    const list = getStore<BitterMemory>(MEMORIES_KEY).filter((m) => m.id !== id);
    recordDeletedItem(MEMORIES_KEY, id);
    setStore(MEMORIES_KEY, list);
  },
  
  togglePinMemory(id: string): void {
    const list = getStore<BitterMemory>(MEMORIES_KEY);
    const idx = list.findIndex((m) => m.id === id);
    if (idx !== -1) {
      list[idx].is_pinned = !list[idx].is_pinned;
      list[idx].updated_at = Date.now();
      setStore(MEMORIES_KEY, list);
    }
  },
  
  getKonkurDate(): string {
    return localStorage.getItem(KONKUR_DATE_KEY) || "2027-06-25";
  },
  
  setKonkurDate(date: string): void {
    localStorage.setItem(KONKUR_DATE_KEY, date);
    markLocalModified(KONKUR_DATE_KEY);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("motivation-updated"));
      window.dispatchEvent(new CustomEvent("focusflow-data-changed", { detail: { key: KONKUR_DATE_KEY } }));
    }
  },
  
  getFinalExamsDate(): string {
    return localStorage.getItem(FINAL_EXAMS_DATE_KEY) || "2027-05-20";
  },
  
  setFinalExamsDate(date: string): void {
    localStorage.setItem(FINAL_EXAMS_DATE_KEY, date);
    markLocalModified(FINAL_EXAMS_DATE_KEY);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("motivation-updated"));
      window.dispatchEvent(new CustomEvent("focusflow-data-changed", { detail: { key: FINAL_EXAMS_DATE_KEY } }));
    }
  }
};

export interface CalendarEventInput {
  title: string;
  date: string;
  time?: string | null;
  reminder_enabled?: boolean;
  reminder_sound?: string;
  reminder_vibration?: string;
  color: string;
  note?: string;
}

const CALENDAR_EVENTS_KEY = "focusflow_calendar_events";
export const CalendarEventStore = {
  list(): CalendarEvent[] {
    return getStore<CalendarEvent>(CALENDAR_EVENTS_KEY).sort((a, b) => {
      const dateCmp = a.date.localeCompare(b.date);
      if (dateCmp !== 0) return dateCmp;
      const at = a.time || "99:99";
      const bt = b.time || "99:99";
      const timeCmp = at.localeCompare(bt);
      if (timeCmp !== 0) return timeCmp;
      return (b.updated_at || 0) - (a.updated_at || 0);
    });
  },
  listByDate(date: string): CalendarEvent[] {
    return this.list().filter((e) => e.date === date);
  },
  create(data: CalendarEventInput): CalendarEvent {
    const event: CalendarEvent = {
      id: generateId(),
      title: data.title.trim(),
      date: data.date,
      time: data.time || null,
      reminder_enabled: Boolean(data.reminder_enabled && data.time),
      reminder_sound: data.reminder_sound || "work",
      reminder_vibration: data.reminder_vibration || "heartbeat",
      color: data.color || "#6366f1",
      note: data.note || "",
      created_date: getToday(),
      updated_at: Date.now(),
    };
    const list = getStore<CalendarEvent>(CALENDAR_EVENTS_KEY);
    list.push(event);
    setStore(CALENDAR_EVENTS_KEY, list);
    return event;
  },
  update(id: string, data: Partial<CalendarEvent>): CalendarEvent | null {
    const list = getStore<CalendarEvent>(CALENDAR_EVENTS_KEY);
    const idx = list.findIndex((e) => e.id === id);
    if (idx === -1) return null;
    const merged: CalendarEvent = {
      ...list[idx],
      ...data,
      updated_at: Date.now(),
    };
    if (!merged.time) {
      merged.reminder_enabled = false;
    }
    list[idx] = merged;
    setStore(CALENDAR_EVENTS_KEY, list);
    return list[idx];
  },
  delete(id: string): void {
    const list = getStore<CalendarEvent>(CALENDAR_EVENTS_KEY).filter((e) => e.id !== id);
    recordDeletedItem(CALENDAR_EVENTS_KEY, id);
    setStore(CALENDAR_EVENTS_KEY, list);
  },
};

export const CALL_SCENARIOS_KEY = "focusflow_call_scenarios";

function sanitizeCallSteps(rawSteps: unknown): CallStep[] {
  if (!Array.isArray(rawSteps)) return [];
  const result: CallStep[] = [];
  for (const s of rawSteps) {
    if (!s || typeof s !== "object") continue;
    const raw = s as Record<string, unknown>;
    const text = typeof raw.text === "string" ? raw.text.trim() : "";
    if (!text) continue;
    const step_type: CallStepType =
      raw.step_type === "timer" || raw.step_type === "guided_views"
        ? raw.step_type
        : "confirm";
    const durRaw = Number(raw.duration_minutes);
    const duration_minutes =
      step_type === "timer"
        ? Number.isFinite(durRaw) && durRaw > 0
          ? Math.min(240, Math.max(1, Math.round(durRaw)))
          : 5
        : undefined;
    result.push({
      id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : generateId(),
      text,
      step_type,
      ...(duration_minutes !== undefined ? { duration_minutes } : {}),
      ...(raw.linked_habit_id === null || (typeof raw.linked_habit_id === "string" && raw.linked_habit_id.trim())
        ? { linked_habit_id: raw.linked_habit_id === null ? null : String(raw.linked_habit_id).trim() }
        : {}),
      ...(raw.linked_task_id === null || (typeof raw.linked_task_id === "string" && raw.linked_task_id.trim())
        ? { linked_task_id: raw.linked_task_id === null ? null : String(raw.linked_task_id).trim() }
        : {}),
      ...(typeof raw.auto_complete_linked === "boolean"
        ? { auto_complete_linked: raw.auto_complete_linked }
        : {}),
      ...(typeof raw.local_audio_ref === "string" && raw.local_audio_ref.trim()
        ? { local_audio_ref: raw.local_audio_ref.trim() }
        : {}),
      ...(typeof raw.local_audio_label === "string" && raw.local_audio_label.trim()
        ? { local_audio_label: raw.local_audio_label.trim() }
        : {}),
    });
  }
  return result;
}

export const CallScenarioStore = {
  list(): CallScenario[] {
    return getStore<CallScenario>(CALL_SCENARIOS_KEY).sort((a, b) => {
      if (Boolean(a.enabled) !== Boolean(b.enabled)) return a.enabled ? -1 : 1;
      const at = a.time || "99:99";
      const bt = b.time || "99:99";
      const cmp = at.localeCompare(bt);
      if (cmp !== 0) return cmp;
      return (b.updated_at || 0) - (a.updated_at || 0);
    });
  },
  get(id: string): CallScenario | null {
    return this.list().find((c) => c.id === id) || null;
  },
  create(
    data: Omit<CallScenario, "id" | "created_date" | "updated_at"> & { id?: string }
  ): CallScenario {
    const now = Date.now();
    const snoozeMin =
      typeof data.snooze_minutes === "number" && Number.isFinite(data.snooze_minutes)
        ? Math.min(120, Math.max(1, Math.round(data.snooze_minutes)))
        : 10;
    const scenario: CallScenario = {
      id: data.id && data.id.trim() ? data.id.trim() : generateId(),
      title: (data.title || "").trim() || "تماس اجباری",
      enabled: data.enabled !== false,
      trigger_mode: data.trigger_mode === "morning_on_open" ? "morning_on_open" : "scheduled",
      ...(typeof data.time === "string" && data.time.trim() ? { time: data.time.trim() } : {}),
      schedule_type:
        data.schedule_type === "weekdays" ||
        data.schedule_type === "specific_date" ||
        data.schedule_type === "habit_sync"
          ? data.schedule_type
          : "daily",
      ...(Array.isArray(data.weekdays) ? { weekdays: normalizeHabitWeekdays(data.weekdays) } : {}),
      ...(typeof data.target_date === "string" && data.target_date.trim()
        ? { target_date: data.target_date.trim() }
        : {}),
      ...(typeof data.linked_habit_id === "string" && data.linked_habit_id.trim()
        ? { linked_habit_id: data.linked_habit_id.trim() }
        : {}),
      allow_snooze: Boolean(data.allow_snooze),
      snooze_minutes: snoozeMin,
      ...(Array.isArray(data.allowed_views) && data.allowed_views.length > 0
        ? { allowed_views: Array.from(new Set(data.allowed_views.filter((v) => typeof v === "string" && v.trim()))) }
        : {}),
      ...(typeof data.ringtone_local_ref === "string" && data.ringtone_local_ref.trim()
        ? { ringtone_local_ref: data.ringtone_local_ref.trim() }
        : {}),
      ...(typeof data.ringtone_local_label === "string" && data.ringtone_local_label.trim()
        ? { ringtone_local_label: data.ringtone_local_label.trim() }
        : {}),
      steps: sanitizeCallSteps(data.steps),
      created_date: getToday(),
      updated_at: now,
    };
    const list = getStore<CallScenario>(CALL_SCENARIOS_KEY);
    list.push(scenario);
    setStore(CALL_SCENARIOS_KEY, list);
    return scenario;
  },
  update(id: string, data: Partial<CallScenario>): CallScenario | null {
    const list = getStore<CallScenario>(CALL_SCENARIOS_KEY);
    const idx = list.findIndex((c) => c.id === id);
    if (idx === -1) return null;
    const prev = list[idx];
    const merged: CallScenario = {
      ...prev,
      ...data,
      id: prev.id,
      title: data.title !== undefined ? data.title.trim() || prev.title : prev.title,
      steps: data.steps !== undefined ? sanitizeCallSteps(data.steps) : prev.steps,
      updated_at: Date.now(),
    };
    if (data.weekdays !== undefined) {
      merged.weekdays = normalizeHabitWeekdays(data.weekdays);
    }
    if (data.snooze_minutes !== undefined) {
      const m = Number(data.snooze_minutes);
      merged.snooze_minutes = Number.isFinite(m) && m > 0 ? Math.min(120, Math.max(1, Math.round(m))) : 10;
    }
    if (data.time === undefined && "time" in data) delete merged.time;
    if (data.target_date === undefined && "target_date" in data) delete merged.target_date;
    if (data.linked_habit_id === undefined && "linked_habit_id" in data) delete merged.linked_habit_id;
    if (data.allowed_views === undefined && "allowed_views" in data) delete merged.allowed_views;
    if (data.ringtone_local_ref === undefined && "ringtone_local_ref" in data) delete merged.ringtone_local_ref;
    if (data.ringtone_local_label === undefined && "ringtone_local_label" in data) delete merged.ringtone_local_label;
    list[idx] = merged;
    setStore(CALL_SCENARIOS_KEY, list);
    return merged;
  },
  delete(id: string): void {
    const list = getStore<CallScenario>(CALL_SCENARIOS_KEY).filter((c) => c.id !== id);
    recordDeletedItem(CALL_SCENARIOS_KEY, id);
    setStore(CALL_SCENARIOS_KEY, list);
  },
};

export const POSTPONE_STATE_KEY = "focusflow_postpone_state";

export const PostponeStore = {
  get(currentMonthKey: string = getJalaliMonthKey()): PostponeState {
    if (typeof localStorage === "undefined") {
      return normalizePostponeState(null, currentMonthKey);
    }
    try {
      const raw = localStorage.getItem(POSTPONE_STATE_KEY);
      if (!raw) {
        return normalizePostponeState(null, currentMonthKey);
      }
      return normalizePostponeState(JSON.parse(raw), currentMonthKey);
    } catch {
      return normalizePostponeState(null, currentMonthKey);
    }
  },
  save(state: PostponeState, silent: boolean = false): void {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(POSTPONE_STATE_KEY, JSON.stringify(state));
    }
    if (!silent) {
      markLocalModified(POSTPONE_STATE_KEY);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("focusflow-postpone-updated", { detail: state }));
        window.dispatchEvent(new CustomEvent("focusflow-data-changed", { detail: { key: POSTPONE_STATE_KEY } }));
      }
    }
  },
  applyAtomicPostpone(nextTasks: Task[], nextState: PostponeState): void {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(TASKS_KEY, JSON.stringify(nextTasks));
      localStorage.setItem(POSTPONE_STATE_KEY, JSON.stringify(nextState));
    }
    markLocalModified(TASKS_KEY);
    markLocalModified(POSTPONE_STATE_KEY);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("focusflow-postpone-updated", { detail: nextState }));
      window.dispatchEvent(new CustomEvent("tasks-updated"));
      window.dispatchEvent(new CustomEvent("focusflow-data-changed", { detail: { key: POSTPONE_STATE_KEY } }));
    }
  },
};

export const BACKUP_KEYS = [
  "focusflow_tasks",
  "focusflow_recurring_activities",
  "focusflow_habits",
  "focusflow_habit_groups",
  "focusflow_topics",
  "focusflow_quiz_subjects",
  "focusflow_quiz_entries",
  "focusflow_timeline_entries",
  "focusflow_notes",
  "focusflow_note_folders",
  "focusflow_memories",
  "focusflow_calendar_events",
  "focusflow_call_scenarios",
  "focusflow_going_up_settings",
  "focusflow_going_up_state",
  "focusflow_going_up_evaluated_days",
  "focusflow_planner",
  "focusflow_planner_presets",
  "focusflow_planner_threshold",
  "focusflow_srs_reminder_settings",
  "focusflow_app_settings",
  POSTPONE_STATE_KEY,
  "focusflow_taharat_state",
];

const OBJECT_BACKUP_KEYS = new Set([
  "focusflow_going_up_settings",
  "focusflow_going_up_state",
  "focusflow_srs_reminder_settings",
  "focusflow_app_settings",
  POSTPONE_STATE_KEY,
  "focusflow_taharat_state",
]);

export function exportDatabase(): string {
  const data: Record<string, any> = {};
  BACKUP_KEYS.forEach((key) => {
    try {
      const val = localStorage.getItem(key);
      if (val) {
        data[key] = JSON.parse(val);
      } else {
        data[key] = OBJECT_BACKUP_KEYS.has(key) ? {} : [];
      }
    } catch {
      data[key] = OBJECT_BACKUP_KEYS.has(key) ? {} : [];
    }
  });
  data["focusflow_konkur_date"] = localStorage.getItem("focusflow_konkur_date") || "2027-06-25";
  data["focusflow_final_exams_date"] = localStorage.getItem("focusflow_final_exams_date") || "2027-05-20";
  data["focusflow_active_preset_id"] = localStorage.getItem("focusflow_active_preset_id") || "default";
  data["focusflow_safe_mode"] = localStorage.getItem("focusflow_safe_mode") || "true";
  data["focusflow-theme"] = localStorage.getItem("focusflow-theme") || "dark";

  // ۱. تنظیمات کامل اوقات شرعی، شهر، استان و دقیقه احتیاط
  data["focusflow_prayer_province"] = localStorage.getItem("focusflow_prayer_province") || "تهران";
  data["focusflow_prayer_city"] = localStorage.getItem("focusflow_prayer_city") || "تهران";
  data["focusflow_prayer_offset"] = parseInt(localStorage.getItem("focusflow_prayer_offset") || "0", 10);

  // ۲. فایل‌های صوتی اختصاصی آپلود شده برای زنگ و آلارم‌ها
  try {
    const rawCustomAudio = localStorage.getItem("focusflow_custom_audio_sounds");
    data["focusflow_custom_audio_sounds"] = rawCustomAudio ? JSON.parse(rawCustomAudio) : {};
  } catch {
    data["focusflow_custom_audio_sounds"] = {};
  }

  // ۳. وضعیت الگوهای اختصاصی اعمال‌شده روی روزهای تقویم و پلنر
  const customAppliedDates: Record<string, string> = {};
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith("focusflow_custom_applied_")) {
          const datePart = key.replace("focusflow_custom_applied_", "");
          customAppliedDates[datePart] = localStorage.getItem(key) || "custom";
        }
      }
    }
  } catch {}
  data["focusflow_custom_applied_dates"] = customAppliedDates;

  // ۴. حد نصاب موفقیت پلنر، یادداشت فعال و وضعیت اینترو
  data["focusflow_planner_threshold"] = parseInt(localStorage.getItem("focusflow_planner_threshold") || "80", 10);
  const parsedIntroTs = parseIntroTimestamp(localStorage.getItem(LAST_INTRO_TIME_KEY));
  data[LAST_INTRO_TIME_KEY] = parsedIntroTs ? String(parsedIntroTs) : null;
  data["focusflow_active_note_id"] = localStorage.getItem("focusflow_active_note_id") || null;

  // ۵. همگام‌سازی وضعیت زنده تایمر پلنر بین تمام دستگاه‌ها
  const activeTimerRaw = localStorage.getItem("focusflow_active_planner_timer");
  data["focusflow_active_planner_timer"] = activeTimerRaw ? JSON.parse(activeTimerRaw) : null;

  // ۶. نگهداری برچسب‌های حذف (Tombstones)، زمان ویرایش ماژول‌ها و زمان ریستور بکاپ
  data[DELETED_ITEMS_KEY] = getDeletedItems();
  const clearedAt = getDeletedItemsClearedAt();
  if (clearedAt > 0) {
    data["_deleted_items_cleared_at"] = clearedAt;
  }
  data["_module_mtimes"] = getModuleMtimes();
  const forceRestoreAtRaw = localStorage.getItem(FORCE_RESTORE_AT_KEY);
  const forceRestoreAtNum = forceRestoreAtRaw ? parseFloat(forceRestoreAtRaw) : 0;
  if (Number.isFinite(forceRestoreAtNum) && forceRestoreAtNum > 0) {
    data["_force_restore_at"] = forceRestoreAtNum;
  }

  // امضای زمانی دقیق آخرین ویرایش دیتا در کلاینت (Timestamp Signature)
  data["_last_modified"] = getLocalModifiedTime() || Date.now();

  return JSON.stringify(data, null, 2);
}

export function importDatabase(jsonString: string, forceOverride: boolean = false): boolean {
  try {
    let parsed = JSON.parse(jsonString);
    if (typeof parsed !== "object" || parsed === null) return false;

    // در صورتی که ساختار درون فیلد data بسته شده باشد (مانند بکاپ‌های سرور)
    if (parsed.data && typeof parsed.data === "object" && !Array.isArray(parsed.data)) {
      parsed = parsed.data;
    }

    // تایید ساختار معتبر
    const hasKnownKey = BACKUP_KEYS.some((key) => key in parsed) ||
      "focusflow_konkur_date" in parsed ||
      "focusflow_planner" in parsed ||
      "focusflow_habits" in parsed ||
      "focusflow_prayer_city" in parsed;

    if (!hasKnownKey && Object.keys(parsed).length > 0) {
      return false;
    }
    
    const prevAppSettingsRaw = localStorage.getItem("focusflow_app_settings");

    BACKUP_KEYS.forEach((key) => {
      if (parsed[key] !== undefined) {
        if (Array.isArray(parsed[key]) || typeof parsed[key] === "object") {
          localStorage.setItem(key, JSON.stringify(parsed[key]));
        } else {
          localStorage.setItem(key, String(parsed[key]));
        }
      } else if (forceOverride) {
        // اعمال حاکمیت کامل فایل: پاک‌سازی هر داده محلی که در فایل جدید وجود ندارد
        if (OBJECT_BACKUP_KEYS.has(key)) {
          localStorage.setItem(key, JSON.stringify({}));
        } else {
          localStorage.setItem(key, JSON.stringify([]));
        }
      }
    });

    if (parsed["focusflow_konkur_date"]) {
      localStorage.setItem("focusflow_konkur_date", parsed["focusflow_konkur_date"]);
    } else if (forceOverride) {
      localStorage.removeItem("focusflow_konkur_date");
    }

    if (parsed["focusflow_final_exams_date"]) {
      localStorage.setItem("focusflow_final_exams_date", parsed["focusflow_final_exams_date"]);
    } else if (forceOverride) {
      localStorage.removeItem("focusflow_final_exams_date");
    }

    if (parsed["focusflow_active_preset_id"]) {
      localStorage.setItem("focusflow_active_preset_id", parsed["focusflow_active_preset_id"]);
    } else if (forceOverride) {
      localStorage.setItem("focusflow_active_preset_id", "default");
    }

    if (parsed["focusflow_safe_mode"] !== undefined) {
      localStorage.setItem("focusflow_safe_mode", String(parsed["focusflow_safe_mode"]));
    } else if (forceOverride) {
      localStorage.setItem("focusflow_safe_mode", "true");
    }

    if (parsed["focusflow-theme"]) {
      localStorage.setItem("focusflow-theme", parsed["focusflow-theme"]);
    } else if (forceOverride) {
      localStorage.setItem("focusflow-theme", "dark");
    }

    // ۱. اعمال و بازنشانی تنظیمات اوقات شرعی
    if (parsed["focusflow_prayer_province"]) {
      localStorage.setItem("focusflow_prayer_province", parsed["focusflow_prayer_province"]);
    } else if (forceOverride) {
      localStorage.removeItem("focusflow_prayer_province");
    }
    if (parsed["focusflow_prayer_city"]) {
      localStorage.setItem("focusflow_prayer_city", parsed["focusflow_prayer_city"]);
    } else if (forceOverride) {
      localStorage.removeItem("focusflow_prayer_city");
    }
    if (parsed["focusflow_prayer_offset"] !== undefined) {
      localStorage.setItem("focusflow_prayer_offset", String(parsed["focusflow_prayer_offset"]));
    } else if (forceOverride) {
      localStorage.removeItem("focusflow_prayer_offset");
    }

    // ۲. بازیابی صداهای اختصاصی آلارم در حافظه کش و دیتابیس صوتی IndexedDB
    if (parsed["focusflow_custom_audio_sounds"] && typeof parsed["focusflow_custom_audio_sounds"] === "object") {
      try {
        if (forceOverride) {
          AudioStorageService.replaceAllAudio(parsed["focusflow_custom_audio_sounds"]).catch(() => {});
        } else {
          localStorage.setItem("focusflow_custom_audio_sounds", JSON.stringify(parsed["focusflow_custom_audio_sounds"]));
          AudioStorageService.saveAllAudio(parsed["focusflow_custom_audio_sounds"]).catch(() => {});
        }
      } catch {}
    } else if (forceOverride) {
      AudioStorageService.replaceAllAudio({}).catch(() => {});
    }

    // ۳. بازیابی الگوهای اعمال‌شده روی روزهای پلنر
    if (forceOverride) {
      const customAppliedKeys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith("focusflow_custom_applied_")) {
          customAppliedKeys.push(k);
        }
      }
      customAppliedKeys.forEach((k) => localStorage.removeItem(k));
    }
    if (parsed["focusflow_custom_applied_dates"] && typeof parsed["focusflow_custom_applied_dates"] === "object") {
      Object.entries(parsed["focusflow_custom_applied_dates"]).forEach(([date, val]) => {
        localStorage.setItem(`focusflow_custom_applied_${date}`, String(val));
      });
    }

    // ۴. حد نصاب موفقیت پلنر، یادداشت فعال و اینترو
    if (parsed["focusflow_planner_threshold"] !== undefined) {
      localStorage.setItem("focusflow_planner_threshold", String(parsed["focusflow_planner_threshold"]));
    } else if (forceOverride) {
      localStorage.removeItem("focusflow_planner_threshold");
    }
    const incomingIntroTs = parseIntroTimestamp(parsed[LAST_INTRO_TIME_KEY]);
    if (forceOverride) {
      if (incomingIntroTs !== null) {
        localStorage.setItem(LAST_INTRO_TIME_KEY, String(incomingIntroTs));
      } else {
        localStorage.removeItem(LAST_INTRO_TIME_KEY);
      }
    } else {
      const mergedIntroTs = pickNewestIntroTimestamp(
        localStorage.getItem(LAST_INTRO_TIME_KEY),
        parsed[LAST_INTRO_TIME_KEY]
      );
      if (mergedIntroTs) {
        localStorage.setItem(LAST_INTRO_TIME_KEY, mergedIntroTs);
      }
    }
    if (parsed["focusflow_active_note_id"]) {
      localStorage.setItem("focusflow_active_note_id", String(parsed["focusflow_active_note_id"]));
    } else if (forceOverride) {
      localStorage.removeItem("focusflow_active_note_id");
    }

    // ۵. همگام‌سازی بلادرنگ تایمر فعال پلنر
    if ("focusflow_active_planner_timer" in parsed) {
      const prevTimerRaw = localStorage.getItem("focusflow_active_planner_timer");
      const newTimer = parsed["focusflow_active_planner_timer"];
      const newTimerStr = newTimer ? JSON.stringify(newTimer) : null;

      if (prevTimerRaw !== newTimerStr) {
        if (newTimerStr) {
          localStorage.setItem("focusflow_active_planner_timer", newTimerStr);
        } else {
          localStorage.removeItem("focusflow_active_planner_timer");
        }
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("focusflow-planner-timer-change", { detail: newTimer || null }));
        }
      }
    } else if (forceOverride) {
      localStorage.removeItem("focusflow_active_planner_timer");
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("focusflow-planner-timer-change", { detail: null }));
      }
    }

    const incomingClearedAt = Number(parsed["_deleted_items_cleared_at"]);
    let effectiveClearedAt = getDeletedItemsClearedAt();
    if (Number.isFinite(incomingClearedAt) && incomingClearedAt > 0) {
      if (forceOverride || incomingClearedAt > effectiveClearedAt) {
        localStorage.setItem(DELETED_ITEMS_CLEARED_AT_KEY, String(incomingClearedAt));
        effectiveClearedAt = incomingClearedAt;
      }
    } else if (forceOverride) {
      localStorage.removeItem(DELETED_ITEMS_CLEARED_AT_KEY);
      effectiveClearedAt = 0;
    }

    if (parsed[DELETED_ITEMS_KEY] && typeof parsed[DELETED_ITEMS_KEY] === "object" && !Array.isArray(parsed[DELETED_ITEMS_KEY])) {
      const prunedDeleted = pruneDeletedItems(parsed[DELETED_ITEMS_KEY], Date.now(), effectiveClearedAt);
      if (Object.keys(prunedDeleted).length > 0) {
        localStorage.setItem(DELETED_ITEMS_KEY, JSON.stringify(prunedDeleted));
      } else {
        localStorage.removeItem(DELETED_ITEMS_KEY);
      }
    } else if (forceOverride) {
      localStorage.removeItem(DELETED_ITEMS_KEY);
    } else if (effectiveClearedAt > 0) {
      const prunedLocal = getDeletedItems();
      if (Object.keys(prunedLocal).length > 0) {
        localStorage.setItem(DELETED_ITEMS_KEY, JSON.stringify(prunedLocal));
      } else {
        localStorage.removeItem(DELETED_ITEMS_KEY);
      }
    }

    if (parsed["_module_mtimes"] && typeof parsed["_module_mtimes"] === "object" && !Array.isArray(parsed["_module_mtimes"])) {
      localStorage.setItem(MODULE_MTIMES_KEY, JSON.stringify(parsed["_module_mtimes"]));
    } else if (forceOverride) {
      localStorage.removeItem(MODULE_MTIMES_KEY);
    }

    const incomingForceRestoreAt = Number(parsed["_force_restore_at"]);
    if (Number.isFinite(incomingForceRestoreAt) && incomingForceRestoreAt > 0) {
      localStorage.setItem(FORCE_RESTORE_AT_KEY, String(incomingForceRestoreAt));
    } else if (forceOverride) {
      localStorage.removeItem(FORCE_RESTORE_AT_KEY);
    }

    if (!forceOverride && parsed["_last_modified"]) {
      const serverTime = parseFloat(String(parsed["_last_modified"]));
      if (!isNaN(serverTime) && serverTime > 0) {
        localStorage.setItem("focusflow_local_mtime", serverTime.toString());
        localStorage.setItem("focusflow_last_synced_mtime", serverTime.toString());
      }
    }

    // ۶. اطلاع‌رسانی سراسری به سیستم‌های اندروید و فرانت‌اند برای زمان‌بندی مجدد خودکار آلارم‌ها و بروزرسانی نما
    const nextAppSettingsRaw = localStorage.getItem("focusflow_app_settings");
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("focusflow-prayer-settings-changed"));
      window.dispatchEvent(new CustomEvent("focusflow-srs-reminder-changed"));
      if (forceOverride || nextAppSettingsRaw !== prevAppSettingsRaw) {
        window.dispatchEvent(new CustomEvent("focusflow-app-settings-changed"));
      }
      window.dispatchEvent(new CustomEvent("focusflow-taharat-changed"));
      window.dispatchEvent(new CustomEvent("focusflow-reminders-reschedule"));
      window.dispatchEvent(new CustomEvent("focusflow-data-changed", { detail: { key: "database_import" } }));
    }

    return true;
  } catch {
    return false;
  }
}

export function confirmAndDelete(title: string, onConfirm: () => void) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("request-delete", {
      detail: { title, onConfirm }
    }));
  } else {
    onConfirm();
  }
}

export function exportTasksJSON(tagOrTags?: string | string[]): string {
  const tasks = filterTasksByTags(TaskStore.list(), tagOrTags);
  return JSON.stringify({ focusflow_tasks: tasks }, null, 2);
}

export function importTasksJSON(
  jsonString: string,
  mode: TasksImportMode,
  filterTags?: string | string[]
): { success: boolean; count: number; replacedCount?: number; error?: string } {
  try {
    const parsed = JSON.parse(jsonString);
    let incomingTasks: any[] = [];
    if (Array.isArray(parsed)) {
      incomingTasks = parsed;
    } else if (parsed && typeof parsed === "object") {
      if (Array.isArray(parsed.focusflow_tasks)) {
        incomingTasks = parsed.focusflow_tasks;
      } else if (Array.isArray(parsed.tasks)) {
        incomingTasks = parsed.tasks;
      } else {
        return { success: false, count: 0, error: "فایل انتخاب‌شده شامل آرایه تسک‌ها نیست." };
      }
    } else {
      return { success: false, count: 0, error: "قالب فایل نامعتبر است." };
    }

    if (incomingTasks.length === 0) {
      return { success: false, count: 0, error: "هیچ تسکی در این فایل یافت نشد." };
    }

    const importNow = Date.now();
    const sanitizedTasks: Task[] = incomingTasks.map((t: any) => {
      const baseTask: Task = {
        id: typeof t.id === "string" && t.id.trim() ? t.id : generateId(),
        title: typeof t.title === "string" && t.title.trim() ? t.title : "تسک بدون عنوان",
        description: typeof t.description === "string" ? t.description : "",
        priority: (["low", "medium", "high"].includes(t.priority) ? t.priority : "medium") as "low" | "medium" | "high",
        scheduled_date: typeof t.scheduled_date === "string" && t.scheduled_date ? t.scheduled_date : getToday(),
        activity_id: t.activity_id ?? null,
        status: (["todo", "in_progress", "done"].includes(t.status) ? t.status : "todo") as "todo" | "in_progress" | "done",
        kanban_column: (["todo", "in_progress", "done"].includes(t.kanban_column) ? t.kanban_column : (t.status || "todo")) as "todo" | "in_progress" | "done",
        elapsed_seconds: typeof t.elapsed_seconds === "number" ? t.elapsed_seconds : 0,
        timer_started_at: typeof t.timer_started_at === "number" ? t.timer_started_at : null,
        timeline_slot: t.timeline_slot ?? null,
        timeline_date: t.timeline_date ?? null,
        intervals: Array.isArray(t.intervals) ? t.intervals : [],
        created_date: typeof t.created_date === "string" ? t.created_date : getToday(),
        completed_at: typeof t.completed_at === "number" ? t.completed_at : null,
        tags: Array.isArray(t.tags) ? t.tags.filter((x: any) => typeof x === "string") : [],
        comment: typeof t.comment === "string" ? t.comment : "",
        reminder_enabled: !!t.reminder_enabled,
        reminder_time: t.reminder_time ?? null,
        updated_at: importNow,
      };

      if (t.active_subtask_key !== undefined) {
        baseTask.active_subtask_key =
          typeof t.active_subtask_key === "string" ? t.active_subtask_key : null;
      }
      if (t.active_subtask_started_at !== undefined) {
        baseTask.active_subtask_started_at =
          typeof t.active_subtask_started_at === "number" && Number.isFinite(t.active_subtask_started_at)
            ? t.active_subtask_started_at
            : null;
      }
      if (
        typeof t.last_subtask_checkpoint_seconds === "number" &&
        Number.isFinite(t.last_subtask_checkpoint_seconds)
      ) {
        baseTask.last_subtask_checkpoint_seconds = Math.max(0, t.last_subtask_checkpoint_seconds);
      }
      if (t.subtask_timings !== undefined) {
        const sanitizedTimings = sanitizeImportedSubtaskTimings(t.subtask_timings);
        if (sanitizedTimings) {
          baseTask.subtask_timings = sanitizedTimings;
        }
      }
      if (isValidIsoDate(t.last_postponed_on)) {
        baseTask.last_postponed_on = t.last_postponed_on.trim();
      }

      return baseTask;
    });

    const currentTasks = getStore<Task>(TASKS_KEY);
    const mergedResult = mergeImportedTasks(currentTasks, sanitizedTasks, mode, filterTags);
    if (mergedResult.error) {
      return { success: false, count: 0, error: mergedResult.error };
    }

    if (mode === "replace_filtered" || mode === "replace") {
      const nextIds = new Set(mergedResult.nextTasks.map((t) => t.id));
      const removedIds = currentTasks.filter((t) => !nextIds.has(t.id)).map((t) => t.id);
      if (removedIds.length > 0) {
        recordDeletedItems(TASKS_KEY, removedIds, importNow);
      }
    }

    setStore(TASKS_KEY, mergedResult.nextTasks);

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("tasks-updated"));
    }

    return {
      success: true,
      count: mergedResult.importedCount,
      replacedCount: mergedResult.replacedCount,
    };
  } catch (err: any) {
    return { success: false, count: 0, error: err?.message || "خطا در پردازش داده‌های فایل." };
  }
}

