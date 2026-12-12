/**
 * سیستم هماهنگ‌سازی خودکار دیتابیس با سرور ابری کلادفلر (Cloudflare Worker & KV) و سرور محلی
 * معماری Local-First + Item-by-Item Smart Merge با پشتیبانی از قطعی طولانی اینترنت
 */
import { Capacitor } from "@capacitor/core";
import {
  DELETED_ITEMS_KEY,
  DeletedItemRecord,
  DeletedItemsMap,
  FORCE_RESTORE_AT_KEY,
  Habit,
  HabitDateMtime,
  HabitScheduleHistoryEntry,
  Note,
  NoteVersion,
  PlannerEntry,
  calculateHabitStreak,
  clearDeletedItemsHistory,
  exportDatabase,
  getLocalModifiedTime,
  importDatabase,
  pruneDeletedItems,
  recordModuleModified,
  sanitizeScheduleHistory,
} from "./store";
import { LocalSnapshotService } from "./localSnapshots";
import { offlineQueue } from "./offlineQueue";
import { mergeTaharatStates } from "./taharat";
import { pickNewestIntroTimestamp } from "./introTiming";
import { normalizePostponeState } from "./postpone";
import { getJalaliMonthKey } from "./shamsi";

/// آدرس سرور کلودفلر اختصاصی کاربر جهت هماهنگ‌سازی زنده برنامه و وب
export const DEFAULT_CLOUDFLARE_URL = "https://studywork.amirjab32.ir";

export function getApiBaseUrl(): string {
  if (typeof window !== "undefined") {
    // ۱. اگر کاربر آدرس سرور متفاوتی را در تنظیمات وارد کرده باشد
    const custom = localStorage.getItem("focusflow_server_url");
    if (custom && custom.trim()) {
      return custom.trim().replace(/\/+$/, "");
    }

    // ۲. اگر در اپلیکیشن موبایل (خروجی نیتیو Capacitor اندروید/iOS) باشیم
    if (Capacitor.isNativePlatform()) {
      return DEFAULT_CLOUDFLARE_URL;
    }

    // ۳. در تمام محیط‌های تحت وب (مرورگر محلی، سرور نود و محیط‌های پیش‌نمایش کلود)، از سرور جاری استفاده می‌شود
    return "";
  }

  return "";
}

export function apiUrl(path: string): string {
  const base = getApiBaseUrl();
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  return base ? `${base}${cleanPath}` : cleanPath;
}

/// کلید وضعیت تغییرات ارسال‌نشده محلی در حافظه پایدار مرورگر
const HAS_UNPUSHED_CHANGES_KEY = "focusflow_has_unpushed_changes";
/// کلید قفل ارسال اجباری پس از وارد کردن بکاپ دستی (برای جلوگیری از بازگشت داده‌های قدیمی سرور در حالت آفلاین)
const FORCE_PUSH_PENDING_KEY = "focusflow_force_push_pending";

const MAX_NOTE_HISTORY = 15;
const KEEPALIVE_MAX_BYTES = 60 * 1024;

const GENERAL_ENTITY_ARRAY_KEYS = [
  "focusflow_tasks",
  "focusflow_recurring_activities",
  "focusflow_habit_groups",
  "focusflow_topics",
  "focusflow_quiz_subjects",
  "focusflow_quiz_entries",
  "focusflow_timeline_entries",
  "focusflow_note_folders",
  "focusflow_memories",
  "focusflow_calendar_events",
  "focusflow_call_scenarios",
  "focusflow_planner_presets",
] as const;

const OBJECT_SETTINGS_KEYS = [
  "focusflow_going_up_settings",
  "focusflow_going_up_state",
  "focusflow_srs_reminder_settings",
  "focusflow_app_settings",
] as const;

const SCALAR_SETTINGS_KEYS = [
  "focusflow_konkur_date",
  "focusflow_final_exams_date",
  "focusflow_active_preset_id",
  "focusflow_safe_mode",
  "focusflow-theme",
  "focusflow_prayer_province",
  "focusflow_prayer_city",
  "focusflow_prayer_offset",
  "focusflow_planner_threshold",
  "focusflow_active_note_id",
] as const;

function isUntouchedSystemHabit(h: any): boolean {
  if (!h || typeof h !== "object") return false;
  if (h.id !== "system-habit-stay-in-study") return false;
  if (Array.isArray(h.completed_dates) && h.completed_dates.length > 0) return false;
  if (Number(h.updated_at) > 0) return false;
  if (h.date_mtimes && typeof h.date_mtimes === "object" && Object.keys(h.date_mtimes).length > 0) return false;
  if (Array.isArray(h.schedule_history) && h.schedule_history.length > 0) return false;
  if (Array.isArray(h.target_weekdays) && h.target_weekdays.length > 0 && h.target_weekdays.length < 7) return false;
  if (h.allow_bonus_days === true) return false;
  return true;
}

function isUntouchedPlannerTemplateRow(e: any): boolean {
  if (!e || typeof e !== "object") return true;
  if (typeof e.id !== "string" || !e.id.startsWith("tpl_")) return false;
  if (e.is_checked) return false;
  if (
    (e.plan_main || "").trim() ||
    (e.plan_extra || "").trim() ||
    (e.plan_side || "").trim() ||
    (e.plan_rest || "").trim() ||
    (e.plan_music || "").trim() ||
    (e.actual_main || "").trim() ||
    (e.actual_extra || "").trim() ||
    (e.actual_side || "").trim() ||
    (e.actual_rest || "").trim() ||
    (e.actual_music || "").trim() ||
    (e.subject || "").trim()
  ) {
    return false;
  }
  if (e.task_id || e.habit_id || e.custom_threshold || e.timer_started_at || Number(e.elapsed_seconds) > 0) {
    return false;
  }
  if (Number(e.updated_at) > 0) return false;
  return true;
}

// تابع کمکی جهت بررسی خالی بودن دیتابیس (خام)
function isDatabaseEmpty(data: any): boolean {
  if (!data || typeof data !== "object") return true;
  const userKeys = [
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
    "focusflow_going_up_evaluated_days",
    "focusflow_planner",
    "focusflow_planner_presets",
  ];
  for (const key of userKeys) {
    const val = data[key];
    if (Array.isArray(val) && val.length > 0) return false;
    if (val && typeof val === "object" && !Array.isArray(val) && Object.keys(val).length > 0) {
      if (key === "focusflow_planner" && val.slots && Object.keys(val.slots).length > 0) {
        return false;
      }
    }
  }
  const taharatVal = data.focusflow_taharat_state;
  if (taharatVal && typeof taharatVal === "object") {
    if (Array.isArray(taharatVal.history) && taharatVal.history.length > 0) return false;
    if (Number(taharatVal.updatedAt) > 0) return false;
  }
  return true;
}

// تشخیص دقیق دیتابیس واقعاً خالی با نادیده گرفتن مقادیر پیش‌فرض خودکارِ دست‌نخورده (Incognito / APK صفر)
export function isEffectivelyEmptyForSync(data: any): boolean {
  if (!data || typeof data !== "object") return true;

  const nonDefaultArrayKeys = [
    "focusflow_tasks",
    "focusflow_recurring_activities",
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
    "focusflow_going_up_evaluated_days",
    "focusflow_planner_presets",
  ];

  for (const key of nonDefaultArrayKeys) {
    if (Array.isArray(data[key]) && data[key].length > 0) {
      return false;
    }
  }

  if (Array.isArray(data.focusflow_habits)) {
    if (data.focusflow_habits.some((h: any) => !isUntouchedSystemHabit(h))) {
      return false;
    }
  }

  if (Array.isArray(data.focusflow_planner)) {
    if (data.focusflow_planner.some((e: any) => !isUntouchedPlannerTemplateRow(e))) {
      return false;
    }
  } else if (data.focusflow_planner && typeof data.focusflow_planner === "object") {
    if (data.focusflow_planner.slots && Object.keys(data.focusflow_planner.slots).length > 0) {
      return false;
    }
  }

  const taharatVal = data.focusflow_taharat_state;
  if (taharatVal && typeof taharatVal === "object") {
    if (Array.isArray(taharatVal.history) && taharatVal.history.length > 0) return false;
    if (Number(taharatVal.updatedAt) > 0) return false;
  }

  const postponeVal = data.focusflow_postpone_state;
  if (postponeVal && typeof postponeVal === "object") {
    if (Array.isArray(postponeVal.history) && postponeVal.history.length > 0) return false;
    if (postponeVal.lastPostponeDate) return false;
  }

  return true;
}

// محاسبه مجموع آیتم‌های ذخیره شده در تمام بخش‌های دیتابیس کاربر
export function calculateDatabaseItemCount(data: any): number {
  if (!data || typeof data !== "object") return 0;
  let count = 0;
  const arrayKeys = [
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
    "focusflow_going_up_evaluated_days",
    "focusflow_planner",
    "focusflow_planner_presets",
  ];
  for (const key of arrayKeys) {
    const val = data[key];
    if (Array.isArray(val)) {
      count += val.length;
    }
  }
  if (!Array.isArray(data.focusflow_planner) && data.focusflow_planner && typeof data.focusflow_planner === "object") {
    if (data.focusflow_planner.slots && typeof data.focusflow_planner.slots === "object") {
      count += Object.keys(data.focusflow_planner.slots).length;
    }
  }
  if (data.focusflow_taharat_state && typeof data.focusflow_taharat_state === "object") {
    if (Array.isArray(data.focusflow_taharat_state.history)) {
      count += data.focusflow_taharat_state.history.length;
    }
  }
  return count;
}

export function calculateEffectiveItemCount(data: any): number {
  if (!data || typeof data !== "object") return 0;
  let count = 0;
  const keys = [
    "focusflow_tasks",
    "focusflow_recurring_activities",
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
    "focusflow_going_up_evaluated_days",
    "focusflow_planner_presets",
  ];
  for (const key of keys) {
    if (Array.isArray(data[key])) {
      count += data[key].length;
    }
  }
  if (Array.isArray(data.focusflow_habits)) {
    count += data.focusflow_habits.filter((h: any) => !isUntouchedSystemHabit(h)).length;
  }
  if (Array.isArray(data.focusflow_planner)) {
    count += data.focusflow_planner.filter((e: any) => !isUntouchedPlannerTemplateRow(e)).length;
  } else if (data.focusflow_planner && typeof data.focusflow_planner === "object" && data.focusflow_planner.slots) {
    count += Object.keys(data.focusflow_planner.slots).length;
  }
  if (data.focusflow_taharat_state && typeof data.focusflow_taharat_state === "object") {
    if (Array.isArray(data.focusflow_taharat_state.history)) {
      count += data.focusflow_taharat_state.history.length;
    }
    if (Number(data.focusflow_taharat_state.updatedAt) > 0) {
      count += 1;
    }
  }
  return count;
}

// بررسی استثنای کاهش شدید یا صفر بودن اطلاعات دستگاه کلاینت خام
export function isLocalDrasticallyDepleted(localCount: number, serverCount: number, isLocalEmpty: boolean): boolean {
  if (serverCount === 0) return false;
  if (isLocalEmpty || localCount === 0) return true;
  if (serverCount >= 5 && localCount <= 2) return true;
  if (serverCount >= 10 && localCount < serverCount * 0.3) return true;
  return false;
}

function getEntityTimestamp(item: any): number {
  if (!item || typeof item !== "object") return 0;
  const candidates = [item.updated_at, item.updatedAt, item.created_at];
  for (const c of candidates) {
    const num = Number(c);
    if (Number.isFinite(num) && num > 0) return num;
  }
  return 0;
}

function mergeDeletedItemsMaps(
  localRaw: unknown,
  serverRaw: unknown,
  now: number,
  effectiveClearedAt: number = 0
): DeletedItemsMap {
  const combined: Record<string, DeletedItemRecord[]> = {};
  const addFrom = (src: unknown) => {
    if (!src || typeof src !== "object" || Array.isArray(src)) return;
    for (const [k, list] of Object.entries(src as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue;
      if (!combined[k]) combined[k] = [];
      for (const rec of list) {
        if (rec && typeof rec === "object") {
          combined[k].push(rec as DeletedItemRecord);
        }
      }
    }
  };
  addFrom(localRaw);
  addFrom(serverRaw);
  return pruneDeletedItems(combined, now, effectiveClearedAt);
}

function buildDeletedLookup(deletedMap: DeletedItemsMap): Map<string, Map<string, number>> {
  const result = new Map<string, Map<string, number>>();
  for (const [key, list] of Object.entries(deletedMap)) {
    const inner = new Map<string, number>();
    for (const item of list) {
      inner.set(item.id, Math.max(inner.get(item.id) || 0, item.deleted_at));
    }
    result.set(key, inner);
  }
  return result;
}

function mergeModuleMtimes(
  localRaw: unknown,
  serverRaw: unknown
): Record<string, number> {
  const merged: Record<string, number> = {};
  const apply = (src: unknown) => {
    if (!src || typeof src !== "object" || Array.isArray(src)) return;
    for (const [k, v] of Object.entries(src as Record<string, unknown>)) {
      const num = Number(v);
      if (Number.isFinite(num) && num > 0) {
        merged[k] = Math.max(merged[k] || 0, num);
      }
    }
  };
  apply(localRaw);
  apply(serverRaw);
  return merged;
}

function getModuleTimestamp(
  data: Record<string, any>,
  key: string
): number {
  const modMap = data._module_mtimes;
  if (modMap && typeof modMap === "object" && !Array.isArray(modMap)) {
    const modVal = Number(modMap[key]);
    if (Number.isFinite(modVal) && modVal > 0) return modVal;
  }
  const fallback = Number(data._last_modified);
  return Number.isFinite(fallback) && fallback > 0 ? fallback : 0;
}

function mergeEntityArrayById<T extends { id: string }>(
  key: string,
  localArrRaw: unknown,
  serverArrRaw: unknown,
  deletedLookup: Map<string, Map<string, number>>,
  localModTime: number,
  serverModTime: number
): T[] {
  const localArr = Array.isArray(localArrRaw) ? (localArrRaw as T[]) : [];
  const serverArr = Array.isArray(serverArrRaw) ? (serverArrRaw as T[]) : [];
  const deletedMap = deletedLookup.get(key) || new Map<string, number>();

  const localMap = new Map<string, T>();
  for (const item of localArr) {
    if (item && typeof item.id === "string" && item.id) {
      localMap.set(item.id, item);
    }
  }
  const serverMap = new Map<string, T>();
  for (const item of serverArr) {
    if (item && typeof item.id === "string" && item.id) {
      serverMap.set(item.id, item);
    }
  }

  const allIds: string[] = [];
  const seenIds = new Set<string>();
  for (const item of localArr) {
    if (item && typeof item.id === "string" && item.id && !seenIds.has(item.id)) {
      seenIds.add(item.id);
      allIds.push(item.id);
    }
  }
  for (const item of serverArr) {
    if (item && typeof item.id === "string" && item.id && !seenIds.has(item.id)) {
      seenIds.add(item.id);
      allIds.push(item.id);
    }
  }

  const merged: T[] = [];
  for (const id of allIds) {
    const l = localMap.get(id);
    const s = serverMap.get(id);
    const delTs = deletedMap.get(id) || 0;
    const lTs = l ? getEntityTimestamp(l) : 0;
    const sTs = s ? getEntityTimestamp(s) : 0;

    if (l && s) {
      const maxTs = Math.max(lTs, sTs);
      if (delTs > 0 && delTs >= maxTs) continue;
      if (lTs > sTs) {
        merged.push(l);
      } else if (sTs > lTs) {
        merged.push(s);
      } else {
        merged.push(localModTime >= serverModTime ? l : s);
      }
    } else if (l) {
      if (delTs > 0 && delTs >= lTs) continue;
      merged.push(l);
    } else if (s) {
      if (delTs > 0 && delTs >= sTs) continue;
      merged.push(s);
    }
  }

  return merged;
}

function mergeNotes(
  localArrRaw: unknown,
  serverArrRaw: unknown,
  deletedLookup: Map<string, Map<string, number>>,
  localModTime: number,
  serverModTime: number,
  now: number
): Note[] {
  const localArr = Array.isArray(localArrRaw) ? (localArrRaw as Note[]) : [];
  const serverArr = Array.isArray(serverArrRaw) ? (serverArrRaw as Note[]) : [];
  const deletedMap = deletedLookup.get("focusflow_notes") || new Map<string, number>();

  const localMap = new Map<string, Note>();
  for (const n of localArr) {
    if (n && typeof n.id === "string" && n.id) localMap.set(n.id, n);
  }
  const serverMap = new Map<string, Note>();
  for (const n of serverArr) {
    if (n && typeof n.id === "string" && n.id) serverMap.set(n.id, n);
  }

  const allIds = Array.from(new Set([...localMap.keys(), ...serverMap.keys()]));
  const merged: Note[] = [];

  for (const id of allIds) {
    const l = localMap.get(id);
    const s = serverMap.get(id);
    const delTs = deletedMap.get(id) || 0;
    const lTs = l ? Number(l.updated_at) || 0 : 0;
    const sTs = s ? Number(s.updated_at) || 0 : 0;

    if (l && s) {
      const maxTs = Math.max(lTs, sTs);
      if (delTs > 0 && delTs >= maxTs) continue;

      const pickLocal = lTs > sTs || (lTs === sTs && localModTime >= serverModTime);
      const winner = pickLocal ? l : s;
      const loser = pickLocal ? s : l;

      const combinedVersions: NoteVersion[] = [];
      const seenVersionIds = new Set<string>();
      const pushVersions = (list?: NoteVersion[]) => {
        if (!Array.isArray(list)) return;
        for (const v of list) {
          if (!v || typeof v.id !== "string" || seenVersionIds.has(v.id)) continue;
          seenVersionIds.add(v.id);
          combinedVersions.push(v);
        }
      };
      pushVersions(winner.history);
      pushVersions(loser.history);

      const lLedgerStr = JSON.stringify(Array.isArray(l.ledger_items) ? l.ledger_items : []);
      const sLedgerStr = JSON.stringify(Array.isArray(s.ledger_items) ? s.ledger_items : []);
      const loserLedgerStr = JSON.stringify(Array.isArray(loser.ledger_items) ? loser.ledger_items : []);

      const contentDiffers =
        (l.title || "") !== (s.title || "") ||
        (l.content || "") !== (s.content || "") ||
        (l.note_type || "text") !== (s.note_type || "text") ||
        lLedgerStr !== sLedgerStr;
      const loserHasData = Boolean(
        (loser.title || "").trim() ||
          (loser.content || "").trim() ||
          (Array.isArray(loser.ledger_items) && loser.ledger_items.length > 0)
      );

      if (contentDiffers && loserHasData) {
        const alreadyInHistory = combinedVersions.some(
          (v) =>
            (v.title || "") === (loser.title || "") &&
            (v.content || "") === (loser.content || "") &&
            (v.note_type || "text") === (loser.note_type || "text") &&
            JSON.stringify(Array.isArray(v.ledger_items) ? v.ledger_items : []) === loserLedgerStr
        );
        if (!alreadyInHistory) {
          const conflictSnapshot: NoteVersion = {
            id: `conflict_${loser.updated_at || now}_${Math.random().toString(36).slice(2, 7)}`,
            title: loser.title || "",
            content: loser.content || "",
            saved_at: Number(loser.updated_at) || now,
          };
          if (
            loser.note_type === "ledger" ||
            loser.note_type === "debt" ||
            (Array.isArray(loser.ledger_items) && loser.ledger_items.length > 0)
          ) {
            conflictSnapshot.note_type = loser.note_type || "text";
            conflictSnapshot.ledger_items = Array.isArray(loser.ledger_items)
              ? loser.ledger_items.map((item) => ({ ...item }))
              : [];
          }
          combinedVersions.push(conflictSnapshot);
        }
      }

      combinedVersions.sort((a, b) => (Number(b.saved_at) || 0) - (Number(a.saved_at) || 0));
      merged.push({
        ...winner,
        history: combinedVersions.slice(0, MAX_NOTE_HISTORY),
      });
    } else if (l) {
      if (delTs > 0 && delTs >= lTs) continue;
      merged.push(l);
    } else if (s) {
      if (delTs > 0 && delTs >= sTs) continue;
      merged.push(s);
    }
  }

  return merged;
}

function mergeHabits(
  localArrRaw: unknown,
  serverArrRaw: unknown,
  deletedLookup: Map<string, Map<string, number>>,
  localModTime: number,
  serverModTime: number
): Habit[] {
  const localArr = Array.isArray(localArrRaw) ? (localArrRaw as Habit[]) : [];
  const serverArr = Array.isArray(serverArrRaw) ? (serverArrRaw as Habit[]) : [];
  const deletedMap = deletedLookup.get("focusflow_habits") || new Map<string, number>();

  const localMap = new Map<string, Habit>();
  for (const h of localArr) {
    if (h && typeof h.id === "string" && h.id) localMap.set(h.id, h);
  }
  const serverMap = new Map<string, Habit>();
  for (const h of serverArr) {
    if (h && typeof h.id === "string" && h.id) serverMap.set(h.id, h);
  }

  const allIds = Array.from(new Set([...localMap.keys(), ...serverMap.keys()]));
  const merged: Habit[] = [];

  for (const id of allIds) {
    const l = localMap.get(id);
    const s = serverMap.get(id);
    const delTs = id === "system-habit-stay-in-study" ? 0 : deletedMap.get(id) || 0;
    const lTs = l ? Number(l.updated_at) || 0 : 0;
    const sTs = s ? Number(s.updated_at) || 0 : 0;

    if (l && s) {
      if (delTs > 0 && delTs >= Math.max(lTs, sTs)) continue;

      let base: Habit;
      if (isUntouchedSystemHabit(l) && !isUntouchedSystemHabit(s)) {
        base = s;
      } else if (!isUntouchedSystemHabit(l) && isUntouchedSystemHabit(s)) {
        base = l;
      } else {
        const pickLocal = lTs > sTs || (lTs === sTs && localModTime >= serverModTime);
        base = pickLocal ? l : s;
      }

      const lDates = new Set(Array.isArray(l.completed_dates) ? l.completed_dates : []);
      const sDates = new Set(Array.isArray(s.completed_dates) ? s.completed_dates : []);
      const lMtimes = l.date_mtimes && typeof l.date_mtimes === "object" ? l.date_mtimes : {};
      const sMtimes = s.date_mtimes && typeof s.date_mtimes === "object" ? s.date_mtimes : {};

      const allDates = new Set<string>([
        ...lDates,
        ...sDates,
        ...Object.keys(lMtimes),
        ...Object.keys(sMtimes),
      ]);

      const mergedDates: string[] = [];
      const mergedDateMtimes: Record<string, HabitDateMtime> = {};

      for (const dateStr of allDates) {
        const lm = lMtimes[dateStr];
        const sm = sMtimes[dateStr];

        if (lm && sm) {
          const winnerM = (Number(lm.updated_at) || 0) >= (Number(sm.updated_at) || 0) ? lm : sm;
          mergedDateMtimes[dateStr] = winnerM;
          if (winnerM.checked) mergedDates.push(dateStr);
        } else if (lm && !sm) {
          mergedDateMtimes[dateStr] = lm;
          if (lm.checked) mergedDates.push(dateStr);
        } else if (!lm && sm) {
          mergedDateMtimes[dateStr] = sm;
          if (sm.checked) mergedDates.push(dateStr);
        } else {
          if (lDates.has(dateStr) || sDates.has(dateStr)) {
            mergedDates.push(dateStr);
          }
        }
      }

      mergedDates.sort();
      const other = base === l ? s : l;
      const mergedHistoryMap = new Map<string, HabitScheduleHistoryEntry>();
      for (const entry of sanitizeScheduleHistory(other.schedule_history)) {
        mergedHistoryMap.set(entry.effective_from, entry);
      }
      for (const entry of sanitizeScheduleHistory(base.schedule_history)) {
        mergedHistoryMap.set(entry.effective_from, entry);
      }
      const mergedScheduleHistory = Array.from(mergedHistoryMap.values()).sort((a, b) =>
        a.effective_from.localeCompare(b.effective_from)
      );

      const maxUpdatedAt = Math.max(lTs, sTs);

      const nextHabit: Habit = {
        ...base,
        completed_dates: mergedDates,
      };
      if (mergedScheduleHistory.length > 0) {
        nextHabit.schedule_history = mergedScheduleHistory;
      }
      const { streakCount, lastCompletedDate } = calculateHabitStreak(mergedDates, nextHabit);
      nextHabit.streakCount = streakCount;
      nextHabit.lastCompletedDate = lastCompletedDate;
      if (Object.keys(mergedDateMtimes).length > 0) {
        nextHabit.date_mtimes = mergedDateMtimes;
      }
      if (maxUpdatedAt > 0) {
        nextHabit.updated_at = maxUpdatedAt;
      }
      merged.push(nextHabit);
    } else if (l) {
      if (delTs > 0 && delTs >= lTs) continue;
      merged.push(l);
    } else if (s) {
      if (delTs > 0 && delTs >= sTs) continue;
      merged.push(s);
    }
  }

  return merged;
}

function mergePlannerEntries(
  localRaw: unknown,
  serverRaw: unknown,
  deletedLookup: Map<string, Map<string, number>>,
  localModTime: number,
  serverModTime: number
): any {
  if (!Array.isArray(localRaw) && !Array.isArray(serverRaw)) {
    return localModTime >= serverModTime ? (localRaw ?? {}) : (serverRaw ?? {});
  }
  const localArr = Array.isArray(localRaw) ? (localRaw as PlannerEntry[]) : [];
  const serverArr = Array.isArray(serverRaw) ? (serverRaw as PlannerEntry[]) : [];

  const localByDate = new Map<string, PlannerEntry[]>();
  const serverByDate = new Map<string, PlannerEntry[]>();
  const allDates = new Set<string>();

  for (const e of localArr) {
    if (!e || !e.date) continue;
    allDates.add(e.date);
    if (!localByDate.has(e.date)) localByDate.set(e.date, []);
    localByDate.get(e.date)!.push(e);
  }
  for (const e of serverArr) {
    if (!e || !e.date) continue;
    allDates.add(e.date);
    if (!serverByDate.has(e.date)) serverByDate.set(e.date, []);
    serverByDate.get(e.date)!.push(e);
  }

  const deletedMap = deletedLookup.get("focusflow_planner") || new Map<string, number>();
  const result: PlannerEntry[] = [];

  for (const date of allDates) {
    const lDay = localByDate.get(date) || [];
    const sDay = serverByDate.get(date) || [];
    const lAllUntouched = lDay.length > 0 && lDay.every(isUntouchedPlannerTemplateRow);
    const sAllUntouched = sDay.length > 0 && sDay.every(isUntouchedPlannerTemplateRow);
    const lHasTouched = lDay.some((e) => !isUntouchedPlannerTemplateRow(e));
    const sHasTouched = sDay.some((e) => !isUntouchedPlannerTemplateRow(e));

    if (lAllUntouched && sHasTouched) {
      for (const s of sDay) {
        const delTs = deletedMap.get(s.id) || 0;
        const sTs = getEntityTimestamp(s);
        if (!(delTs > 0 && delTs >= sTs)) {
          result.push(s);
        }
      }
    } else if (sAllUntouched && lHasTouched) {
      for (const l of lDay) {
        const delTs = deletedMap.get(l.id) || 0;
        const lTs = getEntityTimestamp(l);
        if (!(delTs > 0 && delTs >= lTs)) {
          result.push(l);
        }
      }
    } else {
      const mergedDay = mergeEntityArrayById<PlannerEntry>(
        "focusflow_planner",
        lDay,
        sDay,
        deletedLookup,
        localModTime,
        serverModTime
      );
      result.push(...mergedDay);
    }
  }

  return result;
}

function mergePostponeState(localRaw: unknown, serverRaw: unknown): any {
  const currentMonthKey = getJalaliMonthKey();
  const l = normalizePostponeState(localRaw, currentMonthKey);
  const s = normalizePostponeState(serverRaw, currentMonthKey);

  const historyMap = new Map<string, any>();
  for (const entry of [...l.history, ...s.history]) {
    if (entry && entry.id && !historyMap.has(entry.id)) {
      historyMap.set(entry.id, entry);
    }
  }
  const mergedHistory = Array.from(historyMap.values()).sort(
    (a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0)
  );

  const rawLocalMonth =
    localRaw && typeof localRaw === "object" && typeof (localRaw as any).monthKey === "string"
      ? (localRaw as any).monthKey
      : l.monthKey;
  const rawServerMonth =
    serverRaw && typeof serverRaw === "object" && typeof (serverRaw as any).monthKey === "string"
      ? (serverRaw as any).monthKey
      : s.monthKey;

  let remainingTokens = Math.min(l.remainingTokens, s.remainingTokens);
  if (rawLocalMonth !== rawServerMonth) {
    remainingTokens = rawLocalMonth > rawServerMonth ? l.remainingTokens : s.remainingTokens;
  }

  const dates = [l.lastPostponeDate, s.lastPostponeDate, mergedHistory[0]?.date].filter(
    (d): d is string => typeof d === "string" && d.length > 0
  );
  dates.sort();
  const lastPostponeDate = dates.length > 0 ? dates[dates.length - 1] : null;

  return {
    monthKey: currentMonthKey,
    remainingTokens,
    lastPostponeDate,
    history: mergedHistory,
  };
}

export function buildMergedDatabase(
  localData: Record<string, any>,
  serverData: Record<string, any>,
  now: number = Date.now()
): Record<string, any> {
  const safeLocal = localData && typeof localData === "object" ? localData : {};
  const safeServer = serverData && typeof serverData === "object" ? serverData : {};

  const effectiveClearedAt = Math.max(
    Number(safeLocal["_deleted_items_cleared_at"]) || 0,
    Number(safeServer["_deleted_items_cleared_at"]) || 0
  );
  const mergedDeleted = mergeDeletedItemsMaps(
    safeLocal[DELETED_ITEMS_KEY],
    safeServer[DELETED_ITEMS_KEY],
    now,
    effectiveClearedAt
  );
  const deletedLookup = buildDeletedLookup(mergedDeleted);
  const mergedModuleMtimes = mergeModuleMtimes(
    safeLocal._module_mtimes,
    safeServer._module_mtimes
  );

  const merged: Record<string, any> = {};

  for (const key of GENERAL_ENTITY_ARRAY_KEYS) {
    merged[key] = mergeEntityArrayById<any>(
      key,
      safeLocal[key],
      safeServer[key],
      deletedLookup,
      getModuleTimestamp(safeLocal, key),
      getModuleTimestamp(safeServer, key)
    );
  }

  merged["focusflow_notes"] = mergeNotes(
    safeLocal["focusflow_notes"],
    safeServer["focusflow_notes"],
    deletedLookup,
    getModuleTimestamp(safeLocal, "focusflow_notes"),
    getModuleTimestamp(safeServer, "focusflow_notes"),
    now
  );

  merged["focusflow_habits"] = mergeHabits(
    safeLocal["focusflow_habits"],
    safeServer["focusflow_habits"],
    deletedLookup,
    getModuleTimestamp(safeLocal, "focusflow_habits"),
    getModuleTimestamp(safeServer, "focusflow_habits")
  );

  merged["focusflow_planner"] = mergePlannerEntries(
    safeLocal["focusflow_planner"],
    safeServer["focusflow_planner"],
    deletedLookup,
    getModuleTimestamp(safeLocal, "focusflow_planner"),
    getModuleTimestamp(safeServer, "focusflow_planner")
  );

  merged["focusflow_taharat_state"] = mergeTaharatStates(
    safeLocal["focusflow_taharat_state"],
    safeServer["focusflow_taharat_state"]
  );

  const localGoingUpDays = Array.isArray(safeLocal["focusflow_going_up_evaluated_days"])
    ? safeLocal["focusflow_going_up_evaluated_days"]
    : [];
  const serverGoingUpDays = Array.isArray(safeServer["focusflow_going_up_evaluated_days"])
    ? safeServer["focusflow_going_up_evaluated_days"]
    : [];
  merged["focusflow_going_up_evaluated_days"] = Array.from(
    new Set([...localGoingUpDays, ...serverGoingUpDays])
  );

  merged["focusflow_postpone_state"] = mergePostponeState(
    safeLocal["focusflow_postpone_state"],
    safeServer["focusflow_postpone_state"]
  );

  for (const key of OBJECT_SETTINGS_KEYS) {
    const lObj =
      safeLocal[key] && typeof safeLocal[key] === "object" && !Array.isArray(safeLocal[key])
        ? safeLocal[key]
        : {};
    const sObj =
      safeServer[key] && typeof safeServer[key] === "object" && !Array.isArray(safeServer[key])
        ? safeServer[key]
        : {};
    const lEmpty = Object.keys(lObj).length === 0;
    const sEmpty = Object.keys(sObj).length === 0;
    if (lEmpty && !sEmpty) {
      merged[key] = sObj;
    } else if (!lEmpty && sEmpty) {
      merged[key] = lObj;
    } else {
      const lMod = getModuleTimestamp(safeLocal, key);
      const sMod = getModuleTimestamp(safeServer, key);
      merged[key] = sMod > lMod ? { ...lObj, ...sObj } : { ...sObj, ...lObj };
    }
  }

  for (const key of ["focusflow_custom_audio_sounds", "focusflow_custom_applied_dates"] as const) {
    const lObj =
      safeLocal[key] && typeof safeLocal[key] === "object" && !Array.isArray(safeLocal[key])
        ? safeLocal[key]
        : {};
    const sObj =
      safeServer[key] && typeof safeServer[key] === "object" && !Array.isArray(safeServer[key])
        ? safeServer[key]
        : {};
    const lMod = getModuleTimestamp(safeLocal, key);
    const sMod = getModuleTimestamp(safeServer, key);
    merged[key] = sMod > lMod ? { ...lObj, ...sObj } : { ...sObj, ...lObj };
  }

  for (const key of SCALAR_SETTINGS_KEYS) {
    const lVal = safeLocal[key];
    const sVal = safeServer[key];
    const lMod = getModuleTimestamp(safeLocal, key);
    const sMod = getModuleTimestamp(safeServer, key);
    if (sMod > lMod && sVal !== undefined) {
      merged[key] = sVal;
    } else if (lVal !== undefined) {
      merged[key] = lVal;
    } else if (sVal !== undefined) {
      merged[key] = sVal;
    }
  }

  merged["focusflow_last_intro_time"] = pickNewestIntroTimestamp(
    safeLocal["focusflow_last_intro_time"],
    safeServer["focusflow_last_intro_time"]
  );

  const lTimerMod = getModuleTimestamp(safeLocal, "focusflow_active_planner_timer");
  const sTimerMod = getModuleTimestamp(safeServer, "focusflow_active_planner_timer");
  if (sTimerMod > lTimerMod) {
    merged["focusflow_active_planner_timer"] =
      safeServer["focusflow_active_planner_timer"] ?? null;
  } else if ("focusflow_active_planner_timer" in safeLocal) {
    merged["focusflow_active_planner_timer"] =
      safeLocal["focusflow_active_planner_timer"] ?? null;
  } else {
    merged["focusflow_active_planner_timer"] =
      safeServer["focusflow_active_planner_timer"] ?? null;
  }

  merged[DELETED_ITEMS_KEY] = mergedDeleted;
  if (effectiveClearedAt > 0) {
    merged["_deleted_items_cleared_at"] = effectiveClearedAt;
  }
  merged["_module_mtimes"] = mergedModuleMtimes;

  const maxForceRestoreAt = Math.max(
    Number(safeLocal._force_restore_at) || 0,
    Number(safeServer._force_restore_at) || 0
  );
  if (maxForceRestoreAt > 0) {
    merged["_force_restore_at"] = maxForceRestoreAt;
  }

  merged["_last_modified"] = Math.max(
    Number(safeLocal._last_modified) || 0,
    Number(safeServer._last_modified) || 0,
    now
  );

  return merged;
}

function normalizePlannerSlotForCompare(s: any, idx: number): any {
  if (!s || typeof s !== "object") return s;
  return {
    ...s,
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
    order: s.order !== undefined ? Number(s.order) || 0 : idx,
  };
}

function normalizePlannerRecordForCompare(e: any): any {
  if (!e || typeof e !== "object") return e;
  return {
    ...e,
    date: e.date || "",
    time_slot: e.time_slot || "",
    is_checked: Boolean(e.is_checked),
    plan_main: e.plan_main || "",
    plan_extra: e.plan_extra || "",
    plan_side: e.plan_side || "",
    plan_rest: e.plan_rest || "",
    plan_music: e.plan_music || "",
    actual_main: e.actual_main || "",
    actual_extra: e.actual_extra || "",
    actual_side: e.actual_side || "",
    actual_rest: e.actual_rest || "",
    actual_music: e.actual_music || "",
    subject: e.subject || "",
    created_date: e.created_date || "",
    order: Number(e.order) || 0,
    task_id: e.task_id ?? null,
    habit_id: e.habit_id ?? null,
    custom_threshold: e.custom_threshold ?? null,
    timer_started_at: e.timer_started_at ?? null,
    elapsed_seconds: Number(e.elapsed_seconds) || 0,
  };
}

function canonicalizeForCompare(val: any): any {
  if (Array.isArray(val)) {
    return val.map(canonicalizeForCompare);
  }
  if (val && typeof val === "object") {
    const sorted: Record<string, any> = {};
    for (const key of Object.keys(val).sort()) {
      const v = val[key];
      if (v !== undefined) {
        sorted[key] = canonicalizeForCompare(v);
      }
    }
    return sorted;
  }
  return val;
}

function prepareDatabaseForCompare(db: Record<string, any>): any {
  const copy: Record<string, any> = { ...db };
  delete copy._last_modified;
  delete copy._module_mtimes;
  if (Array.isArray(copy.focusflow_planner)) {
    copy.focusflow_planner = copy.focusflow_planner.map(normalizePlannerRecordForCompare);
  }
  if (Array.isArray(copy.focusflow_planner_presets)) {
    copy.focusflow_planner_presets = copy.focusflow_planner_presets.map((p: any) =>
      p && typeof p === "object" && Array.isArray(p.slots)
        ? { ...p, slots: p.slots.map(normalizePlannerSlotForCompare) }
        : p
    );
  }
  return canonicalizeForCompare(copy);
}

function areDatabasesEquivalent(a: any, b: any): boolean {
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  return JSON.stringify(prepareDatabaseForCompare(a)) === JSON.stringify(prepareDatabaseForCompare(b));
}

// تعریف انواع وضعیت هماهنگی
export type SyncStatus = "connected" | "syncing" | "offline" | "idle";

// رویداد هماهنگی سراسری کلاینت برای مطلع ساختن کامپوننت‌های فرانت‌اند
export const SYNC_EVENT = "focusflow-db-synced";
export const SYNC_STATUS_EVENT = "focusflow-sync-status-changed";

class SyncManager {
  private lastSyncedMtime: number = 0;
  private isPushing: boolean = false;
  private isApplyingServerData: boolean = false;
  private isManualOverrideInProgress: boolean = false;
  private isReconciling: boolean = false;
  private pendingPushTimeout: NodeJS.Timeout | null = null;
  private pollIntervalId: NodeJS.Timeout | null = null;
  private currentStatus: SyncStatus = "idle";
  private hasUnsavedLocalChanges: boolean = false;
  private initialSyncSettled: boolean = false;
  private initialSyncWaiters: Array<() => void> = [];
  private editingLocks: Set<string> = new Set();

  constructor() {
    if (typeof window !== "undefined") {
      // لود کردن آخرین مهر زمانی هماهنگ شده از localStorage
      const cachedTime = localStorage.getItem("focusflow_last_synced_mtime");
      if (cachedTime) {
        this.lastSyncedMtime = parseFloat(cachedTime);
      }

      // لود وضعیت ماندگار تغییرات ارسال نشده از قبل
      const cachedHasUnsaved = localStorage.getItem(HAS_UNPUSHED_CHANGES_KEY);
      if (cachedHasUnsaved === "true") {
        this.hasUnsavedLocalChanges = true;
      }

      // شنود تغییرات دیتابیس محلی برای ارسال به سرور (از مسیر Pull-Before-Push)
      window.addEventListener("focusflow-data-changed", (e: any) => {
        if (this.isApplyingServerData || e?.detail?.key === "database_import") {
          return;
        }
        if (e?.detail?.key) {
          recordModuleModified(e.detail.key);
        }
        this.hasUnsavedLocalChanges = true;
        localStorage.setItem(HAS_UNPUSHED_CHANGES_KEY, "true");
        offlineQueue.enqueue("DATA_UPDATE", "تغییرات دیتابیس محلی").catch(() => {});
        this.setStatus("syncing");
        this.schedulePush();
        LocalSnapshotService.notifyDataChanged();
      });

      // ارسال فوری تغییرات تایمر زنده (استارت/استپ)
      window.addEventListener("focusflow-planner-timer-change", () => {
        if (this.isApplyingServerData) {
          return;
        }
        recordModuleModified("focusflow_active_planner_timer");
        this.hasUnsavedLocalChanges = true;
        localStorage.setItem(HAS_UNPUSHED_CHANGES_KEY, "true");
        offlineQueue.enqueue("TIMER_UPDATE", "تغییر وضعیت تایمر پلنر").catch(() => {});
        this.triggerImmediatePush();
        LocalSnapshotService.notifyDataChanged();
      });

      // هماهنگ‌سازی بین تب‌های همزمان یک مرورگر
      window.addEventListener("storage", (e: StorageEvent) => {
        if (!e.key || e.key.startsWith("focusflow_") || e.key === "focusflow-theme") {
          const cachedMtime = localStorage.getItem("focusflow_last_synced_mtime");
          if (cachedMtime) {
            const parsedMtime = parseFloat(cachedMtime);
            if (!isNaN(parsedMtime) && parsedMtime > 0) {
              this.lastSyncedMtime = parsedMtime;
            }
          }
          this.hasUnsavedLocalChanges = localStorage.getItem(HAS_UNPUSHED_CHANGES_KEY) === "true";
          window.dispatchEvent(new CustomEvent(SYNC_EVENT));
        }
      });

      // هماهنگ‌سازی هنگام فعال شدن تب یا اتصال مجدد اینترنت
      const handleReconnection = () => {
        this.reconcileWithServer();
      };

      const scheduleBackgroundFlush = () => {
        queueMicrotask(() => {
          this.flushPendingOnBackground();
        });
      };

      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") {
          handleReconnection();
        } else if (document.visibilityState === "hidden") {
          scheduleBackgroundFlush();
        }
      });
      window.addEventListener("pagehide", scheduleBackgroundFlush);
      window.addEventListener("beforeunload", scheduleBackgroundFlush);
      window.addEventListener("focus", handleReconnection);
      window.addEventListener("online", handleReconnection);

      // شروع همگام‌سازی دوره‌ای و خودکار در پس‌زمینه
      this.startPolling();

      // سیستم بکاپ محلی خودکار پایدار در پس‌زمینه
      setTimeout(() => {
        LocalSnapshotService.createSnapshot().catch(() => {});
      }, 5000);

      setInterval(() => {
        LocalSnapshotService.createSnapshot().catch(() => {});
      }, 15 * 60 * 1000);
    }
  }

  // تغییر وضعیت اتصال و اطلاع‌رسانی به کامپوننت‌ها
  private setStatus(status: SyncStatus) {
    if (this.currentStatus !== status) {
      this.currentStatus = status;
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(SYNC_STATUS_EVENT, { detail: status }));
      }
    }
  }

  public getStatus(): SyncStatus {
    return this.currentStatus;
  }

  public hasUnsavedChanges(): boolean {
    return this.hasUnsavedLocalChanges;
  }

  public setEditingLock(source: string, locked: boolean): void {
    if (locked) {
      this.editingLocks.add(source);
    } else {
      this.editingLocks.delete(source);
    }
  }

  public isEditingLocked(): boolean {
    return this.editingLocks.size > 0;
  }

  private resolveInitialSync() {
    if (this.initialSyncSettled) return;
    this.initialSyncSettled = true;
    const waiters = this.initialSyncWaiters.splice(0);
    waiters.forEach((resolve) => resolve());
  }

  public waitForInitialSync(timeoutMs: number = 1000): Promise<void> {
    if (this.initialSyncSettled) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, timeoutMs);
      this.initialSyncWaiters.push(finish);
    });
  }

  // ذخیره فوری هنگام بستن تب / رفتن به پس‌زمینه با keepalive
  private flushPendingOnBackground() {
    if (this.isApplyingServerData || this.isManualOverrideInProgress || this.isEditingLocked()) {
      return;
    }
    if (!this.hasUnsavedLocalChanges && !this.pendingPushTimeout) {
      return;
    }
    if (this.pendingPushTimeout) {
      clearTimeout(this.pendingPushTimeout);
      this.pendingPushTimeout = null;
    }

    this.hasUnsavedLocalChanges = true;
    localStorage.setItem(HAS_UNPUSHED_CHANGES_KEY, "true");

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      this.setStatus("offline");
      return;
    }

    try {
      const dataStr = exportDatabase();
      const parsedData = JSON.parse(dataStr);
      const isForcePending = localStorage.getItem(FORCE_PUSH_PENDING_KEY) === "true";
      if (isEffectivelyEmptyForSync(parsedData) && !isForcePending) {
        return;
      }

      const pushMtime = getLocalModifiedTime() || Date.now();
      parsedData._last_modified = pushMtime;
      const bodyStr = JSON.stringify({ data: parsedData });

      if (bodyStr.length < KEEPALIVE_MAX_BYTES) {
        const endpoint = isForcePending ? "/api/db?force=true" : "/api/db";
        fetch(apiUrl(endpoint), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: bodyStr,
          keepalive: true,
          cache: "no-store",
        })
          .then(async (res) => {
            if (!res.ok) return;
            const resBody = await res.json().catch(() => null);
            if (resBody?.success) {
              const latestMtime = getLocalModifiedTime() || 0;
              if (latestMtime <= pushMtime) {
                const updatedTime = Number(resBody.lastUpdated) || pushMtime;
                this.lastSyncedMtime = updatedTime;
                localStorage.setItem("focusflow_last_synced_mtime", updatedTime.toString());
                localStorage.setItem("focusflow_local_mtime", updatedTime.toString());
                this.hasUnsavedLocalChanges = false;
                localStorage.removeItem(HAS_UNPUSHED_CHANGES_KEY);
                localStorage.removeItem(FORCE_PUSH_PENDING_KEY);
                offlineQueue.clearQueue().catch(() => {});
                this.setStatus("connected");
              }
            }
          })
          .catch(() => {});
      } else {
        this.reconcileWithServer().catch(() => {});
      }
    } catch {}
  }

  // ارسال فوری اطلاعات به سرور از طریق Pull-Before-Push
  public triggerImmediatePush() {
    if (this.pendingPushTimeout) {
      clearTimeout(this.pendingPushTimeout);
      this.pendingPushTimeout = null;
    }
    this.hasUnsavedLocalChanges = true;
    localStorage.setItem(HAS_UNPUSHED_CHANGES_KEY, "true");
    this.reconcileWithServer();
  }

  // زمان‌بندی هماهنگ‌سازی بهینه پس از تغییر محلی (همیشه Pull-Before-Push)
  private schedulePush() {
    if (this.pendingPushTimeout) {
      clearTimeout(this.pendingPushTimeout);
    }

    this.pendingPushTimeout = setTimeout(async () => {
      this.pendingPushTimeout = null;
      await this.reconcileWithServer();
    }, 500);
  }

  // متد اصلی اعمال دیتای سرور روی لوکال با ایمنی کامل و بدون تاخیر نقطه کور
  private applyServerToLocal(serverData: any, serverMtime: number, forceOverride: boolean = false): boolean {
    if (this.isManualOverrideInProgress || this.isEditingLocked() || localStorage.getItem(FORCE_PUSH_PENDING_KEY) === "true") {
      return false;
    }
    this.isApplyingServerData = true;
    try {
      const serverStr = JSON.stringify(serverData);
      const success = importDatabase(serverStr, forceOverride);
      if (success) {
        this.lastSyncedMtime = serverMtime;
        localStorage.setItem("focusflow_last_synced_mtime", serverMtime.toString());
        localStorage.setItem("focusflow_local_mtime", serverMtime.toString());
        this.hasUnsavedLocalChanges = false;
        localStorage.removeItem(HAS_UNPUSHED_CHANGES_KEY);
        offlineQueue.clearQueue().catch(() => {});
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent(SYNC_EVENT));
        }
        this.setStatus("connected");
        return true;
      }
      return false;
    } finally {
      this.isApplyingServerData = false;
    }
  }

  // اعمال دیتای ادغام‌شده روی لوکال بدون پاک کردن فلگ پوش (تا در گام بعد به سرور فرستاده شود)
  private applyMergedToLocal(mergedData: Record<string, any>): boolean {
    if (this.isManualOverrideInProgress || this.isEditingLocked()) {
      return false;
    }
    this.isApplyingServerData = true;
    try {
      const success = importDatabase(JSON.stringify(mergedData), false);
      if (success && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(SYNC_EVENT));
      }
      return success;
    } finally {
      this.isApplyingServerData = false;
    }
  }

  // ارسال مستقیم محموله تاییدشده یا ادغام‌شده به سرور
  private async sendPayloadToServer(parsedData: Record<string, any>, force: boolean = false): Promise<boolean> {
    if (this.isPushing || this.isApplyingServerData) return false;

    const isIntentionalEmptyOverride = force && localStorage.getItem(FORCE_PUSH_PENDING_KEY) === "true";
    if (isEffectivelyEmptyForSync(parsedData) && !isIntentionalEmptyOverride) {
      return false;
    }

    this.isPushing = true;
    this.setStatus("syncing");

    try {
      const pushStartLocalMtime = getLocalModifiedTime() || Date.now();
      parsedData._last_modified = Math.max(Number(parsedData._last_modified) || 0, pushStartLocalMtime);

      const endpoint = force ? "/api/db?force=true" : "/api/db";
      const response = await fetch(apiUrl(endpoint), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        cache: "no-store",
        body: JSON.stringify({ data: parsedData }),
      });

      if (response.ok) {
        const resBody = await response.json();
        if (resBody.success) {
          const latestLocalMtime = getLocalModifiedTime() || 0;
          if (latestLocalMtime > pushStartLocalMtime) {
            this.hasUnsavedLocalChanges = true;
            localStorage.setItem(HAS_UNPUSHED_CHANGES_KEY, "true");
            this.schedulePush();
            return true;
          }
          const updatedTime = Number(resBody.lastUpdated) || pushStartLocalMtime;
          this.lastSyncedMtime = updatedTime;
          localStorage.setItem("focusflow_last_synced_mtime", updatedTime.toString());
          localStorage.setItem("focusflow_local_mtime", updatedTime.toString());
          this.hasUnsavedLocalChanges = false;
          localStorage.removeItem(HAS_UNPUSHED_CHANGES_KEY);
          localStorage.removeItem(FORCE_PUSH_PENDING_KEY);
          offlineQueue.clearQueue().catch(() => {});
          this.setStatus("connected");
          return true;
        }
      } else if (response.status === 409) {
        const errBody = await response.json().catch(() => ({}));
        if (errBody.error === "SERVER_HAS_DATA_PROTECTION") {
          console.warn("Sync: Server blocked empty push because it holds valid database.");
          this.lastSyncedMtime = 0;
          this.hasUnsavedLocalChanges = false;
          localStorage.removeItem(HAS_UNPUSHED_CHANGES_KEY);
        }
      } else {
        this.setStatus("offline");
      }
    } catch (err) {
      console.warn("Sync: Network is offline, keeping changes saved locally on device...", err);
      this.setStatus("offline");
    } finally {
      this.isPushing = false;
    }
    return false;
  }

  // متد عمومی پوش: طبق قانون طلایی، بدون FORCE_PUSH_PENDING_KEY ابتدا از سرور می‌خواند و ادغام می‌کند
  public async pushLocalToServer(force: boolean = false): Promise<boolean> {
    if (this.isPushing || this.isApplyingServerData) return false;

    const isForceOverride = force && localStorage.getItem(FORCE_PUSH_PENDING_KEY) === "true";
    if (!isForceOverride) {
      return await this.reconcileWithServer();
    }

    const dataStr = exportDatabase();
    const parsedData = JSON.parse(dataStr);
    return await this.sendPayloadToServer(parsedData, true);
  }

  // هماهنگ‌سازی دستی فوری
  public async forceSync(): Promise<boolean> {
    this.setStatus("syncing");
    return await this.reconcileWithServer();
  }

  private async waitForIdleSync(timeoutMs: number = 3000): Promise<void> {
    const start = Date.now();
    while ((this.isReconciling || this.isPushing) && Date.now() - start < timeoutMs) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  // پاکسازی تاریخچه رکوردهای حذف‌شده (Tombstones) و همگام‌سازی فوری با سرور
  public async clearDeletedHistoryAndSync(): Promise<{ ok: boolean; offline: boolean }> {
    if (this.pendingPushTimeout) {
      clearTimeout(this.pendingPushTimeout);
      this.pendingPushTimeout = null;
    }

    await this.waitForIdleSync();

    // ۱. ابتدا یک همگامسازی عادی انجام می‌دهیم تا آخرین داده‌های دستگاه و سرور یکسان شوند
    const preSyncOk = await this.reconcileWithServer();

    // ۲. ثبت مهر زمانی پاکسازی و حذف تامباستون‌های محلی
    clearDeletedItemsHistory();
    this.hasUnsavedLocalChanges = true;
    localStorage.setItem(HAS_UNPUSHED_CHANGES_KEY, "true");
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(SYNC_EVENT));
    }

    if (!preSyncOk && typeof navigator !== "undefined" && navigator.onLine === false) {
      this.setStatus("offline");
      return { ok: false, offline: true };
    }

    await this.waitForIdleSync();

    // ۳. همگامسازی فوری با سرور تا لیست focusflow_deleted_items روی سرور نیز صفر شود
    const synced = await this.reconcileWithServer();
    if (synced) {
      const postData = JSON.parse(exportDatabase());
      if (preSyncOk && isEffectivelyEmptyForSync(postData)) {
        try {
          const res = await fetch(apiUrl("/api/db?force=true"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            cache: "no-store",
            body: JSON.stringify({ data: postData }),
          });
          if (res.ok) {
            const resBody = await res.json().catch(() => null);
            if (resBody?.success) {
              const updatedTime = Number(resBody.lastUpdated) || Number(postData._last_modified) || Date.now();
              this.lastSyncedMtime = updatedTime;
              localStorage.setItem("focusflow_last_synced_mtime", updatedTime.toString());
              localStorage.setItem("focusflow_local_mtime", updatedTime.toString());
              this.hasUnsavedLocalChanges = false;
              localStorage.removeItem(HAS_UNPUSHED_CHANGES_KEY);
              offlineQueue.clearQueue().catch(() => {});
              this.setStatus("connected");
            }
          }
        } catch {
          this.setStatus("offline");
          return { ok: false, offline: true };
        }
      }
      return { ok: true, offline: false };
    }

    return { ok: false, offline: this.currentStatus === "offline" };
  }

  // اعمال اجباری فایل اطلاعات به حافظه محلی و سرور (بازیابی بکاپ دستی یا اسنپ‌شات)
  public async applyManualDatabaseOverride(jsonString: string): Promise<boolean> {
    if (this.pendingPushTimeout) {
      clearTimeout(this.pendingPushTimeout);
      this.pendingPushTimeout = null;
    }

    this.isManualOverrideInProgress = true;
    this.setStatus("syncing");

    try {
      const prevLocalMtime = getLocalModifiedTime() || 0;
      const now = Math.max(Date.now(), prevLocalMtime + 1, this.lastSyncedMtime + 1);

      const success = importDatabase(jsonString, true);
      if (!success) {
        this.setStatus(this.currentStatus);
        return false;
      }

      localStorage.setItem("focusflow_local_mtime", now.toString());
      localStorage.setItem(HAS_UNPUSHED_CHANGES_KEY, "true");
      localStorage.setItem(FORCE_PUSH_PENDING_KEY, "true");
      this.hasUnsavedLocalChanges = true;

      const dataStr = exportDatabase();
      const parsedData = JSON.parse(dataStr);
      parsedData._last_modified = now;

      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("focusflow-data-changed", { detail: { key: "database_import" } }));
        window.dispatchEvent(new CustomEvent("focusflow-db-synced"));
      }

      try {
        await LocalSnapshotService.createSnapshot(true);
      } catch (e) {
        console.warn("Failed to create snapshot during manual override:", e);
      }

      try {
        const response = await fetch(apiUrl("/api/db?force=true"), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          cache: "no-store",
          body: JSON.stringify({ data: parsedData }),
        });

        if (response.ok) {
          const resBody = await response.json();
          if (resBody.success) {
            const updatedTime = Math.max(Number(resBody.lastUpdated) || now, now);
            this.lastSyncedMtime = updatedTime;
            localStorage.setItem("focusflow_last_synced_mtime", updatedTime.toString());
            localStorage.setItem("focusflow_local_mtime", updatedTime.toString());
            this.hasUnsavedLocalChanges = false;
            localStorage.removeItem(HAS_UNPUSHED_CHANGES_KEY);
            localStorage.removeItem(FORCE_PUSH_PENDING_KEY);
            offlineQueue.clearQueue().catch(() => {});
            this.setStatus("connected");
          } else {
            this.setStatus("offline");
          }
        } else {
          this.setStatus("offline");
        }
      } catch (err) {
        console.warn("Sync: Server unreachable during manual override, local storage forcefully updated.", err);
        this.hasUnsavedLocalChanges = true;
        localStorage.setItem(HAS_UNPUSHED_CHANGES_KEY, "true");
        localStorage.setItem(FORCE_PUSH_PENDING_KEY, "true");
        this.setStatus("offline");
      }

      return true;
    } finally {
      this.isManualOverrideInProgress = false;
    }
  }

  // پاک کردن دیتابیس محلی و ارسال دیتابیس خالی به سرور جهت ریست همه دستگاه‌ها به صورت هماهنگ
  public async clearDatabaseAndSync() {
    this.setStatus("syncing");
    if (this.pollIntervalId) {
      clearInterval(this.pollIntervalId);
    }

    localStorage.clear();
    this.lastSyncedMtime = 0;
    this.hasUnsavedLocalChanges = false;
    localStorage.removeItem(HAS_UNPUSHED_CHANGES_KEY);
    localStorage.removeItem(FORCE_PUSH_PENDING_KEY);
    offlineQueue.clearQueue().catch(() => {});

    try {
      const response = await fetch(apiUrl("/api/db?reset=true"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ data: {} }),
      });

      if (response.ok) {
        const resBody = await response.json();
        this.lastSyncedMtime = resBody.lastUpdated || Date.now();
        localStorage.setItem("focusflow_last_synced_mtime", this.lastSyncedMtime.toString());
      }
    } catch (err) {
      console.error("Failed to clear database on the server:", err);
    }

    window.location.reload();
  }

  // متد دریافت اطلاعات از فایل دیتابیس سرور (Pull)
  public async pullFromServer(_force: boolean = false): Promise<boolean> {
    if (this.isPushing) return false;
    return await this.reconcileWithServer();
  }

  /**
   * هماهنگ‌سازی دوطرفه Local-First + Item-by-Item Smart Merge:
   * ۱. دستگاه خام / صفحه ناشناس (Incognito / APK صفر) هرگز پوش نمی‌کند و کل دیتا را از سرور می‌گیرد.
   * ۲. دستگاه باسابقه یا دارای تغییرات آفلاین (حتی پس از ۱ ماه نت ملی) وارد ادغام رکوردبه‌رکورد می‌شود.
   * ۳. در صورت ریستور بکاپ ۳ ساعته سرور (_force_restore_at جدیدتر)، کلاینت اسنپ‌شات محلی گرفته و بکاپ سرور را اعمال می‌کند.
   */
  public async reconcileWithServer(): Promise<boolean> {
    if (
      this.isPushing ||
      this.isApplyingServerData ||
      this.isManualOverrideInProgress ||
      this.isReconciling ||
      this.isEditingLocked()
    ) {
      return false;
    }

    this.isReconciling = true;
    try {
      if (localStorage.getItem(FORCE_PUSH_PENDING_KEY) === "true") {
        const dataStr = exportDatabase();
        const parsedData = JSON.parse(dataStr);
        return await this.sendPayloadToServer(parsedData, true);
      }

      const response = await fetch(apiUrl(`/api/db?t=${Date.now()}`), { cache: "no-store" });
      if (!response.ok) {
        this.setStatus("offline");
        return false;
      }

      if (
        this.isManualOverrideInProgress ||
        this.isEditingLocked() ||
        localStorage.getItem(FORCE_PUSH_PENDING_KEY) === "true"
      ) {
        return false;
      }

      const resBody = await response.json();
      const serverData = resBody.data || {};
      const serverMtime = Number(resBody.lastUpdated || (serverData && serverData._last_modified)) || 0;

      const localDataStr = exportDatabase();
      const localData = JSON.parse(localDataStr);
      const localMtime = getLocalModifiedTime() || Number(localData._last_modified) || 0;

      const isLocalEffectivelyEmpty = isEffectivelyEmptyForSync(localData);
      const isServerEmpty = isDatabaseEmpty(serverData) && isEffectivelyEmptyForSync(serverData);

      // ۱. بررسی ریستور اجباری بکاپ ۳ ساعته سرور (_force_restore_at)
      const serverForceRestoreAt = Number(serverData._force_restore_at) || 0;
      const localForceRestoreAt =
        Number(localStorage.getItem(FORCE_RESTORE_AT_KEY)) ||
        Number(localData._force_restore_at) ||
        0;
      if (serverForceRestoreAt > localForceRestoreAt && !isServerEmpty) {
        await LocalSnapshotService.createSnapshot(true).catch(() => {});
        return this.applyServerToLocal(serverData, serverMtime, true);
      }

      // ۲. اگر سرور کاملاً خالی است و کلاینت داده واقعی دارد، اطلاعات کلاینت به سرور ارسال می‌شود
      if (isServerEmpty) {
        if (!isLocalEffectivelyEmpty || (this.hasUnsavedLocalChanges && !isDatabaseEmpty(localData))) {
          return await this.sendPayloadToServer(localData, true);
        }
        this.setStatus("connected");
        return true;
      }

      // ۳. قانون صفحه ناشناس / APK صفر:
      // اگر دستگاه کاملاً خام است و هیچ تغییر ذخیره‌نشده‌ای ندارد، هرگز پوش نکند و از سرور دانلود کند
      if (isLocalEffectivelyEmpty && !this.hasUnsavedLocalChanges) {
        return this.applyServerToLocal(serverData, serverMtime);
      }

      // ۴. محافظت ۳۰٪ فقط برای دستگاه خام بدون سابقه سینک و بدون تغییرات ذخیره‌نشده
      const effectiveLocalCount = calculateEffectiveItemCount(localData);
      const effectiveServerCount = calculateEffectiveItemCount(serverData);
      if (
        this.lastSyncedMtime === 0 &&
        !this.hasUnsavedLocalChanges &&
        isLocalDrasticallyDepleted(effectiveLocalCount, effectiveServerCount, isLocalEffectivelyEmpty)
      ) {
        console.warn(
          `Sync: Fresh local device depleted (${effectiveLocalCount} vs server ${effectiveServerCount}). Restoring from server...`
        );
        return this.applyServerToLocal(serverData, serverMtime);
      }

      // ۵. اگر محتوا از نظر منطقی یکسان است، نیازی به Merge یا Push نیست
      if (areDatabasesEquivalent(localData, serverData)) {
        const maxTime = Math.max(serverMtime, localMtime, this.lastSyncedMtime);
        this.lastSyncedMtime = maxTime;
        localStorage.setItem("focusflow_last_synced_mtime", maxTime.toString());
        localStorage.setItem("focusflow_local_mtime", maxTime.toString());
        this.hasUnsavedLocalChanges = false;
        localStorage.removeItem(HAS_UNPUSHED_CHANGES_KEY);
        offlineQueue.clearQueue().catch(() => {});
        this.setStatus("connected");
        return true;
      }

      // ۶. موتور Item-by-Item Smart Merge
      const mergedData = buildMergedDatabase(localData, serverData);
      const localChanged = !areDatabasesEquivalent(mergedData, localData);
      const serverChanged = !areDatabasesEquivalent(mergedData, serverData);

      if (localChanged) {
        await LocalSnapshotService.createSnapshot(true).catch(() => {});
        const applied = this.applyMergedToLocal(mergedData);
        if (!applied) return false;
      }

      if (serverChanged || this.hasUnsavedLocalChanges) {
        return await this.sendPayloadToServer(mergedData, true);
      }

      const maxTime = Math.max(serverMtime, localMtime, this.lastSyncedMtime);
      this.lastSyncedMtime = maxTime;
      localStorage.setItem("focusflow_last_synced_mtime", maxTime.toString());
      localStorage.setItem("focusflow_local_mtime", maxTime.toString());
      this.hasUnsavedLocalChanges = false;
      localStorage.removeItem(HAS_UNPUSHED_CHANGES_KEY);
      offlineQueue.clearQueue().catch(() => {});
      this.setStatus("connected");
      return true;
    } catch (err) {
      this.setStatus("offline");
      return false;
    } finally {
      this.isReconciling = false;
      this.resolveInitialSync();
    }
  }

  // شروع پایش مستمر هر ۲.۵ ثانیه برای هماهنگی ریل‌تایم بین دیوایس و دیتابیس
  private startPolling() {
    this.reconcileWithServer();

    if (this.pollIntervalId) {
      clearInterval(this.pollIntervalId);
    }

    this.pollIntervalId = setInterval(async () => {
      if (this.isPushing || this.isApplyingServerData) return;
      await this.reconcileWithServer();
    }, 2500);
  }

  // توقف همگام‌سازی در صورت لزوم
  public destroy() {
    if (this.pollIntervalId) {
      clearInterval(this.pollIntervalId);
    }
    if (this.pendingPushTimeout) {
      clearTimeout(this.pendingPushTimeout);
    }
  }
}

// ایجاد و اکسپورت تک‌نمونه (Singleton) از مدیر هماهنگی
export const syncManager = new SyncManager();
