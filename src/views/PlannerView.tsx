import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { 
  ChevronRight, 
  ChevronLeft, 
  ChevronDown,
  ChevronUp,
  Calendar, 
  Plus, 
  Trash2, 
  Check, 
  RefreshCw, 
  AlertTriangle,
  AlertCircle,
  Save,
  BarChart3,
  Trash,
  Star,
  Play,
  Square,
  Link2,
  CheckSquare,
  SlidersHorizontal,
  Activity,
  Palette,
  Sparkles
} from "lucide-react";
import { useThemeStyles } from "@/lib/useThemeStyles";
import { 
  PlannerEntry, 
  PlannerStore, 
  PlannerPreset, 
  PlannerPresetStore, 
  RecurringActivity, 
  RecurringActivityStore,
  TaskStore,
  Task,
  HabitStore,
  Habit,
  TimelineEntryStore,
  exportDatabase,
  getLocalModifiedTime
} from "@/lib/store";
import { parseDescriptionLines } from "@/lib/subtaskTiming";
import {
  PlannerTimerService,
  ActivePlannerTimer,
  parseTimeSlotBounds,
  parseTimeSlotDuration,
  parseMinutesValue,
  hasTimeSlotEnded,
  isSlotCurrentTime,
  toLocalIsoDate,
  computeMissedRestPatch,
  resolvePlannerTimerLane,
  computePlannerDayKpis,
  isMissedWorkSlot
} from "@/lib/plannerTimer";
import { APP_SETTINGS_EVENT, AppSettingsService } from "@/lib/appSettings";
import { syncManager, isEffectivelyEmptyForSync } from "@/lib/sync";
import PlannerLinkModal from "@/components/planner/PlannerLinkModal";
import { 
  toShamsi, 
  getGregorianToday, 
  addDays, 
  toPersianDigits, 
  gregorianToJalali, 
  getTodayJalali, 
  toShamsiShort
} from "@/lib/shamsi";
import JalaliCalendar, { DayMeta } from "@/components/shared/JalaliCalendar";
import {
  Tooltip as RechartTooltip,
  ResponsiveContainer,
  XAxis,
  YAxis,
  CartesianGrid,
  Legend,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell
} from "recharts";

export { parseTimeSlotBounds, hasTimeSlotEnded };

function isUntouchedFreshDevice(): boolean {
  if (typeof localStorage === "undefined") return true;
  if (getLocalModifiedTime() > 0) return false;

  const lastSynced = parseFloat(localStorage.getItem("focusflow_last_synced_mtime") || "0");
  if (Number.isFinite(lastSynced) && lastSynced > 0) return false;

  try {
    const exported = JSON.parse(exportDatabase());
    if (!isEffectivelyEmptyForSync(exported)) {
      return false;
    }

    const activePreset = localStorage.getItem("focusflow_active_preset_id");
    if (activePreset && activePreset !== "default") return false;

    const customKeys = [
      "focusflow_konkur_date",
      "focusflow_final_exams_date",
      "focusflow_prayer_province",
      "focusflow_prayer_city",
      "focusflow_prayer_offset",
      "focusflow_planner_threshold",
      "focusflow_active_note_id",
      "focusflow_app_settings",
      "focusflow_going_up_settings",
      "focusflow_srs_reminder_settings",
    ];
    for (const key of customKeys) {
      const val = localStorage.getItem(key);
      if (val !== null && val !== "" && val !== "{}") {
        return false;
      }
    }

    if (
      exported.focusflow_custom_applied_dates &&
      Object.keys(exported.focusflow_custom_applied_dates).length > 0
    ) {
      return false;
    }
  } catch {
    return true;
  }

  return true;
}

// خواندن کل رکوردهای برنامه‌ریزی به صورت خام از لوکال استوریج برای آمار سراسری
function getAllPlannerEntriesRaw(): PlannerEntry[] {
  try {
    const val = localStorage.getItem("focusflow_planner");
    return val ? JSON.parse(val) : [];
  } catch {
    return [];
  }
}

function arePlannerEntriesEqual(a: PlannerEntry[], b: PlannerEntry[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.id !== y.id ||
      (x.date || "") !== (y.date || "") ||
      (x.time_slot || "") !== (y.time_slot || "") ||
      Boolean(x.is_checked) !== Boolean(y.is_checked) ||
      (x.plan_main || "") !== (y.plan_main || "") ||
      (x.plan_extra || "") !== (y.plan_extra || "") ||
      (x.plan_side || "") !== (y.plan_side || "") ||
      (x.plan_rest || "") !== (y.plan_rest || "") ||
      (x.plan_music || "") !== (y.plan_music || "") ||
      (x.actual_main || "") !== (y.actual_main || "") ||
      (x.actual_extra || "") !== (y.actual_extra || "") ||
      (x.actual_side || "") !== (y.actual_side || "") ||
      (x.actual_rest || "") !== (y.actual_rest || "") ||
      (x.actual_music || "") !== (y.actual_music || "") ||
      (x.subject || "") !== (y.subject || "") ||
      (Number(x.order) || 0) !== (Number(y.order) || 0) ||
      (x.task_id || null) !== (y.task_id || null) ||
      (x.habit_id || null) !== (y.habit_id || null) ||
      (x.custom_threshold ?? null) !== (y.custom_threshold ?? null) ||
      (x.timer_started_at ?? null) !== (y.timer_started_at ?? null) ||
      (Number(x.elapsed_seconds) || 0) !== (Number(y.elapsed_seconds) || 0)
    ) {
      return false;
    }
  }
  return true;
}

export default function PlannerView() {
  const { isDark, fg, fgMuted, inputBg, cardBg } = useThemeStyles();
  const hairline = isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.09)";
  const subtleSurface = isDark ? "rgba(255,255,255,0.025)" : "rgba(15,23,42,0.025)";
  const elevatedSurface = isDark ? "#111114" : "#ffffff";
  const popoverSurface = isDark ? "#16161a" : "#ffffff";
  const baseCanvas = isDark ? "#0d0d0d" : "#ffffff";
  const tintAlpha = isDark ? 0.16 : 0.12;
  const colThemes = useMemo(() => ({
    main: {
      hex: "#3b82f6",
      rgb: "59, 130, 246",
      textClass: isDark ? "text-blue-400" : "text-blue-600",
    },
    extra: {
      hex: "#a855f7",
      rgb: "168, 85, 247",
      textClass: isDark ? "text-purple-400" : "text-purple-600",
    },
    rest: {
      hex: "#64748b",
      rgb: "100, 116, 139",
      textClass: isDark ? "text-slate-400" : "text-slate-600",
    },
  }), [isDark]);
  const [activeTab, setActiveTab] = useState<"planner" | "stats">("planner");
  const [currentDate, setCurrentDate] = useState<string>(getGregorianToday());
  const [entries, setEntries] = useState<PlannerEntry[]>([]);
  const [activities, setActivities] = useState<RecurringActivity[]>([]);
  const [presets, setPresets] = useState<PlannerPreset[]>([]);
  const [extraColLabel, setExtraColLabel] = useState<string>(
    () => AppSettingsService.get().plannerExtraColumnLabel
  );
  const [tasks, setTasks] = useState<Task[]>(() => TaskStore.list());
  const tasksById = useMemo(() => {
    const map = new Map<string, Task>();
    for (const task of tasks) {
      map.set(task.id, task);
    }
    return map;
  }, [tasks]);
  const [habits, setHabits] = useState<Habit[]>(() => HabitStore.list());
  const habitsById = useMemo(() => {
    const map = new Map<string, Habit>();
    for (const habit of habits) {
      map.set(habit.id, habit);
    }
    return map;
  }, [habits]);
  const [activeSubjectDropdown, setActiveSubjectDropdown] = useState<string | null>(null);
  const [selectedActivityForTags, setSelectedActivityForTags] = useState<string | null>(null);
  const [focusedSubjectId, setFocusedSubjectId] = useState<string | null>(null);
  const [focusedNumericCell, setFocusedNumericCell] = useState<string | null>(null);
  
  // متغیرهای حالت ذخیره پریست جدید
  const [showSavePresetModal, setShowSavePresetModal] = useState(false);
  const [newPresetName, setNewPresetName] = useState("");
  const [showPresets, setShowPresets] = useState(false);

  // === فیلترها و سیستم تایید نهایی ۳ ثانیه‌ای جدید ===
  const [confirmConfig, setConfirmConfig] = useState<{
    isOpen: boolean;
    title: string;
    description: string;
    confirmText: string;
    cancelText?: string;
    requireCountdown: boolean;
    onConfirm: () => void;
  } | null>(null);

  const [confirmCountdown, setConfirmCountdown] = useState(3);
  
  // حالت پیام موفقیت (توست شناور)
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // خطای اعتبارسنجی ثبت قالب
  const [savePresetError, setSavePresetError] = useState("");

  // حالت اطمینان سراسری (از لوکال استوریج)
  const [safeMode, setSafeMode] = useState(() => {
    return localStorage.getItem("focusflow_safe_mode") !== "false";
  });

  // شناسه قالب فعال و پیش‌فرض برای روزهای جدید آینده
  const [activePresetId, setActivePresetId] = useState<string>(() => {
    return localStorage.getItem("focusflow_active_preset_id") || "default";
  });

  // حالت اتصال تسک و عادت و مدیریت آستانه درصد
  const [linkModalEntry, setLinkModalEntry] = useState<PlannerEntry | null>(null);
  const [activeTimer, setActiveTimer] = useState<ActivePlannerTimer | null>(() => PlannerTimerService.getActiveTimer());
  const [globalThreshold, setGlobalThreshold] = useState<number>(() => PlannerStore.getGlobalThreshold());
  const [showThresholdModal, setShowThresholdModal] = useState(false);
  const [thresholdInput, setThresholdInput] = useState<string>(() => PlannerStore.getGlobalThreshold().toString());
  const [isTableEditing, setIsTableEditing] = useState(false);
  const [initialSyncReady, setInitialSyncReady] = useState(false);
  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.matchMedia("(min-width: 1024px)").matches : true
  );
  const [colorLanesDesktop, setColorLanesDesktop] = useState<boolean>(() =>
    typeof localStorage !== "undefined" &&
    localStorage.getItem("focusflow_planner_color_lanes_desktop") === "true"
  );
  const [colorLanesMobile, setColorLanesMobile] = useState<boolean>(() =>
    typeof localStorage === "undefined" ||
    localStorage.getItem("focusflow_planner_color_lanes_mobile") !== "false"
  );
  const showColorLanes = isDesktopViewport ? colorLanesDesktop : colorLanesMobile;
  const handleToggleColorLanes = useCallback(() => {
    if (isDesktopViewport) {
      setColorLanesDesktop((prev) => {
        const next = !prev;
        try {
          localStorage.setItem("focusflow_planner_color_lanes_desktop", String(next));
        } catch {}
        return next;
      });
    } else {
      setColorLanesMobile((prev) => {
        const next = !prev;
        try {
          localStorage.setItem("focusflow_planner_color_lanes_mobile", String(next));
        } catch {}
        return next;
      });
    }
  }, [isDesktopViewport]);
  const tbodyRef = useRef<HTMLTableSectionElement | null>(null);
  const blurLockTimerRef = useRef<number | null>(null);
  const isAutoFillingMissedRestRef = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(min-width: 1024px)");
    const syncViewport = () => setIsDesktopViewport(mq.matches);
    syncViewport();
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", syncViewport);
    } else {
      mq.addListener(syncViewport);
    }
    window.addEventListener("resize", syncViewport);
    return () => {
      if (typeof mq.removeEventListener === "function") {
        mq.removeEventListener("change", syncViewport);
      } else {
        mq.removeListener(syncViewport);
      }
      window.removeEventListener("resize", syncViewport);
    };
  }, []);

  // محافظت از ورودی‌های فعال جدول در برابر همگام‌سازی پس‌زمینه
  useEffect(() => {
    const shouldLock = Boolean(isTableEditing || activeSubjectDropdown || focusedSubjectId);
    syncManager.setEditingLock("planner", shouldLock);
  }, [isTableEditing, activeSubjectDropdown, focusedSubjectId]);

  useEffect(() => {
    return () => {
      if (blurLockTimerRef.current !== null) {
        window.clearTimeout(blurLockTimerRef.current);
      }
      syncManager.setEditingLock("planner", false);
    };
  }, []);

  // بارگذاری داده‌های اولیه
  useEffect(() => {
    const nextEntries = PlannerStore.listByDate(currentDate);
    setEntries((prev) => (arePlannerEntriesEqual(prev, nextEntries) ? prev : nextEntries));
    const nextActivities = RecurringActivityStore.list();
    setActivities((prev) => (JSON.stringify(prev) === JSON.stringify(nextActivities) ? prev : nextActivities));
    const nextPresets = PlannerPresetStore.list();
    setPresets((prev) => (JSON.stringify(prev) === JSON.stringify(nextPresets) ? prev : nextPresets));
  }, [currentDate]);

  // رویداد هماهنگی تغییرات دیتابیس سراسری
  useEffect(() => {
    const PLANNER_RELEVANT_KEYS = new Set([
      "database_import",
      "focusflow_planner",
      "focusflow_active_preset_id",
      "focusflow_planner_presets",
      "focusflow_active_planner_timer",
      "focusflow_planner_threshold",
    ]);

    const handleDataChanged = (e?: Event) => {
      const changedKey = (e as CustomEvent<{ key?: string }> | undefined)?.detail?.key;
      const nextLabel = AppSettingsService.get().plannerExtraColumnLabel;
      setExtraColLabel((prev) => (prev === nextLabel ? prev : nextLabel));

      if (e?.type === "focusflow-data-changed" && changedKey === "focusflow_app_settings") {
        return;
      }

      if (
        e?.type !== "focusflow-data-changed" ||
        !changedKey ||
        PLANNER_RELEVANT_KEYS.has(changedKey)
      ) {
        const nextEntries = PlannerStore.listByDate(currentDate);
        setEntries((prev) => (arePlannerEntriesEqual(prev, nextEntries) ? prev : nextEntries));
      }

      if (
        e?.type !== "focusflow-data-changed" ||
        !changedKey ||
        changedKey === "database_import" ||
        changedKey === "focusflow_recurring_activities"
      ) {
        const nextActivities = RecurringActivityStore.list();
        setActivities((prev) => (JSON.stringify(prev) === JSON.stringify(nextActivities) ? prev : nextActivities));
      }

      if (
        e?.type === "focusflow-planner-presets-changed" ||
        e?.type !== "focusflow-data-changed" ||
        !changedKey ||
        changedKey === "database_import" ||
        changedKey === "focusflow_planner_presets"
      ) {
        const nextPresets = PlannerPresetStore.list();
        setPresets((prev) => (JSON.stringify(prev) === JSON.stringify(nextPresets) ? prev : nextPresets));
      }

      if (
        e?.type !== "focusflow-data-changed" ||
        !changedKey ||
        changedKey === "database_import" ||
        changedKey === "focusflow_tasks"
      ) {
        const nextTasks = TaskStore.list();
        setTasks((prev) => (JSON.stringify(prev) === JSON.stringify(nextTasks) ? prev : nextTasks));
      }

      if (
        e?.type !== "focusflow-data-changed" ||
        !changedKey ||
        changedKey === "database_import" ||
        changedKey === "focusflow_habits"
      ) {
        const nextHabits = HabitStore.list();
        setHabits((prev) => (JSON.stringify(prev) === JSON.stringify(nextHabits) ? prev : nextHabits));
      }

      if (
        e?.type !== "focusflow-data-changed" ||
        !changedKey ||
        changedKey === "database_import" ||
        changedKey === "focusflow_active_planner_timer"
      ) {
        const nextTimer = PlannerTimerService.getActiveTimer();
        setActiveTimer((prev) => (JSON.stringify(prev) === JSON.stringify(nextTimer) ? prev : nextTimer));
      }
    };
    const handleAppSettingsChanged = () => {
      const nextLabel = AppSettingsService.get().plannerExtraColumnLabel;
      setExtraColLabel((prev) => (prev === nextLabel ? prev : nextLabel));
    };
    const handleTasksChanged = () => {
      const nextTasks = TaskStore.list();
      setTasks((prev) => (JSON.stringify(prev) === JSON.stringify(nextTasks) ? prev : nextTasks));
    };
    const handleHabitsChanged = () => {
      const nextHabits = HabitStore.list();
      setHabits((prev) => (JSON.stringify(prev) === JSON.stringify(nextHabits) ? prev : nextHabits));
    };
    const handleTimerChange = (e: Event) => {
      const customEvent = e as CustomEvent<ActivePlannerTimer | null>;
      setActiveTimer((prev) =>
        JSON.stringify(prev) === JSON.stringify(customEvent.detail) ? prev : customEvent.detail
      );
      const nextEntries = PlannerStore.listByDate(currentDate);
      setEntries((prev) => (arePlannerEntriesEqual(prev, nextEntries) ? prev : nextEntries));
    };
    const handleThresholdChange = (e: Event) => {
      const customEvent = e as CustomEvent<number>;
      setGlobalThreshold((prev) => (prev === customEvent.detail ? prev : customEvent.detail));
    };

    window.addEventListener("focusflow-data-changed", handleDataChanged);
    window.addEventListener("focusflow-db-synced", handleDataChanged);
    window.addEventListener(APP_SETTINGS_EVENT, handleAppSettingsChanged);
    window.addEventListener("tasks-updated", handleTasksChanged);
    window.addEventListener("focusflow-habits-updated", handleHabitsChanged);
    window.addEventListener("focusflow-planner-presets-changed", handleDataChanged);
    window.addEventListener("focusflow-planner-timer-change", handleTimerChange);
    window.addEventListener("focusflow-threshold-changed", handleThresholdChange as any);

    return () => {
      window.removeEventListener("focusflow-data-changed", handleDataChanged);
      window.removeEventListener("focusflow-db-synced", handleDataChanged);
      window.removeEventListener(APP_SETTINGS_EVENT, handleAppSettingsChanged);
      window.removeEventListener("tasks-updated", handleTasksChanged);
      window.removeEventListener("focusflow-habits-updated", handleHabitsChanged);
      window.removeEventListener("focusflow-planner-presets-changed", handleDataChanged);
      window.removeEventListener("focusflow-planner-timer-change", handleTimerChange);
      window.removeEventListener("focusflow-threshold-changed", handleThresholdChange as any);
    };
  }, [currentDate]);

  // به‌روزرسانی زنده و ثانیه‌ای درصد و پیشرفت ردیف‌های جدول هنگام فعال بودن تایمر زنده
  const [, setTimerTick] = useState(0);
  useEffect(() => {
    if (!activeTimer) return;
    const interval = setInterval(() => {
      setTimerTick((t) => (t + 1) % 100000);
    }, 1000);
    return () => clearInterval(interval);
  }, [activeTimer]);

  // پیگیری ریل‌تایم زمان جاری برای تشخیص دقیق بازه زمانی هم‌اکنون و نمایش فلش راهنما
  const [nowTime, setNowTime] = useState<Date>(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => {
      setNowTime(new Date());
    }, 10000);
    return () => clearInterval(timer);
  }, []);

  // انتظار برای اتمام همگام‌سازی اولیه سرور پیش از ثبت خودکار استراحت بازه‌های انجام‌نشده
  useEffect(() => {
    let cancelled = false;
    syncManager.waitForInitialSync(1000).then(() => {
      if (!cancelled) {
        setInitialSyncReady(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // پر شدن خودکار استراحت برای بازه‌های انجام‌نشده پس از پایان بازه زمانی
  const autoFillMissedRestEntries = useCallback(() => {
    if (isAutoFillingMissedRestRef.current) return;
    if (!initialSyncReady || isTableEditing || focusedSubjectId) return;

    const todayStr = toLocalIsoDate(nowTime);
    if (currentDate > todayStr) return;

    // ۱. محافظت کامل از دستگاه خام / Incognito دست‌نخورده
    if (isUntouchedFreshDevice()) return;

    const runningTimerId = (activeTimer ?? PlannerTimerService.getActiveTimer())?.entryId ?? null;
    const updates: Array<{ id: string; data: Partial<PlannerEntry> }> = [];

    for (const entry of entries) {
      if (entry.date !== currentDate) continue;
      const patch = computeMissedRestPatch(entry, nowTime, runningTimerId);
      if (patch) {
        updates.push({ id: entry.id, data: patch });
      }
    }

    if (updates.length === 0) return;

    isAutoFillingMissedRestRef.current = true;
    try {
      const didUpdate = PlannerStore.batchUpdate(updates);
      if (didUpdate) {
        const nextEntries = PlannerStore.listByDate(currentDate);
        setEntries((prev) => (arePlannerEntriesEqual(prev, nextEntries) ? prev : nextEntries));
      }
    } finally {
      isAutoFillingMissedRestRef.current = false;
    }
  }, [initialSyncReady, isTableEditing, focusedSubjectId, currentDate, entries, nowTime, activeTimer]);

  useEffect(() => {
    autoFillMissedRestEntries();
  }, [autoFillMissedRestEntries]);


  // هماهنگی حالت اطمینان از منوی کشویی هدر/سایدبار
  useEffect(() => {
    const handleSafeModeChanged = (e: any) => {
      if (e.detail && typeof e.detail.enabled === "boolean") {
        setSafeMode(e.detail.enabled);
      }
    };
    window.addEventListener("safe-mode-changed", handleSafeModeChanged);
    return () => {
      window.removeEventListener("safe-mode-changed", handleSafeModeChanged);
    };
  }, []);

  // بستن منوهای کشویی موضوع با کلیک به بیرون
  useEffect(() => {
    const clickOutside = () => {
      setActiveSubjectDropdown(null);
      setSelectedActivityForTags(null);
      setFocusedSubjectId(null);
    };
    document.addEventListener("click", clickOutside);
    return () => document.removeEventListener("click", clickOutside);
  }, []);

  // مدیریت شمارش معکوس ۳ ثانیه‌ای برای حذف‌های امن و قطعی
  useEffect(() => {
    if (confirmConfig && confirmConfig.isOpen && confirmConfig.requireCountdown) {
      setConfirmCountdown(3);
      const interval = setInterval(() => {
        setConfirmCountdown(prev => {
          if (prev <= 1) {
            clearInterval(interval);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
      return () => clearInterval(interval);
    }
  }, [confirmConfig]);

  // انقضای خودکار توست پیام‌ها
  useEffect(() => {
    if (toastMessage) {
      const timer = setTimeout(() => setToastMessage(null), 4000);
      return () => clearTimeout(timer);
    }
  }, [toastMessage]);

  // ناوبری روزانه
  const handleNextDay = () => setCurrentDate(prev => addDays(prev, 1));
  const handlePrevDay = () => setCurrentDate(prev => addDays(prev, -1));
  const handleGoToToday = () => setCurrentDate(getGregorianToday());

  // مرجع تمرکز روی سطر جدید پس از ایجاد
  const pendingFocusRef = useRef<{ rowIndex: number; colIndex: number } | null>(null);

  // تحلیل موضوع تایپ‌شده برای جداسازی درس اصلی و هشتگ‌ها جهت نمایش زیبا و رنگی
  const parseSubject = (subjectText: string) => {
    if (!subjectText) return { activity: null, tagText: "" };

    const sortedActs = [...activities].sort((a, b) => b.name.length - a.name.length);
    for (const act of sortedActs) {
      const actName = act.name.replace(/^#/, "").trim();
      const cleanSubject = subjectText.replace(/^#/, "").trim();

      if (cleanSubject.startsWith(actName)) {
        const remaining = cleanSubject.slice(actName.length).trim();
        const cleanRemaining = remaining.replace(/^[◂|\-\/✦\s]+/, "").trim();
        return {
          activity: act,
          tagText: cleanRemaining || null
        };
      }
    }
    return { activity: null, tagText: subjectText };
  };

  // فوکوس دقیق و انتخاب متن هر سلول جدول برنامه‌ریزی
  const focusCell = useCallback((targetRow: number, targetCol: number) => {
    if (targetRow < 0 || targetRow >= entries.length) return;
    const clampedCol = Math.max(0, Math.min(7, targetCol));

    if (clampedCol === 7) {
      const entry = entries[targetRow];
      if (entry) {
        setFocusedSubjectId(entry.id);
        setActiveSubjectDropdown(entry.id);
        setSelectedActivityForTags(null);
      }
      setTimeout(() => {
        const input = document.querySelector<HTMLInputElement>(
          `input[data-row="${targetRow}"][data-col="7"]`
        );
        if (input) {
          input.focus();
          input.select();
        }
      }, 20);
    } else {
      setFocusedSubjectId(null);
      setActiveSubjectDropdown(null);
      setSelectedActivityForTags(null);

      const input = document.querySelector<HTMLInputElement>(
        `[data-row="${targetRow}"][data-col="${clampedCol}"]`
      );
      if (input) {
        input.focus();
        input.select();
      }
    }
  }, [entries]);

  // فوکوس خودکار روی سطر تازه ایجاد شده
  useEffect(() => {
    if (pendingFocusRef.current) {
      const { rowIndex, colIndex } = pendingFocusRef.current;
      focusCell(rowIndex, colIndex);
      pendingFocusRef.current = null;
    }
  }, [entries, focusCell]);

  // حرکت سریع بین تمام خانه‌های جدول برنامه‌ریزی با کلیدهای جهت‌نما، اینتر و تب
  const handleKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement | HTMLDivElement>, 
    rowIndex: number, 
    colIndex: number
  ) => {
    // جلوگیری از ناوبری هنگام انتخاب متن با شیفت
    if (e.shiftKey && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
      return;
    }

    if (e.key === "Escape") {
      setActiveSubjectDropdown(null);
      setSelectedActivityForTags(null);
      setFocusedSubjectId(null);
      return;
    }

    // کلید اینتر: حرکت به سطر بعد در همان ستون (مشابه اکسل)، یا ساخت سطر جدید در صورت رسیدن به انتهای جدول
    if (e.key === "Enter") {
      e.preventDefault();
      if (colIndex === 7) {
        setActiveSubjectDropdown(null);
        setSelectedActivityForTags(null);
      }
      if (rowIndex === entries.length - 1) {
        pendingFocusRef.current = { rowIndex: rowIndex + 1, colIndex };
        handleAddRow();
      } else {
        focusCell(rowIndex + 1, colIndex);
      }
      return;
    }

    // کلید تب: حرکت به ستون بعد یا سطر بعد
    if (e.key === "Tab") {
      e.preventDefault();
      if (e.shiftKey) {
        if (colIndex > 0) {
          focusCell(rowIndex, colIndex - 1);
        } else if (rowIndex > 0) {
          focusCell(rowIndex - 1, 7);
        }
      } else {
        if (colIndex < 7) {
          focusCell(rowIndex, colIndex + 1);
        } else if (rowIndex < entries.length - 1) {
          focusCell(rowIndex + 1, 0);
        } else {
          pendingFocusRef.current = { rowIndex: rowIndex + 1, colIndex: 0 };
          handleAddRow();
        }
      }
      return;
    }

    const isArrowKey = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key);
    if (!isArrowKey) return;

    // بررسی کرسر و انتخاب در ورودی‌ها برای جابجایی هوشمند
    const target = e.currentTarget as HTMLInputElement;
    const isInput = target.tagName === "INPUT";
    const valLength = isInput && typeof target.value === "string" ? target.value.length : 0;
    const isAllSelected = isInput && target.selectionStart === 0 && target.selectionEnd === valLength;
    const isAtStart = isInput && target.selectionStart === 0 && target.selectionEnd === 0;
    const isAtEnd = isInput && target.selectionStart === valLength && target.selectionEnd === valLength;
    const isCtrl = e.ctrlKey || e.metaKey;

    // فلش بالا: سطر قبل
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (rowIndex > 0) {
        focusCell(rowIndex - 1, colIndex);
      }
      return;
    }

    // فلش پایین: سطر بعد (در صورت قرار داشتن در آخرین سطر، سطر جدید ایجاد می‌شود)
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (rowIndex === entries.length - 1) {
        pendingFocusRef.current = { rowIndex: rowIndex + 1, colIndex };
        handleAddRow();
      } else {
        focusCell(rowIndex + 1, colIndex);
      }
      return;
    }

    // فلش چپ: در جدول راست‌به‌چپ، جهت حرکت به سمت چپ (ستون بعدی: ۰ تا ۷)
    if (e.key === "ArrowLeft") {
      const shouldMove = !isInput || isCtrl || isAllSelected || isAtEnd || valLength === 0;
      if (shouldMove) {
        e.preventDefault();
        if (colIndex < 7) {
          focusCell(rowIndex, colIndex + 1);
        }
      }
      return;
    }

    // فلش راست: در جدول راست‌به‌چپ، جهت حرکت به سمت راست (ستون قبلی: ۷ تا ۰)
    if (e.key === "ArrowRight") {
      const shouldMove = !isInput || isCtrl || isAllSelected || isAtStart || valLength === 0;
      if (shouldMove) {
        e.preventDefault();
        if (colIndex > 0) {
          focusCell(rowIndex, colIndex - 1);
        }
      }
      return;
    }
  };

  // ذخیره خودکار ویرایش سلول‌ها و موازنه هوشمند استراحت واقعی
  const handleCellChange = (id: string, field: keyof PlannerEntry, value: any) => {
    const entry = entries.find(e => e.id === id);
    if (!entry) return;

    const updatedData: Partial<PlannerEntry> = { [field]: value };

    // اگر یکی از فیلدهای برنامه‌ریزی ویرایش شد:
    if (["plan_main", "plan_extra", "plan_rest"].includes(field)) {
      const pm = parseMinutesValue(field === "plan_main" ? value : entry.plan_main);
      const pe = parseMinutesValue(field === "plan_extra" ? value : entry.plan_extra);
      const pr = parseMinutesValue(field === "plan_rest" ? value : entry.plan_rest, true);
      const plannedSum = pm + pe + pr;

      const am = parseMinutesValue(entry.actual_main);
      const ae = parseMinutesValue(entry.actual_extra);
      const hasUserRestTracking =
        (entry.actual_rest ?? "").trim().length > 0 ||
        (entry.elapsed_seconds || 0) > 0 ||
        Boolean(entry.is_checked);
      const isRestOnlyRow = pm === 0 && pe === 0;

      if (plannedSum > 0 && !(isRestOnlyRow && hasUserRestTracking) && (pm > 0 || pe > 0 || am > 0 || ae > 0)) {
        const balancedRest = Math.max(0, plannedSum - (am + ae));
        updatedData.actual_rest = balancedRest > 0 ? balancedRest.toString() : "0";
      }
    } else if (field === "actual_main" || field === "actual_extra") {
      // اگر فیلد اصلی یا ستون سوم واقعی ویرایش شد:
      const pm = parseMinutesValue(entry.plan_main);
      const pe = parseMinutesValue(entry.plan_extra);
      const pr = parseMinutesValue(entry.plan_rest, true);
      const plannedSum = pm + pe + pr;
      const slotDur = parseTimeSlotDuration(entry.time_slot);
      const targetSpan = plannedSum > 0 ? plannedSum : slotDur;
      const am = parseMinutesValue(field === "actual_main" ? value : entry.actual_main);
      const ae = parseMinutesValue(field === "actual_extra" ? value : entry.actual_extra);
      const hasUserRestTracking =
        (entry.actual_rest ?? "").trim().length > 0 ||
        (entry.elapsed_seconds || 0) > 0 ||
        Boolean(entry.is_checked);
      const isRestOnlyWithoutWork = pm === 0 && pe === 0 && am === 0 && ae === 0;

      if (targetSpan > 0 && !(isRestOnlyWithoutWork && hasUserRestTracking)) {
        const balancedRest = Math.max(0, targetSpan - (am + ae));
        updatedData.actual_rest = balancedRest > 0 ? balancedRest.toString() : "0";
      }
    }

    const updatedEntry = PlannerStore.update(id, updatedData);
    if (updatedEntry) {
      setEntries(prev => prev.map(e => e.id === id ? updatedEntry : e));
    }
  };

  // تیک زدن پارت به همراه هماهنگی خودکار عادت متصل
  const handleToggleCheck = (entry: PlannerEntry) => {
    const nextChecked = !entry.is_checked;
    const updated = PlannerStore.update(entry.id, { is_checked: nextChecked });
    if (updated) {
      setEntries(prev => prev.map(e => e.id === entry.id ? updated : e));
      PlannerStore.syncTaskAndHabit(updated, nextChecked, currentDate);
      if (nextChecked) {
        setToastMessage(
          updated.habit_id
            ? "بازه تیک خورد و عادت متصل ثبت شد."
            : "بازه تیک خورد."
        );
      }
    }
  };

  // استارت و توقف تایمر زنده برای بازه زمانی
  const handleToggleTimer = (entry: PlannerEntry) => {
    const active = PlannerTimerService.getActiveTimer();
    if (active && active.entryId === entry.id) {
      const res = PlannerTimerService.stopTimer(entry.id);
      setEntries(PlannerStore.listByDate(currentDate));
      if (res?.isPassed) {
        setToastMessage(
          entry.habit_id
            ? `هدف بازه محقق شد (${toPersianDigits(res.percentage)}٪)؛ زمان ذخیره و عادت متصل ثبت شد.`
            : `هدف بازه محقق شد (${toPersianDigits(res.percentage)}٪) و زمان ذخیره شد.`
        );
      } else if (res) {
        setToastMessage(`تایمر متوقف شد (${toPersianDigits(res.percentage)}٪ زمان ذخیره شد).`);
      }
    } else {
      if (active) {
        PlannerTimerService.stopTimer(active.entryId);
      }
      // ملاک محاسبه درصد: زمان برنامه اصلی؛ در نبود اصلی، زمان ستون سوم؛ در نبود هر دو، استراحت برنامه‌ریزی‌شده؛ وگرنه طول کل بازه
      const planMainMins = parseMinutesValue(entry.plan_main);
      const planExtraMins = parseMinutesValue(entry.plan_extra);
      const planRestMins = parseMinutesValue(entry.plan_rest, true);
      const slotDur = parseTimeSlotDuration(entry.time_slot);
      const targetDuration =
        planMainMins > 0
          ? planMainMins
          : planExtraMins > 0
            ? planExtraMins
            : planRestMins > 0
              ? planRestMins
              : slotDur > 0
                ? slotDur
                : 60;

      PlannerTimerService.startTimer(entry, targetDuration);
      setEntries(PlannerStore.listByDate(currentDate));
      // توجه: طبق درخواست کاربر، پیام toast استارت حذف شد تا جلوی باز کردن سریع منو را نگیرد
    }
  };

  // ذخیره اتصال تسک، عادت و درصد اختصاصی
  const handleSaveLinks = (taskId: string | null, habitId: string | null, customThreshold: number | null) => {
    if (!linkModalEntry) return;

    let subject = linkModalEntry.subject;
    if (!subject.trim() && taskId) {
      const task = TaskStore.list().find(t => t.id === taskId);
      if (task) subject = task.title;
    }

    const updated = PlannerStore.update(linkModalEntry.id, {
      task_id: taskId,
      habit_id: habitId,
      custom_threshold: customThreshold,
      subject
    });

    if (updated) {
      PlannerTimerService.syncRunningTimerLink(updated.id, updated);
      setEntries(prev => prev.map(e => e.id === linkModalEntry.id ? updated : e));
      setActiveTimer(PlannerTimerService.getActiveTimer());
      setToastMessage("اتصال تسک و عادت با موفقیت اعمال شد.");
    }
  };

  const handleInsertRowBetween = (index: number, entryId?: string) => {
    PlannerStore.insertAt(currentDate, index + 1, {
      time_slot: "00:00 - 00:00",
      subject: "",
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
      actual_music: ""
    }, entryId);
    pendingFocusRef.current = { rowIndex: index + 1, colIndex: 0 };
    setEntries(PlannerStore.listByDate(currentDate));
    setToastMessage("بازه زمانی جدید مابین سطرها ایجاد شد.");
  };

  // افزودن سطر جدید زمان‌بندی
  const handleAddRow = () => {
    PlannerStore.create(currentDate, {
      time_slot: "00:00 - 00:00",
      subject: "",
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
      actual_music: ""
    });
    setEntries(PlannerStore.listByDate(currentDate));
  };

  // حذف فیزیکی یک سطر (تایم لاین) با قانون ۳ ثانیه انتظار در صورت روشن بودن حالت اطمینان
  const handleDeleteRow = (id: string) => {
    if (!safeMode) {
      PlannerStore.delete(id);
      setEntries(PlannerStore.listByDate(currentDate));
      setToastMessage("بازه زمانی با موفقیت حذف گردید.");
      return;
    }
    setConfirmConfig({
      isOpen: true,
      title: "حذف بازه زمانی (تایم‌لاین)",
      description: "آیا مطمئن هستید که می‌خواهید این بازه زمانی را حذف کنید؟ این پارت و تمامی اطلاعات ثبت‌شده در آن برای همیشه حذف خواهد شد.",
      confirmText: "حذف قطعی بازه",
      requireCountdown: true,
      onConfirm: () => {
        PlannerStore.delete(id);
        setEntries(PlannerStore.listByDate(currentDate));
        setConfirmConfig(null);
        setToastMessage("بازه زمانی با موفقیت حذف گردید.");
      }
    });
  };

  // صفر کردن و ریست کل برنامه امروز با قانون ۳ ثانیه انتظار در صورت روشن بودن حالت اطمینان
  const handleResetToday = () => {
    const performReset = () => {
      PlannerStore.batchUpdate(
        entries.map((e) => ({
          id: e.id,
          data: {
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
            subject: ""
          }
        }))
      );
      setEntries(PlannerStore.listByDate(currentDate));
      setToastMessage("برنامه امروز با موفقیت صفر و بازنشانی شد.");
    };

    if (!safeMode) {
      performReset();
      return;
    }

    setConfirmConfig({
      isOpen: true,
      title: "صفر کردن و ریست برنامه امروز",
      description: "آیا از صفر کردن برنامه‌ریزی امروز مطمئن هستید؟ تمام تایم‌های واقعی، برنامه‌ریزی‌ها، تیک‌ها و موضوعات امروز پاک شده و صفر خواهند شد.",
      confirmText: "ریست قطعی برنامه امروز",
      requireCountdown: true,
      onConfirm: () => {
        performReset();
        setConfirmConfig(null);
      }
    });
  };

  // ذخیره ساختار روز جاری به عنوان یک پریست جدید
  const handleSaveAsPreset = () => {
    if (!newPresetName.trim()) {
      setSavePresetError("لطفاً یک نام معتبر برای قالب انتخاب کنید.");
      return;
    }
    
    const currentSlots = entries.map(e => ({
      time_slot: e.time_slot,
      is_checked: false,
      plan_main: e.plan_main,
      plan_extra: e.plan_extra || "",
      plan_side: e.plan_side,
      plan_rest: e.plan_rest,
      plan_music: e.plan_music || "",
      actual_main: "",
      actual_extra: "",
      actual_side: "",
      actual_rest: "",
      actual_music: "",
      subject: e.subject,
      order: e.order
    }));

    PlannerPresetStore.save(newPresetName.trim(), currentSlots);
    setNewPresetName("");
    setSavePresetError("");
    setShowSavePresetModal(false);
    setToastMessage("قالب با موفقیت ذخیره شد! این الگو اکنون در سیستم شما ثبت گردید.");
  };

  // بارگذاری پریست انتخاب شده روی روز جاری با تاییدیه ایمن سفارشی در صورت روشن بودن حالت اطمینان
  const handleLoadPreset = (preset: PlannerPreset) => {
    const performLoad = () => {
      // نگاشت اسلات‌ها جهت ریست تیک‌ها و زمان‌های واقعی
      const loadedSlots = preset.slots.map(slot => ({
        ...slot,
        is_checked: false,
        actual_main: "",
        actual_extra: "",
        actual_side: "",
        actual_rest: "",
        actual_music: "",
      }));

      // جایگزینی فله‌ای و اتمیک با سرعت بالا بدون تحریک لوپ رندرینگ
      PlannerStore.replaceDayEntries(currentDate, loadedSlots);

      // نشان‌گذاری روز جاری به عنوان دارای قالب شخصی اعمال شده دستی
      localStorage.setItem(`focusflow_custom_applied_${currentDate}`, preset.id);

      // ریلود مجدد وضعیت
      setEntries(PlannerStore.listByDate(currentDate));
      setToastMessage(`قالب "${preset.name}" با موفقیت فقط روی روز جاری اعمال گردید.`);
    };

    if (!safeMode) {
      performLoad();
      return;
    }

    setConfirmConfig({
      isOpen: true,
      title: `بارگذاری قالب "${preset.name}"`,
      description: `آیا مایلید قالب برنامه‌ریزی "${preset.name}" را فقط روی روز جاری بارگذاری و اعمال کنید؟ این کار برنامه‌ریزی روز جاری را کاملاً بازنویسی خواهد کرد.`,
      confirmText: "بارگذاری و اعمال الگو",
      requireCountdown: false, // بارگذاری تخریبی برای دیتابیس کلی نیست، تاییدیه فوری کافیست
      onConfirm: () => {
        performLoad();
        setConfirmConfig(null);
      }
    });
  };

  // تنظیم قالب به عنوان الگوی پیش‌فرض و اعمال ریل تایم روی روز جاری (در صورت عدم سفارشی‌سازی) و آینده
  const handleSetDefaultPreset = (presetId: string, name: string) => {
    localStorage.setItem("focusflow_active_preset_id", presetId);
    setActivePresetId(presetId);
    
    const foundPreset = presets.find((p) => p.id === presetId);
    const slots = foundPreset ? foundPreset.slots : [];

    // بررسی کنیم که آیا روز جاری قبلاً الگوی دستی بر روی آن اعمال شده است یا خیر
    const hasCustomAppliedCurrent = !!localStorage.getItem(`focusflow_custom_applied_${currentDate}`);

    if (!hasCustomAppliedCurrent) {
      const loadedSlots = slots.map((slot, index) => ({
        time_slot: slot.time_slot || "00:00 - 00:00",
        is_checked: false,
        plan_main: slot.plan_main || "",
        plan_extra: slot.plan_extra || "",
        plan_side: slot.plan_side || "",
        plan_rest: slot.plan_rest || "",
        plan_music: slot.plan_music || "",
        actual_main: "",
        actual_extra: "",
        actual_side: "",
        actual_rest: "",
        actual_music: "",
        subject: slot.subject || "",
        order: slot.order !== undefined ? slot.order : index
      }));

      // جایگزینی فله‌ای روی روز جاری در استور
      PlannerStore.replaceDayEntries(currentDate, loadedSlots);
    }
    
    // پاکسازی خودکار روزهای آینده که دست‌نخورده و فاقد قالب اعمالی دستی هستند
    PlannerStore.clearUntouchedFutureDays(getGregorianToday());
    
    // بروزرسانی رکوردهای روز جاری در استیت
    setEntries(PlannerStore.listByDate(currentDate));
    
    setToastMessage(`قالب "${name}" با موفقیت به عنوان الگوی پیش‌فرض ثبت شد و تغییرات فوراً اعمال گردید.`);
  };

  // بازنشانی به زمان‌بندی کالیبره سیستم
  const handleClearDefaultPreset = () => {
    localStorage.setItem("focusflow_active_preset_id", "default");
    setActivePresetId("default");
    
    // پاکسازی خودکار روزهای آینده که دست‌نخورده و سفید هستند
    PlannerStore.clearUntouchedFutureDays(getGregorianToday());
    
    // بروزرسانی رکوردهای روز انتخابی فعلی
    setEntries(PlannerStore.listByDate(currentDate));
    
    setToastMessage("الگوی پیش‌فرض غیرفعال شد. روزهای جدید اکنون با بازه‌های استاندارد سیستم مقداردهی خواهند شد.");
  };

  // حذف فیزیکی یک پریست (قالب) با قانون ۳ ثانیه انتظار در صورت روشن بودن حالت اطمینان
  const handleDeletePreset = (id: string, name: string) => {
    const performDelete = () => {
      PlannerPresetStore.delete(id);
      if (id === activePresetId) {
        localStorage.setItem("focusflow_active_preset_id", "default");
        setActivePresetId("default");
      }
    };

    if (!safeMode) {
      performDelete();
      setToastMessage(`قالب "${name}" با موفقیت حذف گردید.`);
      return;
    }
    setConfirmConfig({
      isOpen: true,
      title: "حذف قالب برنامه‌ریزی (پریست)",
      description: `آیا مطمئن هستید که می‌خواهید قالب برنامه‌ریزی "${name}" را برای همیشه حذف کنید؟ این قالب دیگر در بخش الگوهای شما در دسترس نخواهد بود.`,
      confirmText: "حذف قطعی قالب",
      requireCountdown: true,
      onConfirm: () => {
        performDelete();
        setConfirmConfig(null);
        setToastMessage(`قالب "${name}" با موفقیت حذف گردید.`);
      }
    });
  };

  // محاسبه خلاصه آمارهای روز جاری با تفکیک مطالعه اصلی، امور جانبی و استراحت
  const dayKpis = useMemo(() => computePlannerDayKpis(entries), [entries]);

  const totalUsefulHeroColorClass = useMemo(() => {
    if (dayKpis.totalUsefulPct === null || dayKpis.totalUsefulPct <= 0) return "";
    if (dayKpis.totalUsefulPct >= globalThreshold) return "text-emerald-400";
    if (dayKpis.totalUsefulPct >= 40) return "text-amber-400";
    return "text-rose-400";
  }, [dayKpis.totalUsefulPct, globalThreshold]);

  const totalUsefulHeroBarColor = useMemo(() => {
    if (dayKpis.totalUsefulPct === null || dayKpis.totalUsefulPct <= 0) return "transparent";
    if (dayKpis.totalUsefulPct >= globalThreshold) return "#10b981";
    if (dayKpis.totalUsefulPct >= 40) return "#f59e0b";
    return "#f43f5e";
  }, [dayKpis.totalUsefulPct, globalThreshold]);

  // نقشه پیش‌محاسبه درصد تحقق روزانه (بر پایه جمع کار مفید اصلی + ستون سوم) برای درج زیر روزهای تقویم جلالی
  const adherenceMap = useMemo(() => {
    const allEntries = getAllPlannerEntriesRaw();
    const map: Record<string, { plan: number; actual: number }> = {};
    allEntries.forEach(entry => {
      const pm = parseMinutesValue(entry.plan_main) + parseMinutesValue(entry.plan_extra);
      const am = parseMinutesValue(entry.actual_main) + parseMinutesValue(entry.actual_extra);
      
      if (!map[entry.date]) {
        map[entry.date] = { plan: 0, actual: 0 };
      }
      map[entry.date].plan += pm;
      map[entry.date].actual += am;
    });

    const finalMap: Record<string, number> = {};
    Object.entries(map).forEach(([date, val]) => {
      if (val.plan > 0) {
        finalMap[date] = Math.min(100, Math.round((val.actual / val.plan) * 100));
      } else {
        finalMap[date] = val.actual > 0 ? 100 : 0;
      }
    });
    return finalMap;
  }, [entries]);

  return (
    <div className="space-y-6 max-w-[1260px] mx-auto px-2 sm:px-5 pb-8" dir="rtl">
      {/* نوار فرمان یکپارچه بالای پلنر */}
      <div
        className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b"
        style={{ borderColor: hairline }}
      >
        {/* سوییچ سگمنت‌شده نما */}
        <div
          className="inline-flex items-center p-1 rounded-xl border self-start"
          style={{ borderColor: hairline, backgroundColor: subtleSurface }}
        >
          <button
            type="button"
            onClick={() => setActiveTab("planner")}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all duration-150 flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === "planner"
                ? "bg-indigo-600 text-white shadow-sm"
                : "hover:opacity-90"
            }`}
            style={{ color: activeTab === "planner" ? "#ffffff" : fgMuted }}
          >
            <Calendar className="h-3.5 w-3.5" strokeWidth={1.85} />
            <span>دفتر روزانه</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("stats")}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all duration-150 flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === "stats"
                ? "bg-indigo-600 text-white shadow-sm"
                : "hover:opacity-90"
            }`}
            style={{ color: activeTab === "stats" ? "#ffffff" : fgMuted }}
          >
            <BarChart3 className="h-3.5 w-3.5" strokeWidth={1.85} />
            <span>گزارش و آمار</span>
          </button>
        </div>

        {/* ناوبری تاریخ و تنظیم حد نصاب */}
        {activeTab === "planner" && (
          <div className="flex flex-wrap items-center gap-2 justify-between sm:justify-end">
            <div
              className="inline-flex items-center rounded-xl border overflow-hidden"
              style={{ borderColor: hairline, backgroundColor: elevatedSurface }}
            >
              <button
                type="button"
                onClick={handleNextDay}
                className="p-2 transition-colors hover:bg-indigo-500/10 cursor-pointer"
                style={{ color: fgMuted }}
                title="روز بعد"
                aria-label="روز بعد"
              >
                <ChevronRight className="h-4 w-4" strokeWidth={1.85} />
              </button>

              <div
                className="px-3.5 py-1.5 text-xs font-semibold min-w-[164px] text-center border-x whitespace-nowrap tabular-nums"
                style={{ borderColor: hairline, color: fg }}
              >
                {toShamsi(currentDate)}
              </div>

              <button
                type="button"
                onClick={handlePrevDay}
                className="p-2 transition-colors hover:bg-indigo-500/10 cursor-pointer"
                style={{ color: fgMuted }}
                title="روز قبل"
                aria-label="روز قبل"
              >
                <ChevronLeft className="h-4 w-4" strokeWidth={1.85} />
              </button>
            </div>

            {currentDate !== getGregorianToday() && (
              <button
                type="button"
                onClick={handleGoToToday}
                className="px-3 py-2 rounded-xl text-xs font-semibold bg-indigo-500/12 text-indigo-400 hover:bg-indigo-500/20 border border-indigo-500/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                امروز
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setThresholdInput(globalThreshold.toString());
                setShowThresholdModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-medium transition-colors hover:bg-indigo-500/10 whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
              style={{ borderColor: hairline, backgroundColor: subtleSurface, color: fgMuted }}
              title="تنظیم درصد قبولی برای کل پلنر"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-amber-400" strokeWidth={1.85} />
              <span>حد نصاب {toPersianDigits(globalThreshold)}٪</span>
            </button>

            <button
              type="button"
              onClick={handleToggleColorLanes}
              aria-label="نمایش رنگی ستون‌ها"
              aria-pressed={showColorLanes}
              title="نمایش رنگی ستون‌ها"
              className="inline-flex items-center justify-center p-2 rounded-xl border transition-colors hover:bg-indigo-500/10 shrink-0 cursor-pointer"
              style={{
                borderColor: showColorLanes ? "rgba(99,102,241,0.45)" : hairline,
                backgroundColor: showColorLanes ? "rgba(99,102,241,0.12)" : subtleSurface,
                color: showColorLanes ? (isDark ? "#a5b4fc" : "#4f46e5") : fgMuted,
              }}
            >
              <Palette className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        )}
      </div>

      <AnimatePresence mode="wait">
        {activeTab === "planner" ? (
          <motion.div
            key="planner-tab"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.15 }}
            className="space-y-5"
          >
            {/* نوار شاخص‌های کلیدی یکپارچه با تفکیک مطالعه اصلی، امور جانبی و استراحت */}
            <div
              className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 rounded-2xl border overflow-hidden"
              style={{
                borderColor: hairline,
                backgroundColor: elevatedSurface,
                boxShadow: isDark
                  ? "0 14px 34px -24px rgba(0,0,0,0.85)"
                  : "0 10px 28px -20px rgba(15,23,42,0.12)"
              }}
            >
              {/* ۱. اصلی */}
              <div
                className="relative px-4 py-3.5 border-b lg:border-b-0 border-l flex flex-col justify-between"
                style={{ borderColor: hairline }}
              >
                <div className="flex items-center justify-between gap-1 text-[11px] font-medium" style={{ color: fgMuted }}>
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: colThemes.main.hex }} />
                    <span className="truncate">اصلی</span>
                  </span>
                  <span
                    className={`font-mono tabular-nums font-semibold shrink-0 ${dayKpis.mainPct !== null ? colThemes.main.textClass : ""}`}
                    style={dayKpis.mainPct === null ? { color: fgMuted } : undefined}
                  >
                    {dayKpis.mainPct !== null ? `${toPersianDigits(dayKpis.mainPct)}٪` : "—"}
                  </span>
                </div>
                <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
                  <span className={`text-xl font-bold ${colThemes.main.textClass}`}>
                    {toPersianDigits(dayKpis.actualMain)}
                  </span>
                  <span className="text-[11px]" style={{ color: fgMuted }}>
                    از {toPersianDigits(dayKpis.planMain)} دقیقه
                  </span>
                </div>
                <div className="absolute bottom-0 right-0 left-0 h-[2px]" style={{ backgroundColor: subtleSurface }}>
                  <div
                    className="h-full transition-all duration-300"
                    style={{ backgroundColor: colThemes.main.hex, width: `${dayKpis.mainPct ?? 0}%` }}
                  />
                </div>
              </div>

              {/* ۲. امور جانبی */}
              <div
                className="relative px-4 py-3.5 border-b lg:border-b-0 md:border-l flex flex-col justify-between"
                style={{ borderColor: hairline }}
              >
                <div className="flex items-center justify-between gap-1 text-[11px] font-medium" style={{ color: fgMuted }}>
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: colThemes.extra.hex }} />
                    <span className="truncate">{extraColLabel}</span>
                  </span>
                  <span
                    className={`font-mono tabular-nums font-semibold shrink-0 ${dayKpis.extraPct !== null ? colThemes.extra.textClass : ""}`}
                    style={dayKpis.extraPct === null ? { color: fgMuted } : undefined}
                  >
                    {dayKpis.extraPct !== null ? `${toPersianDigits(dayKpis.extraPct)}٪` : "—"}
                  </span>
                </div>
                <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
                  <span className={`text-xl font-bold ${colThemes.extra.textClass}`}>
                    {toPersianDigits(dayKpis.actualExtra)}
                  </span>
                  <span className="text-[11px]" style={{ color: fgMuted }}>
                    از {toPersianDigits(dayKpis.planExtra)} دقیقه
                  </span>
                </div>
                <div className="absolute bottom-0 right-0 left-0 h-[2px]" style={{ backgroundColor: subtleSurface }}>
                  <div
                    className="h-full transition-all duration-300"
                    style={{ backgroundColor: colThemes.extra.hex, width: `${dayKpis.extraPct ?? 0}%` }}
                  />
                </div>
              </div>

              {/* ۳. استراحت */}
              <div
                className="relative px-4 py-3.5 border-b lg:border-b-0 border-l md:border-l-0 lg:border-l flex flex-col justify-between"
                style={{ borderColor: hairline }}
              >
                <div className="flex items-center justify-between gap-1 text-[11px] font-medium" style={{ color: fgMuted }}>
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: colThemes.rest.hex }} />
                    <span className="truncate">استراحت</span>
                  </span>
                  <span
                    className={`font-mono tabular-nums font-semibold shrink-0 ${dayKpis.restPct !== null ? colThemes.rest.textClass : ""}`}
                    style={dayKpis.restPct === null ? { color: fgMuted } : undefined}
                  >
                    {dayKpis.restPct !== null ? `${toPersianDigits(dayKpis.restPct)}٪` : "—"}
                  </span>
                </div>
                <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
                  <span className={`text-xl font-bold ${colThemes.rest.textClass}`}>
                    {toPersianDigits(dayKpis.actualRest)}
                  </span>
                  <span className="text-[11px]" style={{ color: fgMuted }}>
                    از {toPersianDigits(dayKpis.planRest)} دقیقه
                  </span>
                </div>
                <div className="absolute bottom-0 right-0 left-0 h-[2px]" style={{ backgroundColor: subtleSurface }}>
                  <div
                    className="h-full transition-all duration-300"
                    style={{ backgroundColor: colThemes.rest.hex, width: `${dayKpis.restPct ?? 0}%` }}
                  />
                </div>
              </div>

              {/* ۴. تحقق هدف روز (کل مفید) */}
              <div
                className="relative px-4 py-3.5 border-b md:border-b-0 md:border-l flex flex-col justify-between"
                style={{ borderColor: hairline }}
              >
                <div className="flex items-center justify-between gap-1 text-[11px] font-medium" style={{ color: fgMuted }}>
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="h-1.5 w-1.5 rounded-full shrink-0"
                      style={{
                        backgroundColor:
                          dayKpis.totalUsefulPct === null || dayKpis.totalUsefulPct <= 0
                            ? fgMuted
                            : totalUsefulHeroBarColor,
                      }}
                    />
                    <span className="truncate">تحقق هدف روز</span>
                  </span>
                  <span className="text-[10.5px] shrink-0" style={{ color: fgMuted }}>
                    کل مفید
                  </span>
                </div>
                <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
                  <span
                    className={`text-xl font-bold font-mono ${totalUsefulHeroColorClass}`}
                    style={totalUsefulHeroColorClass ? undefined : { color: fgMuted }}
                  >
                    {dayKpis.totalUsefulPct !== null ? `${toPersianDigits(dayKpis.totalUsefulPct)}٪` : "—"}
                  </span>
                </div>
                <div
                  className="mt-1.5 pt-1.5 border-t flex items-center justify-between gap-2 text-[10.5px] font-mono tabular-nums"
                  style={{ borderColor: hairline, color: fgMuted }}
                >
                  <span className="whitespace-nowrap">
                    اصلی: {dayKpis.mainPct !== null ? `${toPersianDigits(dayKpis.mainPct)}٪` : "—"}
                  </span>
                  <span className="truncate">
                    {extraColLabel}: {dayKpis.extraPct !== null ? `${toPersianDigits(dayKpis.extraPct)}٪` : "—"}
                  </span>
                </div>
                <div className="absolute bottom-0 right-0 left-0 h-[2px]" style={{ backgroundColor: subtleSurface }}>
                  <div
                    className="h-full transition-all duration-300"
                    style={{
                      backgroundColor: totalUsefulHeroBarColor,
                      width: `${dayKpis.totalUsefulPct ?? 0}%`,
                    }}
                  />
                </div>
              </div>

              {/* ۵. بازه‌های کامل‌شده */}
              <div className="relative px-4 py-3.5 col-span-2 md:col-span-1 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-1 text-[11px] font-medium" style={{ color: fgMuted }}>
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span className="h-1.5 w-1.5 rounded-full shrink-0 bg-violet-500" />
                    <span className="truncate">بازه‌های کامل‌شده</span>
                  </span>
                  <span className="font-mono tabular-nums font-semibold shrink-0 text-violet-400">
                    {dayKpis.completedSlotsPct !== null ? `${toPersianDigits(dayKpis.completedSlotsPct)}٪` : "—"}
                  </span>
                </div>
                <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
                  <span className="text-xl font-bold" style={{ color: fg }}>
                    {toPersianDigits(dayKpis.checkedCount)}
                  </span>
                  <span className="text-[11px]" style={{ color: fgMuted }}>
                    از {toPersianDigits(dayKpis.totalSlots)} بازه
                  </span>
                </div>
                <div className="absolute bottom-0 right-0 left-0 h-[2px]" style={{ backgroundColor: subtleSurface }}>
                  <div
                    className="h-full bg-violet-500 transition-all duration-300"
                    style={{ width: `${dayKpis.completedSlotsPct ?? 0}%` }}
                  />
                </div>
              </div>
            </div>

            {/* جدول برنامه‌ریزی روزانه */}
            <div
              className="rounded-2xl border relative overflow-hidden"
              style={{
                borderColor: hairline,
                backgroundColor: elevatedSurface,
                boxShadow: isDark
                  ? "0 20px 50px -28px rgba(0,0,0,0.9)"
                  : "0 14px 36px -22px rgba(15,23,42,0.12)"
              }}
            >
              <div className="w-full overflow-x-auto">
                <table className="w-full min-w-[700px] lg:min-w-0 lg:table-fixed text-right border-collapse">
                  <thead>
                    <tr
                      className="border-b text-[11px] font-semibold select-none"
                      style={{ borderColor: hairline, backgroundColor: cardBg, color: fgMuted }}
                    >
                      <th
                        rowSpan={2}
                        className="py-2.5 px-1 text-center w-9 min-w-[2.25rem]"
                        style={{ backgroundColor: cardBg }}
                        title="افزودن بازه بین سطرها"
                      >
                        +
                      </th>
                      <th
                        rowSpan={2}
                        className="py-2.5 px-1 text-center w-[4.75rem] min-w-[4.75rem]"
                        style={{ backgroundColor: cardBg }}
                      >
                        وضعیت
                      </th>
                      <th
                        rowSpan={2}
                        className="py-2.5 px-1 text-center w-24 min-w-[6rem] whitespace-nowrap"
                        style={{ backgroundColor: cardBg }}
                      >
                        بازه زمانی
                      </th>
                      <th
                        colSpan={3}
                        className="py-1.5 px-1 text-center border-x border-b text-[10.5px] font-bold tracking-tight"
                        style={{
                          backgroundColor: cardBg,
                          borderRightColor: isDark ? "rgba(255,255,255,0.10)" : "rgba(15,23,42,0.10)",
                          borderLeftColor: isDark ? "rgba(255,255,255,0.22)" : "rgba(15,23,42,0.22)",
                          borderBottomColor: hairline,
                          color: fg,
                        }}
                      >
                        برنامه
                      </th>
                      <th
                        colSpan={3}
                        className="py-1.5 px-1 text-center border-l border-b text-[10.5px] font-bold tracking-tight"
                        style={{
                          backgroundColor: cardBg,
                          borderLeftColor: isDark ? "rgba(255,255,255,0.10)" : "rgba(15,23,42,0.10)",
                          borderBottomColor: hairline,
                          color: fg,
                        }}
                      >
                        واقعی
                      </th>
                      <th
                        rowSpan={2}
                        className="py-2.5 px-3 min-w-[12rem] lg:min-w-0 lg:w-auto"
                        style={{ backgroundColor: cardBg }}
                      >
                        موضوع و فعالیت
                      </th>
                      <th
                        rowSpan={2}
                        className="py-2.5 px-1 text-center w-12 min-w-[3rem]"
                        style={{ backgroundColor: cardBg }}
                      >
                        حذف
                      </th>
                    </tr>
                    <tr
                      className="border-b text-[11px] font-semibold select-none"
                      style={{ borderColor: hairline, backgroundColor: cardBg, color: fgMuted }}
                    >
                      <th
                        className={`py-1.5 px-1 text-center border-x border-b-2 w-[3.75rem] min-w-[3.75rem] max-w-[3.75rem] ${showColorLanes ? colThemes.main.textClass : ""}`}
                        style={{
                          backgroundColor: cardBg,
                          borderRightColor: isDark ? "rgba(255,255,255,0.10)" : "rgba(15,23,42,0.10)",
                          borderLeftColor: isDark ? "rgba(255,255,255,0.10)" : "rgba(15,23,42,0.10)",
                          borderBottomColor: `rgba(${colThemes.main.rgb}, 0.75)`,
                        }}
                        title="برنامه · اصلی"
                      >
                        <span className="block truncate mx-auto leading-tight">اصلی</span>
                      </th>
                      <th
                        className={`py-1.5 px-1 text-center border-l border-b-2 w-[3.75rem] min-w-[3.75rem] max-w-[3.75rem] ${showColorLanes ? colThemes.extra.textClass : ""}`}
                        style={{
                          backgroundColor: cardBg,
                          borderLeftColor: isDark ? "rgba(255,255,255,0.10)" : "rgba(15,23,42,0.10)",
                          borderBottomColor: `rgba(${colThemes.extra.rgb}, 0.75)`,
                        }}
                        title={`برنامه · ${extraColLabel}`}
                      >
                        <span className="block truncate mx-auto leading-tight">{extraColLabel}</span>
                      </th>
                      <th
                        className={`py-1.5 px-1 text-center border-l border-b-2 w-[3.75rem] min-w-[3.75rem] max-w-[3.75rem] ${showColorLanes ? colThemes.rest.textClass : ""}`}
                        style={{
                          backgroundColor: cardBg,
                          borderLeftColor: isDark ? "rgba(255,255,255,0.22)" : "rgba(15,23,42,0.22)",
                          borderBottomColor: `rgba(${colThemes.rest.rgb}, 0.75)`,
                        }}
                        title="برنامه · استراحت"
                      >
                        <span className="block truncate mx-auto leading-tight">استراحت</span>
                      </th>
                      <th
                        className={`py-1.5 px-1 text-center border-l border-b-2 w-[3.75rem] min-w-[3.75rem] max-w-[3.75rem] ${showColorLanes ? colThemes.main.textClass : ""}`}
                        style={{
                          backgroundColor: cardBg,
                          borderLeftColor: isDark ? "rgba(255,255,255,0.10)" : "rgba(15,23,42,0.10)",
                          borderBottomColor: `rgba(${colThemes.main.rgb}, 0.75)`,
                        }}
                        title="واقعی · اصلی"
                      >
                        <span className="block truncate mx-auto leading-tight">اصلی</span>
                      </th>
                      <th
                        className={`py-1.5 px-1 text-center border-l border-b-2 w-[3.75rem] min-w-[3.75rem] max-w-[3.75rem] ${showColorLanes ? colThemes.extra.textClass : ""}`}
                        style={{
                          backgroundColor: cardBg,
                          borderLeftColor: isDark ? "rgba(255,255,255,0.10)" : "rgba(15,23,42,0.10)",
                          borderBottomColor: `rgba(${colThemes.extra.rgb}, 0.75)`,
                        }}
                        title={`واقعی · ${extraColLabel}`}
                      >
                        <span className="block truncate mx-auto leading-tight">{extraColLabel}</span>
                      </th>
                      <th
                        className={`py-1.5 px-1 text-center border-l border-b-2 w-[3.75rem] min-w-[3.75rem] max-w-[3.75rem] ${showColorLanes ? colThemes.rest.textClass : ""}`}
                        style={{
                          backgroundColor: cardBg,
                          borderLeftColor: isDark ? "rgba(255,255,255,0.10)" : "rgba(15,23,42,0.10)",
                          borderBottomColor: `rgba(${colThemes.rest.rgb}, 0.75)`,
                        }}
                        title="واقعی · استراحت"
                      >
                        <span className="block truncate mx-auto leading-tight">استراحت</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody
                    ref={tbodyRef}
                    onFocusCapture={(e) => {
                      const target = e.target as HTMLElement | null;
                      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
                        if (blurLockTimerRef.current !== null) {
                          window.clearTimeout(blurLockTimerRef.current);
                          blurLockTimerRef.current = null;
                        }
                        setIsTableEditing(true);
                      }
                    }}
                    onBlurCapture={() => {
                      if (blurLockTimerRef.current !== null) {
                        window.clearTimeout(blurLockTimerRef.current);
                      }
                      blurLockTimerRef.current = window.setTimeout(() => {
                        const activeEl = document.activeElement as HTMLElement | null;
                        const stillInInput = Boolean(
                          activeEl &&
                          tbodyRef.current?.contains(activeEl) &&
                          (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA" || activeEl.tagName === "SELECT")
                        );
                        setIsTableEditing(stillInInput);
                      }, 80);
                    }}
                  >
                    {entries.map((entry, rowIndex) => {
                      // محاسبه دقیق تداخل زمانی با احتساب ستون سوم
                      const slotDur = parseTimeSlotDuration(entry.time_slot);
                      const planMainMinutes = parseMinutesValue(entry.plan_main);
                      const planExtraMinutes = parseMinutesValue(entry.plan_extra);
                      const planRestMinutes = parseMinutesValue(entry.plan_rest, true);
                      const plannedSum = planMainMinutes + planExtraMinutes + planRestMinutes;
                      const actualSum =
                        parseMinutesValue(entry.actual_main) +
                        parseMinutesValue(entry.actual_extra) +
                        parseMinutesValue(entry.actual_rest, true);

                      const isTimerRunningThis = activeTimer?.entryId === entry.id;
                      const rowLane =
                        isTimerRunningThis && activeTimer?.targetLane
                          ? activeTimer.targetLane
                          : resolvePlannerTimerLane(entry);

                      const targetDurationMins = (isTimerRunningThis && activeTimer?.targetDurationMinutes)
                        ? activeTimer.targetDurationMinutes
                        : (planMainMinutes > 0
                            ? planMainMinutes
                            : planExtraMinutes > 0
                              ? planExtraMinutes
                              : planRestMinutes > 0
                                ? planRestMinutes
                                : (slotDur > 0 ? slotDur : 60));

                      const effectiveThreshold = entry.custom_threshold ?? globalThreshold;

                      const slotEnded = hasTimeSlotEnded(entry.time_slot, currentDate, nowTime);
                      const canCountRestActual =
                        entry.is_checked ||
                        (entry.elapsed_seconds || 0) > 0 ||
                        isTimerRunningThis ||
                        !slotEnded;

                      const laneActualMinutes =
                        rowLane === "extra"
                          ? parseMinutesValue(entry.actual_extra)
                          : rowLane === "rest"
                            ? (canCountRestActual ? parseMinutesValue(entry.actual_rest, true) : 0)
                            : parseMinutesValue(entry.actual_main);
                      let totalWorkedSeconds = Math.max(laneActualMinutes * 60, entry.elapsed_seconds || 0);

                      if (isTimerRunningThis && activeTimer) {
                        const elapsedNow = Math.floor((Date.now() - activeTimer.startedAt) / 1000);
                        totalWorkedSeconds = activeTimer.accumulatedSeconds + Math.max(0, elapsedNow);
                      }

                      const targetTotalSeconds = targetDurationMins * 60;
                      const progressPercent = targetTotalSeconds > 0
                        ? Math.min(100, Math.floor((totalWorkedSeconds / targetTotalSeconds) * 100))
                        : 0;
                      const isPassedThreshold = progressPercent >= effectiveThreshold;

                      // بررسی نشست‌های موقت و پاز شده
                      const isPartialSession = isTimerRunningThis || ((entry.elapsed_seconds || 0) > 0 && !isPassedThreshold);

                      // بررسی دقیق مطابقت با طول بازه
                      const planExceeded = slotDur > 0 && plannedSum > slotDur;
                      const planDeficit = slotDur > 0 && plannedSum > 0 && plannedSum < slotDur && Math.abs(plannedSum - slotDur) > 2;
                      const actualExceeded = slotDur > 0 && actualSum > slotDur;
                      const actualDeficit = !isPartialSession && entry.is_checked && slotDur > 0 && plannedSum > 0 && actualSum > 0 && actualSum < plannedSum && Math.abs(actualSum - plannedSum) > 2;
                      const hasConflict = planExceeded || planDeficit || actualExceeded || actualDeficit;

                      const isOpenUpwards = entries.length > 2 && rowIndex >= entries.length - 2;
                      const isCurrentSlot = isSlotCurrentTime(entry.time_slot, currentDate, nowTime);
                      const missedWork = isMissedWorkSlot(entry, currentDate, nowTime, activeTimer?.entryId);
                      const hasProgressOrWarning = progressPercent > 0 || missedWork;

                      const rowGridHairline = isDark
                        ? missedWork
                          ? "rgba(255,228,230,0.22)"
                          : hasProgressOrWarning
                            ? "rgba(255,255,255,0.18)"
                            : "rgba(255,255,255,0.10)"
                        : missedWork
                          ? "rgba(190,18,60,0.22)"
                          : hasProgressOrWarning
                            ? "rgba(15,23,42,0.18)"
                            : "rgba(15,23,42,0.10)";
                      const planActualDivider = isDark
                        ? missedWork
                          ? "rgba(255,228,230,0.32)"
                          : "rgba(255,255,255,0.22)"
                        : missedWork
                          ? "rgba(190,18,60,0.30)"
                          : "rgba(15,23,42,0.22)";

                      const progressColorRgba = isPassedThreshold
                        ? "rgba(16, 185, 129, 0.11)"
                        : progressPercent >= 40
                          ? "rgba(245, 158, 11, 0.11)"
                          : "rgba(244, 63, 94, 0.11)";

                      const progressFill = progressPercent > 0
                        ? `linear-gradient(to left, ${progressColorRgba} ${progressPercent}%, transparent ${progressPercent}%)`
                        : undefined;

                      const missedRowHatch = isDark
                        ? "repeating-linear-gradient(-45deg, rgba(244, 63, 94, 0.22) 0 6px, rgba(244, 63, 94, 0.08) 6px 12px), linear-gradient(rgba(190, 18, 60, 0.24), rgba(159, 18, 57, 0.24))"
                        : "repeating-linear-gradient(-45deg, rgba(244, 63, 94, 0.16) 0 6px, rgba(244, 63, 94, 0.05) 6px 12px), linear-gradient(rgba(244, 63, 94, 0.10), rgba(244, 63, 94, 0.10))";

                      const rowBackground = missedWork
                        ? progressFill
                          ? `${progressFill}, ${missedRowHatch}`
                          : missedRowHatch
                        : progressFill && isCurrentSlot
                          ? `${progressFill}, linear-gradient(rgba(59, 130, 246, 0.06), rgba(59, 130, 246, 0.06))`
                          : progressFill
                            ? progressFill
                            : isCurrentSlot
                              ? "rgba(59, 130, 246, 0.06)"
                              : undefined;

                      const numericCols: Array<{
                        field: "plan_main" | "plan_extra" | "plan_rest" | "actual_main" | "actual_extra" | "actual_rest";
                        colIndex: number;
                        theme: typeof colThemes.main;
                        isPlanned: boolean;
                        value: string;
                        borderRightColor?: string;
                        borderLeftColor: string;
                      }> = [
                        {
                          field: "plan_main",
                          colIndex: 1,
                          theme: colThemes.main,
                          isPlanned: true,
                          value: entry.plan_main,
                          borderRightColor: rowGridHairline,
                          borderLeftColor: rowGridHairline,
                        },
                        {
                          field: "plan_extra",
                          colIndex: 2,
                          theme: colThemes.extra,
                          isPlanned: true,
                          value: entry.plan_extra || "",
                          borderLeftColor: rowGridHairline,
                        },
                        {
                          field: "plan_rest",
                          colIndex: 3,
                          theme: colThemes.rest,
                          isPlanned: true,
                          value: entry.plan_rest,
                          borderLeftColor: planActualDivider,
                        },
                        {
                          field: "actual_main",
                          colIndex: 4,
                          theme: colThemes.main,
                          isPlanned: false,
                          value: entry.actual_main,
                          borderLeftColor: rowGridHairline,
                        },
                        {
                          field: "actual_extra",
                          colIndex: 5,
                          theme: colThemes.extra,
                          isPlanned: false,
                          value: entry.actual_extra || "",
                          borderLeftColor: rowGridHairline,
                        },
                        {
                          field: "actual_rest",
                          colIndex: 6,
                          theme: colThemes.rest,
                          isPlanned: false,
                          value: entry.actual_rest,
                          borderLeftColor: rowGridHairline,
                        },
                      ];

                      return (
                        <tr
                          key={entry.id}
                          id={`planner-row-${entry.id}`}
                          className={`border-b last:border-0 transition-colors duration-150 group align-middle relative ${
                            missedWork
                              ? isDark
                                ? "hover:bg-white/[0.04]"
                                : "hover:bg-rose-500/[0.06]"
                              : isDark
                                ? "hover:bg-white/[0.03]"
                                : "hover:bg-slate-900/[0.025]"
                          }`}
                          style={{
                            borderColor: missedWork
                              ? isDark
                                ? "rgba(244, 63, 94, 0.35)"
                                : "rgba(225, 29, 72, 0.28)"
                              : hairline,
                            background: rowBackground,
                            boxShadow: isCurrentSlot
                              ? "inset -3px 0 0 #3b82f6"
                              : missedWork
                                ? isDark
                                  ? "inset -4px 0 0 #f43f5e"
                                  : "inset -4px 0 0 #e11d48"
                                : undefined,
                          }}
                        >
                          {/* درج سطر مابین */}
                          <td className="py-1.5 px-1 text-center relative w-9 min-w-[2.25rem]">
                            <button
                              type="button"
                              onClick={() => handleInsertRowBetween(rowIndex, entry.id)}
                              className={`relative z-10 p-1.5 rounded-lg hover:bg-emerald-500/15 hover:text-emerald-400 transition-all cursor-pointer inline-flex items-center justify-center ${
                                missedWork ? "opacity-85 group-hover:opacity-100" : "opacity-35 group-hover:opacity-100 focus-visible:opacity-100"
                              }`}
                              style={{ color: missedWork ? (isDark ? "#ffe4e6" : "#881337") : fgMuted }}
                              title={isCurrentSlot ? "بازه هم‌اکنون · افزودن بازه زیر این سطر" : "ایجاد بازه جدید زیر این سطر"}
                            >
                              <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                            </button>
                          </td>

                          {/* وضعیت تیک، تایمر زنده و نشانگر انجام‌نشده */}
                          <td className="py-1.5 px-1 text-center w-[4.75rem] min-w-[4.75rem] relative">
                            <div className="relative z-10 flex flex-col items-center justify-center gap-1">
                              <div className="flex flex-row items-center justify-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleToggleCheck(entry)}
                                  className={`h-6 w-6 rounded-lg border flex items-center justify-center transition-all duration-150 cursor-pointer ${
                                    entry.is_checked
                                      ? "bg-emerald-500 border-emerald-500 text-white shadow-sm"
                                      : "hover:border-emerald-400/70"
                                  }`}
                                  style={{
                                    borderColor: entry.is_checked
                                      ? undefined
                                      : missedWork
                                        ? isDark
                                          ? "rgba(255,228,230,0.38)"
                                          : "rgba(190,18,60,0.35)"
                                        : hairline,
                                    backgroundColor: entry.is_checked
                                      ? undefined
                                      : missedWork
                                        ? isDark
                                          ? "rgba(255,255,255,0.08)"
                                          : "rgba(255,255,255,0.75)"
                                        : undefined,
                                    color: entry.is_checked
                                      ? "#ffffff"
                                      : missedWork
                                        ? isDark
                                          ? "#ffe4e6"
                                          : "#881337"
                                        : fgMuted
                                  }}
                                  title={entry.is_checked ? "تیک‌خورده (کلیک برای لغو)" : "تیک زدن و ثبت اتمام بازه"}
                                >
                                  {entry.is_checked && <Check className="h-3.5 w-3.5" strokeWidth={2.5} />}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleToggleTimer(entry)}
                                  className={`h-6 w-6 rounded-lg border flex items-center justify-center transition-all duration-150 cursor-pointer ${
                                    isTimerRunningThis
                                      ? "bg-amber-500 border-amber-500 text-white shadow-sm"
                                      : "hover:border-amber-400/60 hover:text-amber-400"
                                  }`}
                                  style={{
                                    borderColor: isTimerRunningThis
                                      ? undefined
                                      : missedWork
                                        ? isDark
                                          ? "rgba(255,228,230,0.38)"
                                          : "rgba(190,18,60,0.35)"
                                        : hairline,
                                    backgroundColor: isTimerRunningThis
                                      ? undefined
                                      : missedWork
                                        ? isDark
                                          ? "rgba(255,255,255,0.08)"
                                          : "rgba(255,255,255,0.75)"
                                        : subtleSurface,
                                    color: isTimerRunningThis
                                      ? "#ffffff"
                                      : missedWork
                                        ? isDark
                                          ? "#ffe4e6"
                                          : "#881337"
                                        : fgMuted
                                  }}
                                  title={isTimerRunningThis ? "توقف تایمر و ثبت عملکرد" : "استارت تایمر زنده بازه"}
                                >
                                  {isTimerRunningThis ? (
                                    <Square className="h-2.5 w-2.5 fill-current" strokeWidth={1.75} />
                                  ) : (
                                    <Play className="h-2.5 w-2.5 fill-current" strokeWidth={1.75} />
                                  )}
                                </button>
                              </div>

                              {missedWork && (
                                <span
                                  className={`inline-flex items-center gap-0.5 px-1.5 py-[2px] rounded text-[10px] font-bold border whitespace-nowrap shadow-sm ${
                                    isDark
                                      ? "bg-rose-600 text-white border-rose-300/60"
                                      : "bg-rose-600 text-white border-rose-700"
                                  }`}
                                  title="این بازه کاری برنامه‌ریزی‌شده بدون ثبت عملکرد واقعی به پایان رسیده است"
                                >
                                  <AlertCircle className="h-2.5 w-2.5 shrink-0" strokeWidth={2} />
                                  <span>انجام‌نشده</span>
                                </span>
                              )}
                            </div>
                          </td>

                          {/* بازه زمانی */}
                          <td className="py-1.5 px-1 text-center w-24 min-w-[6rem] whitespace-nowrap relative">
                            <div className="flex items-center justify-center relative z-10">
                              <input
                                type="text"
                                dir="ltr"
                                data-row={rowIndex}
                                data-col={0}
                                onKeyDown={(e) => handleKeyDown(e, rowIndex, 0)}
                                onFocus={(e) => e.target.select()}
                                value={entry.time_slot}
                                onChange={(e) => handleCellChange(entry.id, "time_slot", e.target.value)}
                                placeholder="۰۹:۰۰ - ۱۰:۳۰"
                                className={`w-full bg-transparent border-0 px-0.5 py-1 text-[11.5px] font-mono tabular-nums font-semibold text-center focus:outline-none focus:ring-1 rounded-lg transition-colors ${
                                  missedWork
                                    ? isDark
                                      ? "text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.65)] focus:ring-rose-300/70"
                                      : "text-rose-950 focus:ring-rose-500/70"
                                    : hasConflict
                                      ? "text-rose-400 focus:ring-rose-500/70"
                                      : isCurrentSlot
                                        ? "text-blue-400 focus:ring-blue-500/70"
                                        : "focus:ring-indigo-500/60"
                                }`}
                                style={{
                                  color: missedWork || hasConflict || isCurrentSlot ? undefined : fg
                                }}
                              />
                            </div>
                            {(progressPercent > 0 || hasConflict) && (
                              <div className="relative z-10 flex items-center justify-center gap-1 mt-0.5 tabular-nums">
                                {hasConflict && (
                                  <div
                                    className={`${missedWork ? (isDark ? "text-amber-200" : "text-rose-800") : "text-rose-500"} cursor-help flex-shrink-0`}
                                    title={
                                      [
                                        planExceeded && `تداخل برنامه: مجموع برنامه‌ریزی (${toPersianDigits(plannedSum)} دقیقه) بیشتر از طول بازه (${toPersianDigits(slotDur)} دقیقه) است.`,
                                        planDeficit && `عدم تطابق برنامه: مجموع برنامه‌ریزی (${toPersianDigits(plannedSum)} دقیقه) کمتر از طول بازه (${toPersianDigits(slotDur)} دقیقه) است.`,
                                        actualExceeded && `تداخل واقعی: مجموع عملکرد (${toPersianDigits(actualSum)} دقیقه) بیشتر از طول بازه (${toPersianDigits(slotDur)} دقیقه) است.`,
                                        actualDeficit && `عدم تطابق واقعی: مجموع عملکرد (${toPersianDigits(actualSum)} دقیقه) کمتر از مقدار برنامه‌ریزی‌شده (${toPersianDigits(plannedSum)} دقیقه) است.`
                                      ].filter(Boolean).join("\n")
                                    }
                                  >
                                    <AlertTriangle className="h-3 w-3" strokeWidth={1.75} />
                                  </div>
                                )}
                                {progressPercent > 0 && (
                                  <div
                                    className="flex items-center justify-center gap-1"
                                    title={`تحقق بازه: ${toPersianDigits(progressPercent)}٪ (هدف: ${toPersianDigits(effectiveThreshold)}٪)`}
                                  >
                                    <span className={`text-[10px] font-mono font-semibold ${isPassedThreshold ? "text-emerald-400" : progressPercent >= 40 ? "text-amber-400" : "text-rose-400"}`}>
                                      {toPersianDigits(progressPercent)}٪
                                    </span>
                                    <div className="w-8 h-[2px] rounded-full overflow-hidden" style={{ backgroundColor: hairline }}>
                                      <div
                                        className={`h-full ${isPassedThreshold ? "bg-emerald-500" : progressPercent >= 40 ? "bg-amber-500" : "bg-rose-500"}`}
                                        style={{ width: `${progressPercent}%` }}
                                      />
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </td>

                          {/* ۶ ستون عددی: حالت فوق‌مینیمال در دسکتاپ و ستون‌های رنگی در موبایل (قابل تغییر با دکمه Palette) */}
                          {numericCols.map((col) => {
                            const cellKey = `${entry.id}:${col.field}`;
                            const isFilled = col.value.trim().length > 0;
                            const isFocused = focusedNumericCell === cellKey;
                            const inputBorderAlpha =
                              isFilled || isFocused
                                ? 0.72
                                : hasProgressOrWarning
                                  ? 0.45
                                  : 0.25;
                            return (
                              <td
                                key={col.field}
                                className="py-1.5 px-1 w-[3.75rem] min-w-[3.75rem] max-w-[3.75rem] relative"
                                style={{
                                  borderRight: col.borderRightColor ? `1px solid ${col.borderRightColor}` : undefined,
                                  borderLeft: `1px solid ${col.borderLeftColor}`,
                                  background:
                                    !missedWork && showColorLanes && progressPercent === 0
                                      ? `rgba(${col.theme.rgb}, ${tintAlpha})`
                                      : "transparent",
                                }}
                              >
                                <input
                                  type="text"
                                  dir="ltr"
                                  data-row={rowIndex}
                                  data-col={col.colIndex}
                                  onKeyDown={(e) => handleKeyDown(e, rowIndex, col.colIndex)}
                                  onFocus={(e) => {
                                    setFocusedNumericCell(cellKey);
                                    e.target.select();
                                  }}
                                  onBlur={() => {
                                    setFocusedNumericCell((prev) => (prev === cellKey ? null : prev));
                                  }}
                                  value={col.value}
                                  onChange={(e) => handleCellChange(entry.id, col.field, e.target.value)}
                                  placeholder="—"
                                  className={
                                    showColorLanes
                                      ? `relative z-10 w-full py-1 text-[12px] font-mono tabular-nums text-center focus:outline-none rounded-lg font-semibold transition-colors ${
                                          missedWork
                                            ? isDark
                                              ? "text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.6)] placeholder:text-rose-100/55"
                                              : "text-rose-950 placeholder:text-rose-900/45"
                                            : `placeholder:opacity-35 ${col.theme.textClass}`
                                        }`
                                      : `relative z-10 w-full bg-transparent border-0 py-1 text-[12px] font-mono tabular-nums text-center focus:outline-none focus:ring-1 focus:ring-indigo-500/60 rounded-lg font-semibold transition-colors ${
                                          missedWork
                                            ? isDark
                                              ? "text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.65)] placeholder:text-rose-100/55 hover:bg-white/[0.10] focus:bg-white/[0.14]"
                                              : "text-rose-950 placeholder:text-rose-900/45 hover:bg-rose-900/[0.07] focus:bg-white/75"
                                            : `placeholder:opacity-35 ${
                                                isDark
                                                  ? "hover:bg-white/[0.04] focus:bg-white/[0.05]"
                                                  : "hover:bg-slate-900/[0.03] focus:bg-slate-900/[0.04]"
                                              }`
                                        }`
                                  }
                                  style={
                                    showColorLanes
                                      ? {
                                          background: missedWork
                                            ? isDark
                                              ? "rgba(127, 29, 29, 0.26)"
                                              : "rgba(255, 255, 255, 0.58)"
                                            : `linear-gradient(rgba(${col.theme.rgb}, ${tintAlpha}), rgba(${col.theme.rgb}, ${tintAlpha})), ${baseCanvas}`,
                                          border: `1px ${col.isPlanned ? "dashed" : "solid"} ${
                                            missedWork
                                              ? isDark
                                                ? "rgba(253, 164, 175, 0.50)"
                                                : "rgba(225, 29, 72, 0.42)"
                                              : `rgba(${col.theme.rgb}, ${inputBorderAlpha})`
                                          }`,
                                        }
                                      : missedWork
                                        ? undefined
                                        : {
                                            color: fg,
                                          }
                                  }
                                />
                              </td>
                            );
                          })}

                          {/* موضوع / فعالیت */}
                          <td className="py-1.5 px-3 min-w-[12rem] lg:min-w-0 lg:w-auto lg:max-w-0 relative">
                            <div className="relative z-10 flex items-center gap-2 justify-between min-w-0">
                              <div className="flex-1 min-w-0 relative">
                                {focusedSubjectId === entry.id ? (
                                  <input
                                    type="text"
                                    autoFocus
                                    data-row={rowIndex}
                                    data-col={7}
                                    onKeyDown={(e) => handleKeyDown(e, rowIndex, 7)}
                                    value={entry.subject}
                                    onChange={(e) => handleCellChange(entry.id, "subject", e.target.value)}
                                    onFocus={(e) => {
                                      e.stopPropagation();
                                      setActiveSubjectDropdown(entry.id);
                                      setSelectedActivityForTags(null);
                                      e.currentTarget.select();
                                    }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setActiveSubjectDropdown(entry.id);
                                      setSelectedActivityForTags(null);
                                    }}
                                    placeholder="درس، فعالیت یا استراحت..."
                                    className="w-full border-0 px-2.5 py-1.5 text-[13px] font-medium focus:outline-none focus:ring-1 focus:ring-indigo-500/70 rounded-lg transition-colors"
                                    style={{ backgroundColor: inputBg, color: fg }}
                                  />
                                ) : (
                                  (() => {
                                    const parsed = parseSubject(entry.subject);
                                    const linkedTask = entry.task_id ? tasksById.get(entry.task_id) : undefined;
                                    const linkedHabit = entry.habit_id ? habitsById.get(entry.habit_id) : undefined;
                                    const subjectTokens = parsed.tagText
                                      ? parsed.tagText.trim().split(/\s+/).filter(Boolean)
                                      : [];
                                    const plainSubjectTokens = !parsed.activity && entry.subject
                                      ? entry.subject.trim().split(/\s+/).filter(Boolean)
                                      : [];

                                    let activeSubtaskLabel: string | null = null;
                                    let firstPendingSubtaskLabel: string | null = null;
                                    let doneSubtasksCount = 0;
                                    let totalSubtasksCount = 0;
                                    if (linkedTask) {
                                      const checkableLines = parseDescriptionLines(linkedTask.description || "").filter(
                                        (l) => l.isCheckable
                                      );
                                      totalSubtasksCount = checkableLines.length;
                                      doneSubtasksCount = checkableLines.filter((l) => l.isChecked).length;
                                      if (linkedTask.active_subtask_key) {
                                        const matchedLine = checkableLines.find(
                                          (l) => l.subtaskKey === linkedTask.active_subtask_key
                                        );
                                        activeSubtaskLabel =
                                          matchedLine?.text ||
                                          linkedTask.active_subtask_key.replace(/#\d+$/, "").trim() ||
                                          null;
                                      }
                                      if (!activeSubtaskLabel && totalSubtasksCount > 0) {
                                        const nextPending = checkableLines.find((l) => !l.isChecked);
                                        if (nextPending) {
                                          firstPendingSubtaskLabel = nextPending.text;
                                        }
                                      }
                                    }

                                    const taskLinkDisplay = entry.task_id
                                      ? linkedTask
                                        ? activeSubtaskLabel
                                          ? `${linkedTask.title} · ${activeSubtaskLabel}`
                                          : firstPendingSubtaskLabel
                                            ? `${linkedTask.title} · ${firstPendingSubtaskLabel}`
                                            : totalSubtasksCount > 0
                                              ? `${linkedTask.title} (${toPersianDigits(doneSubtasksCount)}/${toPersianDigits(totalSubtasksCount)})`
                                              : linkedTask.title
                                        : "تسک حذف‌شده"
                                      : null;
                                    const habitLinkDisplay = entry.habit_id
                                      ? linkedHabit
                                        ? linkedHabit.name
                                        : "عادت متصل"
                                      : null;
                                    const linkTooltipParts: string[] = [];
                                    if (entry.task_id) {
                                      if (linkedTask) {
                                        let tStr = `تسک: ${linkedTask.title}`;
                                        if (activeSubtaskLabel) {
                                          tStr += ` | ساب‌تسک فعال: ${activeSubtaskLabel}`;
                                        } else if (firstPendingSubtaskLabel) {
                                          tStr += ` | ساب‌تسک بعدی: ${firstPendingSubtaskLabel} (${toPersianDigits(doneSubtasksCount)}/${toPersianDigits(totalSubtasksCount)})`;
                                        } else if (totalSubtasksCount > 0) {
                                          tStr += ` | ساب‌تسک‌ها: ${toPersianDigits(doneSubtasksCount)}/${toPersianDigits(totalSubtasksCount)}`;
                                        }
                                        linkTooltipParts.push(tStr);
                                      } else {
                                        linkTooltipParts.push("تسک متصل‌شده (یافت نشد یا حذف شده)");
                                      }
                                    }
                                    if (entry.habit_id) {
                                      linkTooltipParts.push(
                                        linkedHabit ? `عادت: ${linkedHabit.name}` : "عادت متصل‌شده"
                                      );
                                    }

                                    return (
                                      <div
                                        tabIndex={0}
                                        data-row={rowIndex}
                                        data-col={7}
                                        onKeyDown={(e) => handleKeyDown(e, rowIndex, 7)}
                                        onFocus={() => {
                                          setFocusedSubjectId(entry.id);
                                          setActiveSubjectDropdown(entry.id);
                                          setSelectedActivityForTags(null);
                                        }}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setFocusedSubjectId(entry.id);
                                          setActiveSubjectDropdown(entry.id);
                                          setSelectedActivityForTags(null);
                                        }}
                                        className={`relative z-10 w-full min-w-0 overflow-hidden min-h-[30px] flex flex-col items-start justify-center gap-0.5 bg-transparent border-0 px-2 py-1 text-[13px] font-medium rounded-lg transition-colors cursor-text text-right outline-none focus:ring-1 focus:ring-indigo-500/70 ${
                                          missedWork
                                            ? isDark
                                              ? "hover:bg-white/[0.08] drop-shadow-[0_1px_1px_rgba(0,0,0,0.65)]"
                                              : "hover:bg-rose-900/[0.06]"
                                            : isDark
                                              ? "hover:bg-white/[0.04]"
                                              : "hover:bg-slate-900/[0.03]"
                                        }`}
                                      >
                                        {parsed.activity ? (
                                          <div
                                            className="flex items-center gap-1.5 select-none min-w-0 max-w-full text-right"
                                            title={entry.subject || undefined}
                                          >
                                            {missedWork && (
                                              <span
                                                className="h-2 w-2 rounded-full shrink-0"
                                                style={{
                                                  backgroundColor: parsed.activity.color,
                                                  boxShadow: isDark
                                                    ? "0 0 0 1px rgba(255,255,255,0.45)"
                                                    : "0 0 0 1px rgba(15,23,42,0.18)",
                                                }}
                                              />
                                            )}
                                            <span
                                              className={`font-bold text-[13px] shrink-0 ${
                                                missedWork ? (isDark ? "text-white" : "text-rose-950") : ""
                                              }`}
                                              style={missedWork ? undefined : { color: parsed.activity.color }}
                                            >
                                              {parsed.activity.name.replace(/^#/, "")}
                                            </span>
                                            {subjectTokens.length > 0 && (
                                              <span
                                                className={`text-[11px] font-normal truncate min-w-0 ${
                                                  missedWork ? (isDark ? "text-rose-50" : "text-rose-900") : ""
                                                }`}
                                                style={missedWork ? undefined : { color: fgMuted }}
                                              >
                                                ·{" "}
                                                {subjectTokens.map((tok, idx) =>
                                                  tok.startsWith("#") && tok.length > 1 ? (
                                                    <span
                                                      key={idx}
                                                      className={`font-semibold ${
                                                        missedWork
                                                          ? isDark
                                                            ? "text-indigo-200"
                                                            : "text-indigo-800"
                                                          : isDark
                                                            ? "text-indigo-400"
                                                            : "text-indigo-600"
                                                      }`}
                                                    >
                                                      {idx > 0 ? " " : ""}
                                                      {tok}
                                                    </span>
                                                  ) : (
                                                    <span key={idx}>
                                                      {idx > 0 ? " " : ""}
                                                      {tok}
                                                    </span>
                                                  )
                                                )}
                                              </span>
                                            )}
                                          </div>
                                        ) : plainSubjectTokens.length > 0 ? (
                                          <span
                                            className={`block truncate max-w-full ${
                                              missedWork
                                                ? isDark
                                                  ? "font-semibold text-white"
                                                  : "font-semibold text-rose-950"
                                                : "font-medium"
                                            }`}
                                            style={missedWork ? undefined : { color: fg }}
                                            title={entry.subject}
                                          >
                                            {plainSubjectTokens.map((tok, idx) =>
                                              tok.startsWith("#") && tok.length > 1 ? (
                                                <span
                                                  key={idx}
                                                  className={`font-semibold ${
                                                    missedWork
                                                      ? isDark
                                                        ? "text-indigo-200"
                                                        : "text-indigo-800"
                                                      : isDark
                                                        ? "text-indigo-400"
                                                        : "text-indigo-600"
                                                  }`}
                                                >
                                                  {idx > 0 ? " " : ""}
                                                  {tok}
                                                </span>
                                              ) : (
                                                <span key={idx}>
                                                  {idx > 0 ? " " : ""}
                                                  {tok}
                                                </span>
                                              )
                                            )}
                                          </span>
                                        ) : (
                                          <span
                                            className={`block truncate max-w-full ${
                                              missedWork
                                                ? isDark
                                                  ? "text-rose-100/75"
                                                  : "text-rose-900/65"
                                                : "opacity-35"
                                            }`}
                                            style={missedWork ? undefined : { color: fgMuted }}
                                          >
                                            درس، فعالیت یا استراحت...
                                          </span>
                                        )}
                                        {(taskLinkDisplay || habitLinkDisplay) && (
                                          <div
                                            className={`flex items-center gap-2 text-[11px] leading-tight min-w-0 max-w-full select-none ${
                                              missedWork
                                                ? isDark
                                                  ? "text-rose-50"
                                                  : "text-rose-950/90"
                                                : ""
                                            }`}
                                            style={missedWork ? undefined : { color: fgMuted }}
                                            title={linkTooltipParts.join(" · ")}
                                          >
                                            {taskLinkDisplay && (
                                              <span className="inline-flex items-center gap-1 min-w-0 truncate">
                                                <CheckSquare
                                                  className={`h-3 w-3 shrink-0 ${
                                                    missedWork
                                                      ? isDark
                                                        ? "text-indigo-200"
                                                        : "text-indigo-800"
                                                      : isDark
                                                        ? "text-indigo-400"
                                                        : "text-indigo-600"
                                                  }`}
                                                  strokeWidth={1.75}
                                                />
                                                <span className="truncate">{taskLinkDisplay}</span>
                                              </span>
                                            )}
                                            {habitLinkDisplay && (
                                              <span className="inline-flex items-center gap-1 min-w-0 shrink-0 max-w-[45%]">
                                                <Sparkles
                                                  className={`h-3 w-3 shrink-0 ${
                                                    missedWork
                                                      ? isDark
                                                        ? "text-amber-200"
                                                        : "text-amber-800"
                                                      : isDark
                                                        ? "text-amber-400"
                                                        : "text-amber-600"
                                                  }`}
                                                  strokeWidth={1.75}
                                                />
                                                <span className="truncate">{habitLinkDisplay}</span>
                                              </span>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })()
                                )}

                                {activeSubjectDropdown === entry.id && (
                                  <div
                                    className={`absolute right-0 w-64 rounded-xl border shadow-2xl p-3 z-30 overflow-y-auto max-h-64 select-none text-right ${
                                      isOpenUpwards ? "bottom-full mb-1.5" : "top-full mt-1.5"
                                    }`}
                                    style={{ backgroundColor: popoverSurface, borderColor: hairline }}
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    {entry.subject && entry.subject.trim() !== "" && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setActiveSubjectDropdown(null);
                                          setSelectedActivityForTags(null);
                                          setFocusedSubjectId(null);
                                        }}
                                        className="w-full text-right p-2 rounded-lg text-[11px] hover:bg-indigo-500/12 text-indigo-400 font-semibold transition-colors cursor-pointer mb-2 flex items-center gap-1.5 border"
                                        style={{ borderColor: hairline, backgroundColor: subtleSurface }}
                                      >
                                        <Check className="h-3.5 w-3.5 flex-shrink-0" />
                                        <span className="truncate">ثبت موضوع: «{entry.subject}»</span>
                                      </button>
                                    )}

                                    {!selectedActivityForTags ? (
                                      <>
                                        <div
                                          className="text-[10px] font-semibold pb-1.5 mb-1.5 border-b pr-1"
                                          style={{ borderColor: hairline, color: fgMuted }}
                                        >
                                          فعالیت‌های همیشگی
                                        </div>

                                        {activities.length === 0 ? (
                                          <div className="text-[11px] text-center py-2" style={{ color: fgMuted }}>
                                            هنوز فعالیتی تعریف نشده است.
                                          </div>
                                        ) : (
                                          <div className="space-y-0.5">
                                            {activities.map((act) => {
                                              const cleanActName = act.name.replace(/^#/, "").trim();
                                              return (
                                                <button
                                                  key={act.id}
                                                  type="button"
                                                  onClick={() => {
                                                    if (act.tags && act.tags.length > 0) {
                                                      setSelectedActivityForTags(act.id);
                                                    } else {
                                                      handleCellChange(entry.id, "subject", cleanActName);
                                                      setActiveSubjectDropdown(null);
                                                      setFocusedSubjectId(null);
                                                    }
                                                  }}
                                                  className={`w-full flex items-center justify-between px-2 py-1.5 rounded-lg text-[11px] text-right transition-colors cursor-pointer ${
                                                    isDark ? "hover:bg-white/[0.05]" : "hover:bg-slate-900/[0.04]"
                                                  }`}
                                                  style={{ color: fg }}
                                                >
                                                  <div className="flex items-center gap-2">
                                                    <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: act.color }} />
                                                    <span className="font-semibold">{cleanActName}</span>
                                                  </div>
                                                  {act.tags && act.tags.length > 0 && (
                                                    <span className="text-[10px] tabular-nums" style={{ color: fgMuted }}>
                                                      {toPersianDigits(act.tags.length)} هشتگ
                                                    </span>
                                                  )}
                                                </button>
                                              );
                                            })}
                                          </div>
                                        )}
                                      </>
                                    ) : (
                                      (() => {
                                        const currentAct = activities.find(a => a.id === selectedActivityForTags);
                                        if (!currentAct) return null;

                                        const cleanActName = currentAct.name.replace(/^#/, "").trim();
                                        const customTags = (currentAct.tags || []).map(t => {
                                          const clean = t.trim();
                                          return clean.startsWith("#") ? clean : `#${clean}`;
                                        });

                                        const parsedSub = parseSubject(entry.subject);
                                        const allRestTokens = parsedSub.tagText
                                          ? parsedSub.tagText.trim().split(/\s+/).filter(Boolean)
                                          : [];
                                        const currentSelectedTags = allRestTokens
                                          .filter(t => t.startsWith("#") && t.length > 1)
                                          .map(t => t.slice(1).trim())
                                          .filter(Boolean);
                                        const plainSubtitle = allRestTokens
                                          .filter(t => !t.startsWith("#"))
                                          .join(" ");

                                        const handleToggleTag = (tagToToggle: string) => {
                                          const cleanTagToToggle = tagToToggle.replace(/^#+/, "").trim();
                                          const tagsList = [...currentSelectedTags];
                                          const tagIndex = tagsList.indexOf(cleanTagToToggle);
                                          if (tagIndex > -1) {
                                            tagsList.splice(tagIndex, 1);
                                          } else {
                                            tagsList.push(cleanTagToToggle);
                                          }
                                          const tagsString = tagsList.map(t => `#${t}`).join(" ");
                                          const newSubject = [cleanActName, plainSubtitle, tagsString]
                                            .filter(Boolean)
                                            .join(" ");
                                          handleCellChange(entry.id, "subject", newSubject);
                                        };

                                        return (
                                          <div className="space-y-2.5">
                                            <div
                                              className="flex items-center justify-between border-b pb-1.5 mb-1.5"
                                              style={{ borderColor: hairline }}
                                            >
                                              <span className="text-[10px] font-semibold flex items-center gap-1.5" style={{ color: fgMuted }}>
                                                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: currentAct.color }} />
                                                <span>هشتگ‌های {cleanActName}</span>
                                              </span>
                                              <div className="flex items-center gap-1">
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    setActiveSubjectDropdown(null);
                                                    setSelectedActivityForTags(null);
                                                    setFocusedSubjectId(null);
                                                  }}
                                                  className="text-[10px] bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 px-2 py-0.5 rounded font-semibold transition-colors cursor-pointer"
                                                >
                                                  تایید
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() => setSelectedActivityForTags(null)}
                                                  className="text-[10px] px-2 py-0.5 rounded font-semibold cursor-pointer hover:bg-white/5"
                                                  style={{ color: fgMuted }}
                                                >
                                                  بازگشت
                                                </button>
                                              </div>
                                            </div>

                                            <div className="flex flex-wrap gap-1.5">
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  const clearedSubject = [cleanActName, plainSubtitle]
                                                    .filter(Boolean)
                                                    .join(" ");
                                                  handleCellChange(entry.id, "subject", clearedSubject);
                                                }}
                                                className={`text-[11px] px-2.5 py-1 rounded-lg font-semibold cursor-pointer border transition-colors ${
                                                  currentSelectedTags.length === 0
                                                    ? "bg-indigo-600 text-white border-indigo-500"
                                                    : "hover:bg-indigo-500/10"
                                                }`}
                                                style={{
                                                  borderColor: currentSelectedTags.length === 0 ? undefined : hairline,
                                                  color: currentSelectedTags.length === 0 ? "#ffffff" : fg
                                                }}
                                              >
                                                {cleanActName} (بدون هشتگ)
                                              </button>

                                              {customTags.map((tag, idx) => {
                                                const cleanTagName = tag.trim().replace(/^#+/, "");
                                                const isSelected = currentSelectedTags.includes(cleanTagName);
                                                return (
                                                  <button
                                                    key={idx}
                                                    type="button"
                                                    onClick={() => handleToggleTag(tag)}
                                                    className={`text-[11px] px-2.5 py-1 rounded-lg font-semibold cursor-pointer border transition-colors ${
                                                      isSelected
                                                        ? "bg-indigo-600 text-white border-indigo-500"
                                                        : "hover:bg-indigo-500/10"
                                                    }`}
                                                    style={{
                                                      borderColor: isSelected ? undefined : hairline,
                                                      color: isSelected ? "#ffffff" : fgMuted
                                                    }}
                                                  >
                                                    #{cleanTagName}
                                                  </button>
                                                );
                                              })}
                                            </div>
                                          </div>
                                        );
                                      })()
                                    )}
                                  </div>
                                )}
                              </div>

                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setLinkModalEntry(entry);
                                }}
                                className={`relative z-10 flex-shrink-0 px-2 py-1 rounded-lg text-[11px] flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                                  (entry.task_id || entry.habit_id)
                                    ? missedWork
                                      ? isDark
                                        ? "bg-white/15 text-white border border-white/30"
                                        : "bg-white/80 text-rose-950 border border-rose-300"
                                      : "bg-indigo-500/15 text-indigo-400 border border-indigo-500/30"
                                    : missedWork
                                      ? "opacity-80 group-hover:opacity-100 hover:bg-white/15"
                                      : "opacity-45 group-hover:opacity-100 hover:text-indigo-400 hover:bg-indigo-500/10"
                                }`}
                                style={{
                                  color: (entry.task_id || entry.habit_id)
                                    ? undefined
                                    : missedWork
                                      ? isDark
                                        ? "#ffe4e6"
                                        : "#881337"
                                      : fgMuted
                                }}
                                title={
                                  entry.task_id || entry.habit_id
                                    ? "مدیریت تسک و عادت متصل‌شده"
                                    : "اتصال این بازه به تسک یا عادت"
                                }
                              >
                                <Link2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                                {(entry.task_id || entry.habit_id) && (
                                  <span className="font-semibold hidden sm:inline tabular-nums">
                                    {entry.task_id && "تسک"}
                                    {entry.task_id && entry.habit_id && "·"}
                                    {entry.habit_id && "عادت"}
                                    {entry.custom_threshold && ` ${toPersianDigits(entry.custom_threshold)}٪`}
                                  </span>
                                )}
                              </button>
                            </div>
                          </td>

                          {/* حذف ردیف */}
                          <td className="py-1.5 px-1 text-center w-12 min-w-[3rem] relative">
                            <button
                              type="button"
                              onClick={() => handleDeleteRow(entry.id)}
                              className={`relative z-10 p-1.5 rounded-lg hover:bg-rose-500/20 transition-all cursor-pointer inline-flex items-center justify-center ${
                                missedWork
                                  ? "opacity-80 group-hover:opacity-100"
                                  : "opacity-30 group-hover:opacity-100 focus-visible:opacity-100 hover:text-rose-400"
                              }`}
                              style={{ color: missedWork ? (isDark ? "#ffe4e6" : "#881337") : fgMuted }}
                              title="حذف این بازه"
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* نوار عملیات پایین جدول */}
              <div
                className="flex flex-col sm:flex-row items-center justify-between px-4 py-3 gap-3 border-t"
                style={{ borderColor: hairline, backgroundColor: subtleSurface }}
              >
                <button
                  type="button"
                  onClick={handleAddRow}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>افزودن بازه زمانی</span>
                </button>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-between sm:justify-end">
                  <button
                    type="button"
                    onClick={() => setShowPresets(prev => !prev)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-medium transition-colors hover:bg-indigo-500/10 whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
                    style={{ borderColor: hairline, backgroundColor: elevatedSurface, color: fg }}
                  >
                    <Save className="h-3.5 w-3.5 text-amber-400" />
                    <span>قالب‌های من ({toPersianDigits(presets.length)})</span>
                    {showPresets ? <ChevronUp className="h-3.5 w-3.5" style={{ color: fgMuted }} /> : <ChevronDown className="h-3.5 w-3.5" style={{ color: fgMuted }} />}
                  </button>

                  <button
                    type="button"
                    onClick={handleResetToday}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border hover:bg-rose-500/10 hover:text-rose-400 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    style={{ borderColor: hairline, color: fgMuted }}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>بازنشانی امروز</span>
                  </button>
                </div>
              </div>
            </div>

            {/* کشوی مدیریت قالب‌های برنامه‌ریزی */}
            <AnimatePresence>
              {showPresets && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.18, ease: "easeInOut" }}
                  className="overflow-hidden"
                >
                  <div
                    className="p-5 rounded-2xl border space-y-4"
                    style={{ borderColor: hairline, backgroundColor: elevatedSurface }}
                  >
                    <div
                      className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b pb-3.5"
                      style={{ borderColor: hairline }}
                    >
                      <div>
                        <h3 className="text-xs font-bold flex items-center gap-1.5" style={{ color: fg }}>
                          <Save className="h-3.5 w-3.5 text-amber-400" />
                          <span>قالب‌ها و الگوهای برنامه‌ریزی</span>
                        </h3>
                        <p className="text-[11px] mt-0.5" style={{ color: fgMuted }}>
                          ساختار روز جاری را ذخیره کنید تا در روزهای دیگر با یک کلیک اعمال شود.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowSavePresetModal(true)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>ذخیره به‌عنوان قالب جدید</span>
                      </button>
                    </div>

                    {activePresetId !== "default" && (
                      <div
                        className="flex flex-col sm:flex-row items-start sm:items-center justify-between p-3 rounded-xl border text-[11px] gap-2"
                        style={{ borderColor: "rgba(245,158,11,0.28)", backgroundColor: "rgba(245,158,11,0.08)", color: isDark ? "#fcd34d" : "#b45309" }}
                      >
                        <span className="flex items-center gap-1.5">
                          <Star className="h-3.5 w-3.5 text-amber-400 fill-amber-400 shrink-0" />
                          <span>یک قالب پیش‌فرض برای روزهای جدید آینده فعال است.</span>
                        </span>
                        <button
                          type="button"
                          onClick={handleClearDefaultPreset}
                          className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 font-semibold transition-colors cursor-pointer text-[11px] whitespace-nowrap shrink-0"
                        >
                          بازگشت به حالت استاندارد
                        </button>
                      </div>
                    )}

                    {presets.length === 0 ? (
                      <div className="text-xs text-center py-4" style={{ color: fgMuted }}>
                        هنوز قالبی ذخیره نشده است.
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {presets.map((preset) => {
                          const isDefault = activePresetId === preset.id;
                          return (
                            <div
                              key={preset.id}
                              className="flex items-center gap-2 px-3 py-2 rounded-xl border transition-colors"
                              style={{
                                borderColor: isDefault ? "rgba(245,158,11,0.4)" : hairline,
                                backgroundColor: isDefault ? "rgba(245,158,11,0.07)" : subtleSurface
                              }}
                            >
                              <button
                                type="button"
                                onClick={() => handleSetDefaultPreset(preset.id, preset.name)}
                                className="p-1 rounded-lg hover:bg-white/5 transition-colors cursor-pointer"
                                title={isDefault ? "قالب پیش‌فرض فعال روزهای آینده" : "تعیین به‌عنوان پیش‌فرض"}
                              >
                                <Star
                                  className={`h-3.5 w-3.5 ${
                                    isDefault ? "text-amber-400 fill-amber-400" : "hover:text-amber-400"
                                  }`}
                                  style={{ color: isDefault ? undefined : fgMuted }}
                                />
                              </button>

                              <span className="text-xs font-semibold" style={{ color: fg }}>{preset.name}</span>
                              <span className="text-[11px] tabular-nums" style={{ color: fgMuted }}>
                                · {toPersianDigits(preset.slots.length)} بازه
                              </span>

                              <span className="h-3.5 w-px mx-0.5" style={{ backgroundColor: hairline }} />

                              <button
                                type="button"
                                onClick={() => handleLoadPreset(preset)}
                                className="text-[11px] text-indigo-400 hover:text-indigo-300 font-semibold hover:bg-indigo-500/10 px-2 py-0.5 rounded-lg cursor-pointer transition-colors"
                                title="بارگذاری و اعمال الگو روی امروز"
                              >
                                اعمال
                              </button>

                              <button
                                type="button"
                                onClick={() => handleDeletePreset(preset.id, preset.name)}
                                className="text-rose-400 hover:bg-rose-500/10 p-1 rounded-lg cursor-pointer transition-colors"
                                title="حذف الگو"
                              >
                                <Trash className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* مودال ذخیره قالب جدید */}
            <AnimatePresence>
              {showSavePresetModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
                  <div
                    className="absolute inset-0 bg-black/60 backdrop-blur-sm"
                    onClick={() => {
                      setShowSavePresetModal(false);
                      setNewPresetName("");
                      setSavePresetError("");
                    }}
                  />
                  <motion.div
                    initial={{ opacity: 0, scale: 0.96 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.96 }}
                    transition={{ duration: 0.16 }}
                    className="relative z-10 w-full max-w-md p-6 rounded-2xl border shadow-2xl text-right"
                    style={{ backgroundColor: elevatedSurface, borderColor: hairline }}
                  >
                    <h3 className="text-sm font-bold mb-1.5" style={{ color: fg }}>ذخیره قالب برنامه‌ریزی روزانه</h3>
                    <p className="text-xs mb-4 leading-relaxed" style={{ color: fgMuted }}>
                      زمان‌بندی و دروس ثبت‌شده در جدول به‌عنوان یک الگوی آماده ذخیره می‌شوند.
                    </p>

                    <input
                      type="text"
                      placeholder="نام قالب (مثلاً: برنامه فشرده روزانه)"
                      value={newPresetName}
                      onChange={(e) => {
                        setNewPresetName(e.target.value);
                        if (savePresetError) setSavePresetError("");
                      }}
                      className="w-full rounded-xl px-4 py-2.5 text-xs outline-none border focus:ring-1 focus:ring-indigo-500 mb-2 transition-colors"
                      style={{ borderColor: hairline, backgroundColor: inputBg, color: fg }}
                      autoFocus
                    />

                    {savePresetError && (
                      <div className="text-[11px] text-rose-400 font-semibold mb-4 pr-1">
                        {savePresetError}
                      </div>
                    )}

                    <div className="flex justify-end gap-2 text-xs mt-4">
                      <button
                        type="button"
                        onClick={() => {
                          setShowSavePresetModal(false);
                          setNewPresetName("");
                          setSavePresetError("");
                        }}
                        className="px-4 py-2 rounded-xl hover:bg-white/5 font-semibold cursor-pointer"
                        style={{ color: fgMuted }}
                      >
                        انصراف
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveAsPreset}
                        className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-semibold cursor-pointer"
                      >
                        تایید و ذخیره
                      </button>
                    </div>
                  </motion.div>
                </div>
              )}
            </AnimatePresence>

            {/* مودال تایید نهایی */}
            <AnimatePresence>
              {confirmConfig && confirmConfig.isOpen && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="absolute inset-0 bg-black/60 backdrop-blur-sm"
                    onClick={() => setConfirmConfig(null)}
                  />
                  <motion.div
                    initial={{ opacity: 0, scale: 0.96, y: 10 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96, y: 10 }}
                    transition={{ duration: 0.18 }}
                    className="relative z-10 w-full max-w-md p-6 rounded-2xl border shadow-2xl text-right overflow-hidden"
                    style={{ backgroundColor: elevatedSurface, borderColor: hairline }}
                  >
                    <div className="flex items-center gap-3 mb-3">
                      <div className={`h-9 w-9 rounded-xl flex items-center justify-center flex-shrink-0 ${confirmConfig.requireCountdown ? "bg-rose-500/12 text-rose-500" : "bg-indigo-500/12 text-indigo-400"}`}>
                        <AlertTriangle className="h-4 w-4" />
                      </div>
                      <h3 className="text-sm font-bold" style={{ color: fg }}>
                        {confirmConfig.title}
                      </h3>
                    </div>

                    <p className="text-xs mb-5 leading-relaxed" style={{ color: fgMuted }}>
                      {confirmConfig.description}
                    </p>

                    {confirmConfig.requireCountdown && confirmCountdown > 0 && (
                      <div className="mb-5 p-3 rounded-xl bg-rose-500/8 border border-rose-500/20 flex flex-col gap-2">
                        <div className="flex items-center justify-between text-[11px] font-semibold text-rose-400 tabular-nums">
                          <span>برای جلوگیری از حذف تصادفی شکیبا باشید</span>
                          <span>{toPersianDigits(confirmCountdown)} ثانیه</span>
                        </div>
                        <div className="w-full h-1 rounded-full overflow-hidden relative" style={{ backgroundColor: hairline }}>
                          <motion.div
                            initial={{ width: "100%" }}
                            animate={{ width: "0%" }}
                            transition={{ duration: 3, ease: "linear" }}
                            className="absolute top-0 bottom-0 right-0 bg-rose-500 rounded-full"
                          />
                        </div>
                      </div>
                    )}

                    <div className="flex justify-end gap-2 text-xs pt-3 border-t" style={{ borderColor: hairline }}>
                      <button
                        type="button"
                        onClick={() => setConfirmConfig(null)}
                        className="px-4 py-2 rounded-xl hover:bg-white/5 font-semibold cursor-pointer transition-colors"
                        style={{ color: fgMuted }}
                      >
                        {confirmConfig.cancelText || "انصراف"}
                      </button>
                      <button
                        type="button"
                        onClick={confirmConfig.onConfirm}
                        disabled={confirmConfig.requireCountdown && confirmCountdown > 0}
                        className={`px-5 py-2 rounded-xl font-semibold cursor-pointer transition-colors flex items-center gap-1.5 ${
                          confirmConfig.requireCountdown && confirmCountdown > 0
                            ? "opacity-50 cursor-not-allowed border"
                            : "bg-rose-500 hover:bg-rose-600 text-white"
                        }`}
                        style={{
                          borderColor: confirmConfig.requireCountdown && confirmCountdown > 0 ? hairline : undefined,
                          backgroundColor: confirmConfig.requireCountdown && confirmCountdown > 0 ? subtleSurface : undefined,
                          color: confirmConfig.requireCountdown && confirmCountdown > 0 ? fgMuted : undefined
                        }}
                      >
                        {confirmConfig.requireCountdown && confirmCountdown > 0 ? (
                          <>
                            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                            <span>تایید ({toPersianDigits(confirmCountdown)})</span>
                          </>
                        ) : (
                          <span>{confirmConfig.confirmText}</span>
                        )}
                      </button>
                    </div>
                  </motion.div>
                </div>
              )}
            </AnimatePresence>

            {/* توست اعلان */}
            <div className="fixed top-5 right-5 z-[110] pointer-events-none space-y-2 max-w-sm w-full">
              <AnimatePresence>
                {toastMessage && (
                  <motion.div
                    initial={{ opacity: 0, x: 30 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 30 }}
                    transition={{ duration: 0.18 }}
                    className="p-3.5 rounded-xl border shadow-2xl flex items-center gap-3 pointer-events-auto backdrop-blur-md"
                    style={{ backgroundColor: popoverSurface, borderColor: hairline }}
                  >
                    <div className="h-7 w-7 rounded-lg bg-emerald-500/12 text-emerald-400 flex items-center justify-center flex-shrink-0">
                      <Check className="h-4 w-4 stroke-[2.5]" />
                    </div>
                    <div className="text-right flex-1">
                      <p className="text-xs font-semibold" style={{ color: fg }}>انجام شد</p>
                      <p className="text-[11px] mt-0.5" style={{ color: fgMuted }}>{toastMessage}</p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="stats-tab"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.15 }}
            className="space-y-6"
          >
            <AnalyticsSection adherenceMap={adherenceMap} extraColLabel={extraColLabel} />
          </motion.div>
        )}
      </AnimatePresence>

      {/* مدال اتصال به تسک و عادت */}
      <PlannerLinkModal
        isOpen={!!linkModalEntry}
        onClose={() => setLinkModalEntry(null)}
        entry={linkModalEntry}
        onSave={handleSaveLinks}
      />

      {/* مدال تنظیم درصد حد نصاب سراسری سیستم */}
      <AnimatePresence>
        {showThresholdModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm" dir="rtl">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.16 }}
              className="w-full max-w-sm rounded-2xl border shadow-2xl p-5 text-right space-y-4"
              style={{ backgroundColor: elevatedSurface, borderColor: hairline }}
            >
              <div className="flex items-center gap-2.5 border-b pb-3" style={{ borderColor: hairline }}>
                <div className="p-2 rounded-xl bg-amber-500/12 text-amber-400">
                  <SlidersHorizontal className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold" style={{ color: fg }}>تنظیم حد نصاب قبولی</h3>
                  <p className="text-[11px]" style={{ color: fgMuted }}>حداقل درصد کارکرد برای تایید خودکار تسک و عادت</p>
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium" style={{ color: fgMuted }}>درصد مورد نظر</span>
                  <span className="text-lg font-bold text-amber-400 font-mono tabular-nums">
                    {toPersianDigits(thresholdInput)}٪
                  </span>
                </div>

                <input
                  type="range"
                  min="20"
                  max="100"
                  step="5"
                  value={thresholdInput}
                  onChange={(e) => setThresholdInput(e.target.value)}
                  className="w-full accent-amber-500 cursor-pointer"
                />

                <div className="flex gap-1.5 justify-between pt-1">
                  {[50, 60, 70, 80, 90, 100].map((val) => {
                    const isSelected = parseInt(thresholdInput, 10) === val;
                    return (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setThresholdInput(val.toString())}
                        className={`flex-1 py-1.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer tabular-nums border ${
                          isSelected ? "bg-amber-500 text-white border-amber-500" : ""
                        }`}
                        style={{
                          borderColor: isSelected ? undefined : hairline,
                          backgroundColor: isSelected ? undefined : subtleSurface,
                          color: isSelected ? "#ffffff" : fgMuted
                        }}
                      >
                        {toPersianDigits(val)}٪
                      </button>
                    );
                  })}
                </div>

                <p className="text-[11px] leading-relaxed p-3 rounded-xl border" style={{ borderColor: hairline, backgroundColor: subtleSurface, color: fgMuted }}>
                  برای مثال با ۸۰٪، اگر در یک پارت ۶۰ دقیقه‌ای حداقل ۴۸ دقیقه ثبت شود، تسک و عادت متصل به‌صورت خودکار کامل می‌شوند.
                </p>
              </div>

              <div className="flex items-center gap-2 pt-3 border-t" style={{ borderColor: hairline }}>
                <button
                  type="button"
                  onClick={() => setShowThresholdModal(false)}
                  className="flex-1 py-2 rounded-xl text-xs font-semibold hover:bg-white/5 transition-colors cursor-pointer"
                  style={{ color: fgMuted }}
                >
                  انصراف
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const num = parseInt(thresholdInput, 10);
                    if (!isNaN(num)) {
                      PlannerStore.setGlobalThreshold(num);
                      setGlobalThreshold(num);
                      setToastMessage(`حد نصاب قبولی سیستم به ${toPersianDigits(num)}٪ تغییر یافت.`);
                    }
                    setShowThresholdModal(false);
                  }}
                  className="flex-1 py-2 rounded-xl text-xs font-semibold bg-amber-500 hover:bg-amber-600 text-white transition-colors cursor-pointer"
                >
                  ذخیره
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

// فرمت‌کننده زمان بر حسب ساعت و دقیقه با ارقام فارسی
function formatDuration(secs: number): string {
  const roundedMins = Math.round(secs / 60);
  if (roundedMins >= 60) {
    const h = Math.floor(roundedMins / 60);
    const m = roundedMins % 60;
    if (m > 0) {
      return `${toPersianDigits(h)}h ${toPersianDigits(m)}m`;
    }
    return `${toPersianDigits(h)}h`;
  }
  return `${toPersianDigits(roundedMins)}m`;
}

// کامپوننت اختصاصی برای آمار و راندمان پیشرفته ترکیبی پلنر و تسک‌های کانبان
function AnalyticsSection({
  adherenceMap,
  extraColLabel,
}: {
  adherenceMap: Record<string, number>;
  extraColLabel: string;
}) {
  const { fg, fgMuted, isDark } = useThemeStyles();
  const hairline = isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.09)";
  const subtleSurface = isDark ? "rgba(255,255,255,0.025)" : "rgba(15,23,42,0.025)";
  const elevatedSurface = isDark ? "#111114" : "#ffffff";
  const today = getGregorianToday();
  const todayJalali = getTodayJalali();
  
  // بازه انتخابی پیش‌فرض: هفته اخیر
  const [rangeFrom, setRangeFrom] = useState<string | null>(() => addDays(getGregorianToday(), -6));
  const [rangeTo, setRangeTo] = useState<string | null>(() => getGregorianToday());
  const [pickingEnd, setPickingEnd] = useState(false);
  const [calJy, setCalJy] = useState(todayJalali[0]);
  const [calJm, setCalJm] = useState(todayJalali[1]);
  const [rangeConfirmed, setRangeConfirmed] = useState(true);
  const [plannerRefreshTick, setPlannerRefreshTick] = useState(0);

  // داده‌های تسک‌ها و فعالیت‌های کانبان
  const [tasks, setTasks] = useState<Task[]>(() => TaskStore.list());
  const [activities, setActivities] = useState<RecurringActivity[]>(() => RecurringActivityStore.list());
  const [selectedActivityIds, setSelectedActivityIds] = useState<string[]>([]);
  const [selectedTagsByActivity, setSelectedTagsByActivity] = useState<Record<string, string[]>>({});

  const lastPlannerRawRef = useRef<string | null>(
    typeof localStorage !== "undefined" ? localStorage.getItem("focusflow_planner") : null
  );

  // همگام‌سازی لحظه‌ای داده‌ها با تغییرات برنامه
  useEffect(() => {
    const refreshData = (e?: Event) => {
      const changedKey = (e as CustomEvent<{ key?: string }> | undefined)?.detail?.key;
      if (e?.type === "focusflow-data-changed" && changedKey === "focusflow_app_settings") {
        return;
      }

      const nextTasks = TaskStore.list();
      setTasks((prev) => (JSON.stringify(prev) === JSON.stringify(nextTasks) ? prev : nextTasks));
      const nextActivities = RecurringActivityStore.list();
      setActivities((prev) => (JSON.stringify(prev) === JSON.stringify(nextActivities) ? prev : nextActivities));

      const currentPlannerRaw =
        typeof localStorage !== "undefined" ? localStorage.getItem("focusflow_planner") : null;
      if (currentPlannerRaw !== lastPlannerRawRef.current) {
        lastPlannerRawRef.current = currentPlannerRaw;
        setPlannerRefreshTick((t) => t + 1);
      }
    };
    window.addEventListener("focusflow-data-changed", refreshData);
    window.addEventListener("focusflow-db-synced", refreshData);
    return () => {
      window.removeEventListener("focusflow-data-changed", refreshData);
      window.removeEventListener("focusflow-db-synced", refreshData);
    };
  }, []);

  // مدیریت انتخاب روزها در تقویم جلالی
  const handleDayClick = useCallback((_day: number, meta: DayMeta) => {
    if (meta.gregDate > today) return;
    
    if (!rangeFrom || !pickingEnd) {
      setRangeFrom(meta.gregDate);
      setRangeTo(null);
      setPickingEnd(true);
      setRangeConfirmed(false);
    } else {
      const from = rangeFrom!;
      const to = meta.gregDate;
      if (to < from) {
        setRangeFrom(to);
        setRangeTo(from);
      } else {
        setRangeTo(to);
      }
      setPickingEnd(false);
      setRangeConfirmed(true);
    }
  }, [rangeFrom, pickingEnd, today]);

  // فیلترهای اکتیویتی و تگ
  const toggleActivity = (id: string) => {
    setSelectedActivityIds((prev) => 
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleTagForActivity = (activityId: string, tag: string) => {
    setSelectedTagsByActivity((prev) => {
      const current = prev[activityId] ?? [];
      const updated = current.includes(tag) ? current.filter((t) => t !== tag) : [...current, tag];
      return { ...prev, [activityId]: updated };
    });
  };

  // استخراج تمام روزهای بازه انتخابی
  const allDatesInRange = useMemo(() => {
    if (!rangeFrom || !rangeTo) return [];
    const arr: string[] = [];
    let current = rangeFrom;
    while (current <= rangeTo) {
      arr.push(current);
      current = addDays(current, 1);
    }
    return arr;
  }, [rangeFrom, rangeTo]);

  // ۱. محاسبات آماری بخش پلنر با تفکیک مطالعه اصلی و ستون سوم
  const rangeStats = useMemo(() => {
    void plannerRefreshTick;
    if (!rangeFrom || !rangeTo) {
      return {
        totalStudy: 0,
        totalPlan: 0,
        totalPlanExtra: 0,
        totalActualExtra: 0,
        totalPlanRest: 0,
        totalActualRest: 0,
        daysWithPlan: 0,
        studyAdherence: 0,
        extraAdherence: 0,
        averageAdherence: 0,
      };
    }
    
    const allEntries = getAllPlannerEntriesRaw();
    const rangeEntries = allEntries.filter(e => e.date >= rangeFrom && e.date <= rangeTo);
    
    let totalPlan = 0;
    let totalStudy = 0;
    let totalPlanExtra = 0;
    let totalActualExtra = 0;
    let totalPlanRest = 0;
    let totalActualRest = 0;

    const dailyMap: Record<
      string,
      { planMain: number; actualMain: number; planExtra: number; actualExtra: number }
    > = {};

    rangeEntries.forEach(e => {
      const pm = parseMinutesValue(e.plan_main);
      const pe = parseMinutesValue(e.plan_extra);
      const pr = parseMinutesValue(e.plan_rest, true);
      const am = parseMinutesValue(e.actual_main);
      const ae = parseMinutesValue(e.actual_extra);
      const ar = parseMinutesValue(e.actual_rest, true);

      totalPlan += pm;
      totalStudy += am;
      totalPlanExtra += pe;
      totalActualExtra += ae;
      totalPlanRest += pr;
      totalActualRest += ar;

      if (!dailyMap[e.date]) {
        dailyMap[e.date] = { planMain: 0, actualMain: 0, planExtra: 0, actualExtra: 0 };
      }
      dailyMap[e.date].planMain += pm;
      dailyMap[e.date].actualMain += am;
      dailyMap[e.date].planExtra += pe;
      dailyMap[e.date].actualExtra += ae;
    });

    let daysWithPlan = 0;
    let sumUsefulAdherence = 0;
    let daysWithMainPlan = 0;
    let sumMainAdherence = 0;
    let daysWithExtraPlan = 0;
    let sumExtraAdherence = 0;

    Object.values(dailyMap).forEach(day => {
      const usefulPlan = day.planMain + day.planExtra;
      const usefulActual = day.actualMain + day.actualExtra;
      if (usefulPlan > 0) {
        daysWithPlan++;
        sumUsefulAdherence += Math.min(100, (usefulActual / usefulPlan) * 100);
      }
      if (day.planMain > 0) {
        daysWithMainPlan++;
        sumMainAdherence += Math.min(100, (day.actualMain / day.planMain) * 100);
      }
      if (day.planExtra > 0) {
        daysWithExtraPlan++;
        sumExtraAdherence += Math.min(100, (day.actualExtra / day.planExtra) * 100);
      }
    });

    const studyAdherence = totalPlan > 0
      ? Math.min(100, Math.round((totalStudy / totalPlan) * 100))
      : daysWithMainPlan > 0
        ? Math.round(sumMainAdherence / daysWithMainPlan)
        : 0;
    const extraAdherence = totalPlanExtra > 0
      ? Math.min(100, Math.round((totalActualExtra / totalPlanExtra) * 100))
      : daysWithExtraPlan > 0
        ? Math.round(sumExtraAdherence / daysWithExtraPlan)
        : 0;
    const averageAdherence = daysWithPlan > 0 ? Math.round(sumUsefulAdherence / daysWithPlan) : 0;

    return {
      totalStudy,
      totalPlan,
      totalPlanExtra,
      totalActualExtra,
      totalPlanRest,
      totalActualRest,
      studyAdherence,
      extraAdherence,
      averageAdherence,
      daysWithPlan
    };
  }, [rangeFrom, rangeTo, rangeConfirmed, plannerRefreshTick]);

  // نمودار روند خطی مقایسه برنامه، مطالعه اصلی و ستون سوم پلنر
  const plannerTrendData = useMemo(() => {
    void plannerRefreshTick;
    if (!rangeFrom || !rangeTo) return [];
    const allEntries = getAllPlannerEntriesRaw();
    const extraActualKey = `${extraColLabel} واقعی`;
    
    return allDatesInRange.map(date => {
      const dateEntries = allEntries.filter(e => e.date === date);
      let planMainSum = 0;
      let actualMainSum = 0;
      let planExtraSum = 0;
      let actualExtraSum = 0;
      dateEntries.forEach(e => {
        planMainSum += parseMinutesValue(e.plan_main);
        actualMainSum += parseMinutesValue(e.actual_main);
        planExtraSum += parseMinutesValue(e.plan_extra);
        actualExtraSum += parseMinutesValue(e.actual_extra);
      });

      const usefulPlan = planMainSum + planExtraSum;
      const usefulActual = actualMainSum + actualExtraSum;

      return {
        date: toShamsiShort(date),
        "برنامه مطالعه": planMainSum,
        "مطالعه واقعی": actualMainSum,
        [extraActualKey]: actualExtraSum,
        "درصد عمل به برنامه": usefulPlan > 0 ? Math.round(Math.min(100, (usefulActual / usefulPlan) * 100)) : 0
      };
    });
  }, [allDatesInRange, rangeConfirmed, plannerRefreshTick, extraColLabel, rangeFrom, rangeTo]);

  // ۲. محاسبات آماری بخش تسک‌ها و فعالیت‌های کانبان
  const tasksInRange = useMemo(() => {
    return tasks.filter((t) => {
      if (!t.scheduled_date) return false;
      if (!rangeFrom || !rangeTo) return false;
      return t.scheduled_date >= rangeFrom && t.scheduled_date <= rangeTo;
    });
  }, [tasks, rangeFrom, rangeTo]);

  const activityFilteredTasks = useMemo(() => {
    return tasksInRange.filter((t) => {
      if (!t.activity_id) return false;
      if (selectedActivityIds.length === 0) return true;
      return selectedActivityIds.includes(t.activity_id);
    });
  }, [tasksInRange, selectedActivityIds]);

  const filteredTasks = useMemo(() => {
    return activityFilteredTasks.filter((t) => {
      const actId = t.activity_id ?? "";
      const tagsForAct = selectedTagsByActivity[actId] ?? [];
      if (tagsForAct.length === 0) return true;
      const taskTags = t.tags ?? [];
      return tagsForAct.some((tag) => taskTags.includes(tag));
    });
  }, [activityFilteredTasks, selectedTagsByActivity]);

  const timelineEntriesInRange = useMemo(() => {
    if (!rangeFrom || !rangeTo) return [];
    return TimelineEntryStore.listByRange(rangeFrom, rangeTo).filter((e) => {
      if (!e.activity_id) return false;
      if (selectedActivityIds.length === 0) return true;
      return selectedActivityIds.includes(e.activity_id);
    });
  }, [rangeFrom, rangeTo, selectedActivityIds]);

  const tagsByActivityId = useMemo(() => {
    const res: Record<string, string[]> = {};
    activityFilteredTasks.forEach((t) => {
      const actId = t.activity_id ?? "";
      if (!res[actId]) res[actId] = [];
      (t.tags ?? []).forEach((tag) => {
        if (!res[actId].includes(tag)) res[actId].push(tag);
      });
    });
    return res;
  }, [activityFilteredTasks]);

  const activeActivities = useMemo(() => {
    return selectedActivityIds.length > 0
      ? activities.filter((a) => selectedActivityIds.includes(a.id))
      : activities.filter((a) => activityFilteredTasks.some((t) => t.activity_id === a.id));
  }, [activities, selectedActivityIds, activityFilteredTasks]);

  const secsByActivity = useMemo(() => {
    const map: Record<string, number> = {};
    filteredTasks.forEach((t) => {
      if (!t.activity_id) return;
      map[t.activity_id] = (map[t.activity_id] || 0) + (t.elapsed_seconds || 0);
    });
    timelineEntriesInRange.forEach((e) => {
      if (!e.activity_id) return;
      const secs = e.duration_seconds ?? 0;
      map[e.activity_id] = (map[e.activity_id] || 0) + secs;
    });
    return map;
  }, [filteredTasks, timelineEntriesInRange]);

  const totalTracked = useMemo(() => {
    return Object.values(secsByActivity).reduce((a, b) => a + b, 0);
  }, [secsByActivity]);

  const totalTimelineSeconds = useMemo(() => {
    return timelineEntriesInRange.reduce((a, e) => a + (e.duration_seconds ?? 0), 0);
  }, [timelineEntriesInRange]);

  // داده‌های نمودار دوناتی (دایره‌ای)
  const pieData = useMemo(() => {
    const arr: { name: string; value: number; color: string }[] = [];
    Object.entries(secsByActivity).forEach(([actId, secs]) => {
      if (secs <= 0) return;
      const act = activities.find((a) => a.id === actId);
      if (act) arr.push({ name: act.name, value: secs, color: act.color });
    });
    return arr;
  }, [secsByActivity, activities]);

  // داده‌های نمودار خطی کانبان
  const activeActivitiesForChart = useMemo(() => {
    return activities.filter((a) => selectedActivityIds.length === 0 || selectedActivityIds.includes(a.id));
  }, [activities, selectedActivityIds]);

  const kanbanLineData = useMemo(() => {
    const dateMap = new Map<string, Record<string, number>>();
    filteredTasks.forEach((t) => {
      const d = t.scheduled_date;
      if (!d || !t.activity_id) return;
      if (!dateMap.has(d)) dateMap.set(d, {});
      const m = dateMap.get(d)!;
      m[t.activity_id] = (m[t.activity_id] || 0) + (t.elapsed_seconds || 0);
    });

    timelineEntriesInRange.forEach((e) => {
      const d = e.date;
      if (!d || !e.activity_id) return;
      if (!dateMap.has(d)) dateMap.set(d, {});
      const m = dateMap.get(d)!;
      m[e.activity_id] = (m[e.activity_id] || 0) + (e.duration_seconds || 0);
    });

    return allDatesInRange.map((date) => {
      const m = dateMap.get(date) || {};
      const entry: Record<string, string | number> = { date: toShamsiShort(date) };
      
      activities.forEach((act) => {
        if (selectedActivityIds.length === 0 || selectedActivityIds.includes(act.id)) {
          entry[act.name] = Math.round((m[act.id] || 0) / 60);
        }
      });
      
      entry.total = Math.round(Object.values(m).reduce((a, b) => a + b, 0) / 60);
      return entry;
    });
  }, [filteredTasks, timelineEntriesInRange, allDatesInRange, activities, selectedActivityIds]);

  // تفکیک زمان بر اساس هر تگ
  const tagBreakdown = useMemo(() => {
    const tagMap: Record<string, { seconds: number; count: number; color?: string }> = {};
    filteredTasks.forEach((t) => {
      const act = activities.find((a) => a.id === t.activity_id);
      const color = act?.color || "#818cf8";
      (t.tags ?? []).forEach((tag) => {
        if (!tagMap[tag]) {
          tagMap[tag] = { seconds: 0, count: 0, color };
        }
        tagMap[tag].seconds += (t.elapsed_seconds || 0);
        tagMap[tag].count += 1;
      });
    });
    return Object.entries(tagMap)
      .map(([tag, data]) => ({ tag, ...data }))
      .sort((a, b) => b.seconds - a.seconds);
  }, [filteredTasks, activities]);

  // تولتیپ سفارشی نمودار خطی کانبان
  const KanbanChartTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      const dataPoint = payload[0].payload;
      const totalSeconds = (dataPoint.total || 0) * 60;

      const itemsWithData = activeActivitiesForChart.filter(
        (a) => dataPoint[a.name] !== undefined && dataPoint[a.name] > 0
      );

      return (
        <div
          className="rounded-xl p-3 shadow-xl border text-right text-xs space-y-2 font-sans"
          style={{ backgroundColor: elevatedSurface, borderColor: hairline, color: fg }}
        >
          <p className="font-bold border-b pb-1.5 mb-1 tabular-nums" style={{ borderColor: hairline }}>
            {label}
          </p>
          {itemsWithData.length > 0 ? (
            <div className="space-y-1.5">
              {itemsWithData.map((a) => (
                <div key={a.id} className="flex items-center justify-between gap-6">
                  <div className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full flex-shrink-0" style={{ backgroundColor: a.color }} />
                    <span style={{ color: fgMuted }}>{a.name}:</span>
                  </div>
                  <span className="font-bold font-mono tabular-nums" style={{ color: fg }}>
                    {formatDuration(dataPoint[a.name] * 60)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[10px]" style={{ color: fgMuted }}>هیچ فعالیتی ثبت نشده</p>
          )}
          <div
            className="border-t pt-1.5 mt-1.5 flex items-center justify-between gap-6 font-bold"
            style={{ borderColor: hairline }}
          >
            <span style={{ color: fg }}>مجموع کل روز:</span>
            <span className="font-mono tabular-nums text-indigo-500 dark:text-indigo-400">
              {formatDuration(totalSeconds)}
            </span>
          </div>
        </div>
      );
    }
    return null;
  };

  const isSingleDaySelected = rangeFrom && rangeTo && rangeFrom === rangeTo;
  const numDays = allDatesInRange.length;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 text-right items-start">
      {/* سایدبار سمت راست: تقویم جمع‌وجور پلنر + فیلترهای تسک و تگ کانبان */}
      <div className="lg:col-span-5 space-y-4">
        <div
          className="p-4 sm:p-5 rounded-2xl border space-y-4"
          style={{ borderColor: hairline, backgroundColor: elevatedSurface }}
        >
          <div className="flex items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: hairline }}>
            <span className="text-xs font-bold tracking-tight" style={{ color: fg }}>
              انتخاب بازه گزارش‌گیری
            </span>
            <span className="text-[11px] font-medium tabular-nums" style={{ color: fgMuted }}>
              {rangeFrom && `از ${toShamsiShort(rangeFrom)}`}
              {rangeTo && ` تا ${toShamsiShort(rangeTo)}`}
            </span>
          </div>

          {pickingEnd && (
            <div className="px-3 py-2 rounded-xl text-center text-[11px] font-medium border border-indigo-500/25 bg-indigo-500/10 text-indigo-400">
              حالا مجدداً روی تقویم کلیک کنید تا روز پایانی انتخاب شود.
            </div>
          )}

          {/* تقویم جلالی جمع‌وجور با ردیاب درصدی درصد اتمام زیر هر روز */}
          <JalaliCalendar
            jy={calJy}
            jm={calJm}
            onPrev={() => { if (calJm === 1) { setCalJy(calJy - 1); setCalJm(12); } else setCalJm(calJm - 1); }}
            onNext={() => { if (calJm === 12) { setCalJy(calJy + 1); setCalJm(1); } else setCalJm(calJm + 1); }}
            canNext={calJy < todayJalali[0] || (calJy === todayJalali[0] && calJm < todayJalali[1])}
            todayGreg={today}
            onDayClick={handleDayClick}
            renderDay={(day, meta) => {
              const isFuture = meta.gregDate > today;
              const inRange = rangeFrom && rangeTo && meta.gregDate >= rangeFrom && meta.gregDate <= rangeTo;
              const isStart = meta.gregDate === rangeFrom;
              const isEnd = meta.gregDate === rangeTo;

              const pct = adherenceMap[meta.gregDate];

              let bgColor = "transparent";
              let textColor = isFuture ? `${fgMuted}44` : fg;
              let borderStyle = `1px solid ${hairline}`;

              if (isStart || isEnd) {
                bgColor = "#6366f1";
                textColor = "#ffffff";
                borderStyle = "1.5px solid #6366f1";
              } else if (inRange) {
                bgColor = "rgba(99,102,241,0.12)";
                textColor = isDark ? "#a5b4fc" : "#4f46e5";
                borderStyle = "1px solid rgba(99,102,241,0.3)";
              } else if (meta.isToday) {
                bgColor = "rgba(16,185,129,0.10)";
                textColor = isDark ? "#34d399" : "#059669";
                borderStyle = "1.5px solid rgba(16,185,129,0.65)";
              }

              let pctColor = isDark ? "text-zinc-500" : "text-slate-400";
              if (pct !== undefined) {
                if (pct >= 80) pctColor = isDark ? "text-emerald-400" : "text-emerald-600";
                else if (pct >= 50) pctColor = isDark ? "text-amber-400" : "text-amber-600";
                else if (pct > 0) pctColor = isDark ? "text-rose-400" : "text-rose-600";
              }

              return (
                <div
                  className="flex flex-col items-center justify-center h-full w-full rounded-xl transition-colors duration-150 p-1 relative"
                  style={{
                    backgroundColor: bgColor,
                    border: borderStyle,
                  }}
                >
                  {meta.isToday && (
                    <div className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  )}

                  <span
                    className="font-bold text-[13px] select-none tabular-nums"
                    style={{ color: isStart || isEnd ? "#ffffff" : textColor }}
                  >
                    {toPersianDigits(day)}
                  </span>
                  {pct !== undefined && pct > 0 && !isFuture && (
                    <span
                      className={`text-[10px] font-bold tracking-tight tabular-nums ${
                        isStart || isEnd ? "text-indigo-100" : pctColor
                      } mt-0.5`}
                    >
                      ٪{toPersianDigits(pct)}
                    </span>
                  )}
                </div>
              );
            }}
          />

          {/* بازه‌های سریع */}
          <div className="grid grid-cols-3 gap-2 pt-1">
            {[
              { label: "امروز", days: 1 },
              { label: "۷ روز اخیر", days: 7 },
              { label: "۳۰ روز اخیر", days: 30 }
            ].map(({ label, days }) => {
              const expectedFrom = addDays(today, -(days - 1));
              const isPresetActive = rangeFrom === expectedFrom && rangeTo === today;
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    const from = addDays(today, -(days - 1));
                    setRangeFrom(from);
                    setRangeTo(today);
                    setPickingEnd(false);
                    setRangeConfirmed(true);
                    const jd = gregorianToJalali(...from.split("-").map(Number) as [number, number, number]);
                    setCalJy(jd[0]);
                    setCalJm(jd[1]);
                  }}
                  className="rounded-xl px-2.5 py-2 text-[11px] font-semibold transition-colors border cursor-pointer whitespace-nowrap"
                  style={{
                    borderColor: isPresetActive ? "rgba(99,102,241,0.45)" : hairline,
                    backgroundColor: isPresetActive ? "rgba(99,102,241,0.10)" : subtleSurface,
                    color: isPresetActive ? (isDark ? "#a5b4fc" : "#4f46e5") : fgMuted
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {/* فیلتر فعالیت‌ها و تسک‌ها */}
          {activities.length > 0 && (
            <div className="space-y-2.5 pt-3 border-t" style={{ borderColor: hairline }}>
              <span className="text-[11px] font-semibold block" style={{ color: fgMuted }}>
                فیلتر فعالیت‌ها
              </span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => { setSelectedActivityIds([]); setSelectedTagsByActivity({}); }}
                  className="rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  style={{
                    border: `1px solid ${selectedActivityIds.length === 0 ? "rgba(99,102,241,0.5)" : hairline}`,
                    backgroundColor: selectedActivityIds.length === 0 ? "rgba(99,102,241,0.12)" : "transparent",
                    color: selectedActivityIds.length === 0 ? (isDark ? "#a5b4fc" : "#4f46e5") : fgMuted
                  }}
                >
                  همه موارد
                </button>
                {activities.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => toggleActivity(a.id)}
                    className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                    style={{
                      border: `1px solid ${selectedActivityIds.includes(a.id) ? a.color : hairline}`,
                      backgroundColor: selectedActivityIds.includes(a.id) ? `${a.color}18` : "transparent",
                      color: selectedActivityIds.includes(a.id) ? a.color : fgMuted
                    }}
                  >
                    <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: a.color }} />
                    {a.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* فیلتر هشتگ‌ها و تگ‌های هر فعالیت */}
          {activeActivities.map((act) => {
            const tagsForAct = tagsByActivityId[act.id] ?? [];
            if (tagsForAct.length === 0) return null;
            const selectedTags = selectedTagsByActivity[act.id] ?? [];
            return (
              <div
                key={act.id}
                className="space-y-2 rounded-xl p-3 border"
                style={{ borderColor: hairline, backgroundColor: subtleSurface }}
              >
                <div className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: act.color }} />
                  <span className="text-[11px] font-semibold" style={{ color: fg }}>
                    هشتگ‌های {act.name}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {tagsForAct.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleTagForActivity(act.id, tag)}
                      className="rounded-lg px-2 py-0.5 text-xs transition-colors cursor-pointer"
                      style={{
                        border: `1px solid ${selectedTags.includes(tag) ? act.color : hairline}`,
                        backgroundColor: selectedTags.includes(tag) ? `${act.color}18` : "transparent",
                        color: selectedTags.includes(tag) ? act.color : fgMuted,
                      }}
                    >
                      #{tag}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}

          {/* دکمه تایید و بروزرسانی آمارها */}
          <button
            type="button"
            onClick={() => { if (rangeFrom && rangeTo) setRangeConfirmed(true); }}
            disabled={!rangeFrom || !rangeTo}
            className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-500 py-2.5 text-xs font-semibold text-white transition-colors disabled:opacity-40 cursor-pointer"
          >
            تایید و بروزرسانی آمارها
          </button>
        </div>

        {/* کادر راهنمای رنگ‌های درصد تحقق */}
        <div
          className="px-4 py-3 rounded-2xl border text-[11px] space-y-2"
          style={{ borderColor: hairline, backgroundColor: subtleSurface }}
        >
          <div className="font-semibold" style={{ color: fg }}>
            راهنمای رنگ درصدهای تقویم
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5" style={{ color: fgMuted }}>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              بالای ۸۰٪ (عالی)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-amber-500" />
              ۵۰٪ تا ۸۰٪ (متوسط)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-rose-500" />
              زیر ۵۰٪ (ضعیف)
            </span>
          </div>
        </div>
      </div>

      {/* بخش اصلی آمار و نمودارها در سمت چپ */}
      <div className="lg:col-span-7 space-y-7">
        {rangeConfirmed && rangeFrom && rangeTo ? (
          <div className="space-y-7">
            {/* ────────── بخش ۱: آمار و راندمان پلنر ────────── */}
            <div className="space-y-4">
              <div className="flex items-center justify-between pb-2.5 border-b" style={{ borderColor: hairline }}>
                <div className="flex items-center gap-2">
                  <BarChart3 className="h-4 w-4 text-indigo-500" strokeWidth={1.85} />
                  <h2 className="text-sm font-bold tracking-tight" style={{ color: fg }}>
                    آمار و راندمان برنامه‌ریزی روزانه
                  </h2>
                </div>
                <span className="text-[11px] font-medium tabular-nums" style={{ color: fgMuted }}>
                  بازه {toPersianDigits(numDays)} روزه
                </span>
              </div>

              {/* نوار شاخص‌های یکپارچه راندمان پلنر */}
              <div
                className="rounded-2xl border overflow-hidden grid grid-cols-2 sm:grid-cols-4"
                style={{ borderColor: hairline, backgroundColor: elevatedSurface }}
              >
                <div
                  className="p-4 flex flex-col justify-between gap-2 border-b sm:border-b-0 border-l"
                  style={{ borderColor: hairline }}
                >
                  <span className="text-[11px] font-medium" style={{ color: fgMuted }}>
                    {isSingleDaySelected ? "مطالعه اصلی" : "میانگین مطالعه اصلی"}
                  </span>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-2xl font-bold font-mono tabular-nums text-indigo-500 dark:text-indigo-400">
                      {toPersianDigits(
                        numDays > 0
                          ? (isSingleDaySelected
                              ? Math.round(rangeStats.totalStudy)
                              : Math.round(rangeStats.totalStudy / numDays))
                          : 0
                      )}
                    </span>
                    <span className="text-[11px]" style={{ color: fgMuted }}>دقیقه</span>
                  </div>
                </div>

                <div
                  className="p-4 flex flex-col justify-between gap-2 border-b sm:border-b-0 sm:border-l"
                  style={{ borderColor: hairline }}
                >
                  <span className="text-[11px] font-medium truncate" style={{ color: fgMuted }} title={extraColLabel}>
                    {isSingleDaySelected ? extraColLabel : `میانگین ${extraColLabel}`}
                  </span>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-2xl font-bold font-mono tabular-nums text-sky-500 dark:text-sky-400">
                      {toPersianDigits(
                        numDays > 0
                          ? (isSingleDaySelected
                              ? Math.round(rangeStats.totalActualExtra)
                              : Math.round(rangeStats.totalActualExtra / numDays))
                          : 0
                      )}
                    </span>
                    <span className="text-[11px]" style={{ color: fgMuted }}>دقیقه</span>
                  </div>
                </div>

                <div
                  className="p-4 flex flex-col justify-between gap-2 border-l"
                  style={{ borderColor: hairline }}
                >
                  <span className="text-[11px] font-medium" style={{ color: fgMuted }}>
                    {isSingleDaySelected ? "کل استراحت" : "میانگین استراحت روزانه"}
                  </span>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-2xl font-bold font-mono tabular-nums text-emerald-500 dark:text-emerald-400">
                      {toPersianDigits(
                        numDays > 0
                          ? (isSingleDaySelected
                              ? Math.round(rangeStats.totalActualRest)
                              : Math.round(rangeStats.totalActualRest / numDays))
                          : 0
                      )}
                    </span>
                    <span className="text-[11px]" style={{ color: fgMuted }}>دقیقه</span>
                  </div>
                </div>

                <div className="p-4 flex flex-col justify-between gap-2">
                  <span className="text-[11px] font-medium" style={{ color: fgMuted }}>
                    تحقق مطالعه · کل مفید
                  </span>
                  <div className="flex items-baseline gap-2 flex-wrap">
                    <span className="text-2xl font-bold font-mono tabular-nums text-amber-500 dark:text-amber-400">
                      {toPersianDigits(rangeStats.studyAdherence)}٪
                    </span>
                    {rangeStats.totalPlanExtra > 0 && (
                      <span className="text-[11px] font-mono tabular-nums" style={{ color: fgMuted }}>
                        کل: {toPersianDigits(rangeStats.averageAdherence)}٪
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* بخش آمار عددی دقیق‌تر پلنر */}
              <div
                className="p-4 sm:p-5 rounded-2xl border space-y-3"
                style={{ borderColor: hairline, backgroundColor: elevatedSurface }}
              >
                <h3 className="text-xs font-bold" style={{ color: fg }}>
                  تحلیل کلی بازه پلنر ({toPersianDigits(numDays)} روز)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2.5 text-xs">
                  <div className="flex items-center justify-between py-1 border-b" style={{ borderColor: hairline }}>
                    <span style={{ color: fgMuted }}>مجموع برنامه مطالعه اصلی</span>
                    <span className="font-semibold font-mono tabular-nums" style={{ color: fg }}>
                      {toPersianDigits(rangeStats.totalPlan)} دقیقه
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-1 border-b" style={{ borderColor: hairline }}>
                    <span style={{ color: fgMuted }}>مجموع مطالعه واقعی ({toPersianDigits(rangeStats.studyAdherence)}٪)</span>
                    <span className="font-semibold font-mono tabular-nums text-indigo-500 dark:text-indigo-400">
                      {toPersianDigits(rangeStats.totalStudy)} دقیقه
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-1 border-b" style={{ borderColor: hairline }}>
                    <span style={{ color: fgMuted }}>مجموع برنامه {extraColLabel}</span>
                    <span className="font-semibold font-mono tabular-nums" style={{ color: fg }}>
                      {toPersianDigits(rangeStats.totalPlanExtra)} دقیقه
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-1 border-b" style={{ borderColor: hairline }}>
                    <span style={{ color: fgMuted }}>مجموع {extraColLabel} واقعی ({toPersianDigits(rangeStats.extraAdherence)}٪)</span>
                    <span className="font-semibold font-mono tabular-nums text-sky-500 dark:text-sky-400">
                      {toPersianDigits(rangeStats.totalActualExtra)} دقیقه
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-1 border-b sm:border-b-0" style={{ borderColor: hairline }}>
                    <span style={{ color: fgMuted }}>مجموع استراحت واقعی</span>
                    <span className="font-semibold font-mono tabular-nums text-emerald-500 dark:text-emerald-400">
                      {toPersianDigits(rangeStats.totalActualRest)} دقیقه
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-1">
                    <span style={{ color: fgMuted }}>روزهای برنامه‌ریزی شده · کل مفید</span>
                    <span className="font-semibold font-mono tabular-nums text-amber-500 dark:text-amber-400">
                      {toPersianDigits(rangeStats.daysWithPlan)} روز ({toPersianDigits(rangeStats.averageAdherence)}٪)
                    </span>
                  </div>
                </div>
              </div>

              {/* نمودار خطی پلنر: مقایسه برنامه در برابر عملکرد واقعی */}
              {plannerTrendData.length > 1 && (
                <div
                  className="p-4 sm:p-5 rounded-2xl border space-y-3"
                  style={{ borderColor: hairline, backgroundColor: elevatedSurface }}
                >
                  <h3 className="text-xs font-bold" style={{ color: fg }}>
                    مقایسه روند مطالعه واقعی، {extraColLabel} و درصد عملکرد
                  </h3>
                  <div style={{ width: "100%", height: 250 }} dir="ltr">
                    <ResponsiveContainer>
                      <LineChart data={plannerTrendData} margin={{ top: 10, right: -5, left: -25, bottom: 5 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke={isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.07)"} />
                        <XAxis dataKey="date" tick={{ fontSize: 10, fill: fgMuted }} />
                        <YAxis yAxisId="left" tick={{ fontSize: 10, fill: fgMuted }} />
                        <YAxis yAxisId="right" orientation="right" domain={[0, 100]} tick={{ fontSize: 10, fill: fgMuted }} />
                        <RechartTooltip
                          formatter={(value, name) => {
                            if (name === "درصد عمل به برنامه") {
                              return [`${toPersianDigits(Number(value))}٪`, name];
                            }
                            return [`${toPersianDigits(Number(value))} دقیقه`, name];
                          }}
                          contentStyle={{
                            backgroundColor: elevatedSurface,
                            border: `1px solid ${hairline}`,
                            borderRadius: 12,
                            direction: "rtl",
                            color: fg,
                            fontSize: 12
                          }}
                        />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        <Line yAxisId="left" type="monotone" dataKey="برنامه مطالعه" stroke="#818cf8" strokeWidth={2} dot={false} />
                        <Line yAxisId="left" type="monotone" dataKey="مطالعه واقعی" stroke="#f59e0b" strokeWidth={2} dot={false} />
                        <Line yAxisId="left" type="monotone" dataKey={`${extraColLabel} واقعی`} stroke="#0ea5e9" strokeWidth={2} dot={false} />
                        <Line yAxisId="right" type="monotone" dataKey="درصد عمل به برنامه" stroke="#10b981" strokeWidth={2.5} dot={{ r: 3 }} activeDot={{ r: 5 }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}
            </div>

            {/* ────────── بخش ۲: آمار و عملکرد تسک‌ها و فعالیت‌های کانبان ────────── */}
            <div className="space-y-4 pt-5 border-t" style={{ borderColor: hairline }}>
              <div className="flex items-center justify-between pb-2 border-b" style={{ borderColor: hairline }}>
                <div className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-emerald-500" strokeWidth={1.85} />
                  <h2 className="text-sm font-bold tracking-tight" style={{ color: fg }}>
                    آمار تفکیکی تسک‌ها و فعالیت‌ها
                  </h2>
                </div>
                <span className="text-[11px] font-medium tabular-nums" style={{ color: fgMuted }}>
                  {toPersianDigits(filteredTasks.length)} تسک در این بازه
                </span>
              </div>

              {/* نوار ۴تایی آمار کانبان */}
              <div
                className="rounded-2xl border overflow-hidden grid grid-cols-2 sm:grid-cols-4"
                style={{ borderColor: hairline, backgroundColor: elevatedSurface }}
              >
                <div
                  className="p-3.5 flex flex-col justify-between gap-1.5 border-b sm:border-b-0 border-l"
                  style={{ borderColor: hairline }}
                >
                  <span className="text-[11px]" style={{ color: fgMuted }}>کل زمان ثبت‌شده</span>
                  <span className="text-lg font-bold font-mono tabular-nums text-indigo-500 dark:text-indigo-400">
                    {formatDuration(totalTracked)}
                  </span>
                </div>
                <div
                  className="p-3.5 flex flex-col justify-between gap-1.5 border-b sm:border-b-0 sm:border-l"
                  style={{ borderColor: hairline }}
                >
                  <span className="text-[11px]" style={{ color: fgMuted }}>تعداد کل تسک‌ها</span>
                  <span className="text-lg font-bold font-mono tabular-nums text-emerald-500 dark:text-emerald-400">
                    {toPersianDigits(filteredTasks.length)}
                  </span>
                </div>
                <div
                  className="p-3.5 flex flex-col justify-between gap-1.5 border-l"
                  style={{ borderColor: hairline }}
                >
                  <span className="text-[11px]" style={{ color: fgMuted }}>تایمر تسک‌ها</span>
                  <span className="text-lg font-bold font-mono tabular-nums text-amber-500 dark:text-amber-400">
                    {formatDuration(totalTracked - totalTimelineSeconds > 0 ? totalTracked - totalTimelineSeconds : 0)}
                  </span>
                </div>
                <div className="p-3.5 flex flex-col justify-between gap-1.5">
                  <span className="text-[11px]" style={{ color: fgMuted }}>تایم‌لاین دستی</span>
                  <span className="text-lg font-bold font-mono tabular-nums text-violet-500 dark:text-violet-400">
                    {formatDuration(totalTimelineSeconds)}
                  </span>
                </div>
              </div>

              {/* نمودار دوناتی (دایره‌ای) توزیع زمان بر اساس فعالیت‌ها */}
              {pieData.length > 0 && (
                <div
                  className="rounded-2xl p-4 sm:p-5 border space-y-3"
                  style={{ borderColor: hairline, backgroundColor: elevatedSurface }}
                >
                  <h3 className="text-xs font-bold" style={{ color: fg }}>
                    توزیع زمان بر اساس فعالیت‌ها
                  </h3>
                  <div className="flex flex-col sm:flex-row items-center gap-5">
                    <div style={{ width: "100%", maxWidth: 210, height: 210 }}>
                      <ResponsiveContainer>
                        <PieChart>
                          <Pie
                            data={pieData}
                            cx="50%"
                            cy="50%"
                            innerRadius={54}
                            outerRadius={82}
                            paddingAngle={2}
                            dataKey="value"
                          >
                            {pieData.map((d, i) => (
                              <Cell key={i} fill={d.color} />
                            ))}
                          </Pie>
                          <RechartTooltip
                            content={({ active, payload }) => {
                              if (active && payload && payload.length) {
                                const item = payload[0];
                                const color = item.payload?.color || "#818cf8";
                                return (
                                  <div
                                    className="rounded-xl px-3 py-2 text-xs shadow-xl border flex items-center gap-2.5"
                                    style={{ backgroundColor: elevatedSurface, borderColor: hairline, color: fg, direction: "rtl" }}
                                  >
                                    <span className="h-2.5 w-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: color }} />
                                    <span className="font-bold">{item.name}:</span>
                                    <span className="font-mono font-bold tabular-nums text-indigo-500 dark:text-indigo-400">
                                      {formatDuration(Number(item.value))}
                                    </span>
                                  </div>
                                );
                              }
                              return null;
                            }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="flex flex-col divide-y flex-1 w-full" style={{ borderColor: hairline }}>
                      {pieData.map((d) => {
                        const pct = totalTracked > 0 ? Math.round((d.value / totalTracked) * 100) : 0;
                        return (
                          <div
                            key={d.name}
                            className="flex items-center justify-between gap-3 py-2 px-1.5 transition-colors"
                            style={{ borderColor: hairline }}
                          >
                            <div className="flex items-center gap-2">
                              <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: d.color }} />
                              <span className="text-xs font-medium" style={{ color: fg }}>{d.name}</span>
                            </div>
                            <span className="text-xs font-semibold font-mono tabular-nums" style={{ color: d.color }}>
                              {formatDuration(d.value)} ({toPersianDigits(pct)}٪)
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* لیست و زمان صرف‌شده برای تک‌تک تسک‌های انتخاب‌شده */}
              <div
                className="rounded-2xl p-4 sm:p-5 border space-y-3"
                style={{ borderColor: hairline, backgroundColor: elevatedSurface }}
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold" style={{ color: fg }}>
                    زمان صرف‌شده برای تک‌تک تسک‌ها
                  </h3>
                  <span className="text-[11px] tabular-nums" style={{ color: fgMuted }}>
                    {filteredTasks.length === 0 ? "بدون تسک" : `${toPersianDigits(filteredTasks.length)} مورد`}
                  </span>
                </div>

                {filteredTasks.length === 0 ? (
                  <div
                    className="p-6 text-center text-xs rounded-xl border border-dashed"
                    style={{ borderColor: hairline, color: fgMuted }}
                  >
                    هیچ تسکی با فیلترهای انتخابی در این بازه ثبت نشده است.
                  </div>
                ) : (
                  <div
                    className="rounded-xl border divide-y max-h-[300px] overflow-y-auto"
                    style={{ borderColor: hairline, backgroundColor: subtleSurface }}
                  >
                    {filteredTasks.map((task) => {
                      const act = activities.find((a) => a.id === task.activity_id);
                      const isDone = task.status === "done";
                      return (
                        <div
                          key={task.id}
                          className="flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors"
                          style={{ borderColor: hairline }}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              {act && (
                                <span className="h-2 w-2 rounded-full flex-shrink-0" style={{ backgroundColor: act.color }} />
                              )}
                              <span
                                className={`text-xs font-semibold truncate ${isDone ? "line-through opacity-60" : ""}`}
                                style={{ color: fg }}
                              >
                                {task.title}
                              </span>
                            </div>
                            {task.tags && task.tags.length > 0 && (
                              <div className="flex flex-wrap gap-2 mt-0.5">
                                {task.tags.map((tag) => (
                                  <span key={tag} className="text-[10px] font-mono text-indigo-500/85 dark:text-indigo-400/85">
                                    #{tag}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-3 flex-shrink-0">
                            <span
                              className="text-[11px] font-medium whitespace-nowrap"
                              style={{
                                color: isDone ? "#10b981" : task.status === "in_progress" ? "#f59e0b" : fgMuted
                              }}
                            >
                              {isDone ? "انجام‌شده" : task.status === "in_progress" ? "در حال انجام" : "در انتظار"}
                            </span>
                            <span className="text-xs font-bold font-mono tabular-nums text-indigo-500 dark:text-indigo-400">
                              {formatDuration(task.elapsed_seconds || 0)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* تفکیک زمان بر اساس تک‌تک تگ‌ها */}
              {tagBreakdown.length > 0 && (
                <div
                  className="rounded-2xl p-4 sm:p-5 border space-y-3"
                  style={{ borderColor: hairline, backgroundColor: elevatedSurface }}
                >
                  <h3 className="text-xs font-bold" style={{ color: fg }}>
                    زمان صرف‌شده به تفکیک هشتگ‌ها و تگ‌ها
                  </h3>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {tagBreakdown.map((item) => (
                      <div
                        key={item.tag}
                        className="p-3 rounded-xl border flex items-center justify-between gap-2"
                        style={{ borderColor: hairline, backgroundColor: subtleSurface }}
                      >
                        <div className="min-w-0">
                          <span className="text-xs font-semibold block truncate" style={{ color: item.color }}>
                            #{item.tag}
                          </span>
                          <span className="text-[10px] tabular-nums" style={{ color: fgMuted }}>
                            {toPersianDigits(item.count)} تسک
                          </span>
                        </div>
                        <span className="text-xs font-bold font-mono tabular-nums" style={{ color: fg }}>
                          {formatDuration(item.seconds)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* نمودار خطی روند فعالیت‌ها در زمان */}
              {kanbanLineData.length > 1 && (
                <div
                  className="rounded-2xl p-4 sm:p-5 border space-y-3"
                  style={{ borderColor: hairline, backgroundColor: elevatedSurface }}
                >
                  <h3 className="text-xs font-bold" style={{ color: fg }}>
                    روند فعالیت‌ها در طول زمان
                  </h3>
                  <div style={{ width: "100%", height: 230 }} dir="ltr">
                    <ResponsiveContainer>
                      <LineChart data={kanbanLineData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke={isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.07)"} />
                        <XAxis dataKey="date" tick={{ fontSize: 10, fill: fgMuted }} />
                        <YAxis tick={{ fontSize: 10, fill: fgMuted }} unit="m" />
                        <RechartTooltip content={<KanbanChartTooltip />} />
                        {activeActivitiesForChart.map((a) => (
                          <Line
                            key={a.id}
                            type="monotone"
                            dataKey={a.name}
                            stroke={a.color}
                            strokeWidth={2}
                            dot={{ r: 3, fill: a.color }}
                          />
                        ))}
                        {(selectedActivityIds.length === 0 || selectedActivityIds.includes("__none__")) && (
                          <Line
                            type="monotone"
                            dataKey="بدون فعالیت"
                            stroke="#94a3b8"
                            strokeWidth={1.5}
                            strokeDasharray="4 4"
                            dot={false}
                          />
                        )}
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div
            className="p-12 text-center text-xs rounded-2xl border border-dashed"
            style={{ borderColor: hairline, color: fgMuted }}
          >
            بازه گزارش را از تقویم سمت راست انتخاب کنید و روی دکمه تایید بزنید.
          </div>
        )}
      </div>
    </div>
  );
}
