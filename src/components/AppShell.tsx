import React, { useState, useEffect, useCallback, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { App as CapacitorApp } from "@capacitor/app";
import { ThemeProvider } from "@/lib/ThemeContext";
import { useThemeStyles } from "@/lib/useThemeStyles";
import { Task, Habit, WeekdayIndex, StudyTopic, Note, NoteFolder, NoteLedgerItem, NoteSortMode, NoteType, CalendarEvent, CalendarEventInput, CallScenario, CallScenarioStore, TaskStore, HabitStore, TopicStore, NoteStore, NoteFolderStore, CalendarEventStore, RecurringActivity, RecurringActivityStore, confirmAndDelete, calculateHabitStreak } from "@/lib/store";
import { flushActiveSubtaskOnTaskTransition } from "@/lib/subtaskTiming";
import { getGregorianToday, addDays } from "@/lib/shamsi";
import { syncManager } from "@/lib/sync"; // مقداردهی اولیه سیستم هماهنگ‌سازی خودکار کلاینت با لپ‌تاپ
import {
  clearIntroSessionState,
  getIntroSessionState,
  getLastIntroTimeRaw,
  saveIntroSessionState,
  shouldShowIntro,
} from "@/lib/introTiming";
import {
  ACTIVE_CALL_CHANGED_EVENT,
  ActiveCallSession,
  evaluateDueCalls,
  getActiveCallSessionSync,
  getAllowedViewsForActiveCall,
  isAndroidNativeCallRuntime,
  loadPersistedActiveCallSession,
} from "@/lib/callScenarios";
import TopBar from "@/components/layout/TopBar";
import Sidebar from "@/components/layout/Sidebar";
import TaskManagerView from "@/views/TaskManagerView";
import KanbanView from "@/views/KanbanView";
import EmergencyPostponeView from "@/views/EmergencyPostponeView";
import HabitTrackerView from "@/views/HabitTrackerView";
import SRSView from "@/views/SRSView";
import QuizTrackerView from "@/views/QuizTrackerView";
import NotesView from "@/views/NotesView";
import MotivationView from "@/views/MotivationView";
import GoingUpView from "@/views/GoingUpView";
import PlannerView from "@/views/PlannerView";
import CalendarView from "@/views/CalendarView";
import SettingsView from "@/views/SettingsView";
import TaharatView from "@/views/TaharatView";
import CallsView from "@/views/CallsView";
import AiChatView from "@/views/AiChatView";
import ActiveCallOverlay from "@/components/calls/ActiveCallOverlay";
import TaharatAmbientOverlay from "@/components/taharat/TaharatAmbientOverlay";
import PlannerFloatingTimer from "@/components/planner/PlannerFloatingTimer";
import PrayerTimelineBar from "@/components/prayer/PrayerTimelineBar";
import { TimeCheckService } from "@/lib/timeCheck";
import { startReminderScheduler, runActiveRemindersCheck } from "@/lib/notifications";
import { AudioStorageService } from "@/lib/audioStorage";
import { AppViewId, VIEW_TITLES } from "@/lib/navigation";
import { APP_SETTINGS_EVENT, AppSettings, AppSettingsService } from "@/lib/appSettings";
import IntroStressOverlay from "@/components/shared/IntroStressOverlay";
import BackupModal from "@/components/shared/BackupModal";
import DeleteConfirmationModal from "@/components/shared/DeleteConfirmationModal";
import PullToRefresh from "@/components/shared/PullToRefresh";

const ALL_INTERVALS = [1, 3, 7, 14, 30, 60];
const DEFAULT_STAGES = 4;

function AppContent() {
  const { bg, fg, fgMuted, cardBorder } = useThemeStyles();
  const [appSettings, setAppSettings] = useState<AppSettings>(() => AppSettingsService.get());
  const [view, setView] = useState<AppViewId>(() => {
    if (typeof window !== "undefined") {
      // Clear legacy localStorage value to prevent old state from overriding the default
      localStorage.removeItem("focusflow_current_view");
      
      const saved = sessionStorage.getItem("focusflow_current_view");
      if (saved && saved in VIEW_TITLES) return saved as AppViewId;
    }
    return AppSettingsService.getEffectiveStartView();
  });

  useEffect(() => {
    sessionStorage.setItem("focusflow_current_view", view);
  }, [view]);

  useEffect(() => {
    const syncAppSettings = () => setAppSettings(AppSettingsService.get());
    window.addEventListener(APP_SETTINGS_EVENT, syncAppSettings);
    window.addEventListener("focusflow-db-synced", syncAppSettings);
    window.addEventListener("focusflow-data-changed", syncAppSettings);
    return () => {
      window.removeEventListener(APP_SETTINGS_EVENT, syncAppSettings);
      window.removeEventListener("focusflow-db-synced", syncAppSettings);
      window.removeEventListener("focusflow-data-changed", syncAppSettings);
    };
  }, []);

  const [menuOpen, setMenuOpen] = useState(false);
  const [tasks, setTasks] = useState<Task[]>(() => TaskStore.list());
  const [habits, setHabits] = useState<Habit[]>(() => HabitStore.list());
  const [topics, setTopics] = useState<StudyTopic[]>(() => TopicStore.list());
  const [activities, setActivities] = useState<RecurringActivity[]>(() => RecurringActivityStore.list());
  const [notes, setNotes] = useState<Note[]>(() => NoteStore.list());
  const [noteFolders, setNoteFolders] = useState<NoteFolder[]>(() => NoteFolderStore.list());
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>(() => CalendarEventStore.list());
  const [callScenarios, setCallScenarios] = useState<CallScenario[]>(() => CallScenarioStore.list());
  const [activeCallSession, setActiveCallSession] = useState<ActiveCallSession | null>(() =>
    getActiveCallSessionSync()
  );
  const [loading, setLoading] = useState(false);
  const [showIntro, setShowIntro] = useState(false);
  const [introKey, setIntroKey] = useState(0);
  const showIntroRef = useRef(false);
  const manualIntroRef = useRef(false);
  const mountedRef = useRef(true);
  const activeCallRef = useRef<ActiveCallSession | null>(activeCallSession);
  const menuOpenRef = useRef(menuOpen);

  useEffect(() => {
    activeCallRef.current = activeCallSession;
  }, [activeCallSession]);

  useEffect(() => {
    menuOpenRef.current = menuOpen;
  }, [menuOpen]);

  const activeCallScenario = activeCallSession
    ? callScenarios.find((c) => c.id === activeCallSession.callId) ||
      CallScenarioStore.get(activeCallSession.callId)
    : null;
  const visibleCallSession =
    activeCallSession && !activeCallSession.snoozedUntil ? activeCallSession : null;
  const allowedViewsLocked = getAllowedViewsForActiveCall(
    visibleCallSession,
    activeCallScenario
  );
  const allowedViewsLockedRef = useRef<string[] | null>(allowedViewsLocked);

  useEffect(() => {
    allowedViewsLockedRef.current = allowedViewsLocked;
  }, [allowedViewsLocked]);

  useEffect(() => {
    if (allowedViewsLocked && allowedViewsLocked.length > 0 && !allowedViewsLocked.includes(view)) {
      setView(allowedViewsLocked[0] as AppViewId);
    }
  }, [allowedViewsLocked, view]);

  useEffect(() => {
    showIntroRef.current = showIntro;
  }, [showIntro]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const handleNavigate = (e: Event) => {
      const customEvent = e as CustomEvent<{ view: string }>;
      const nextView = customEvent.detail?.view;
      if (!nextView) return;
      const locked = allowedViewsLockedRef.current;
      if (locked && !locked.includes(nextView)) {
        return;
      }
      setView(nextView as AppViewId);
    };
    window.addEventListener("navigate-view", handleNavigate as any);
    return () => window.removeEventListener("navigate-view", handleNavigate as any);
  }, []);

  useEffect(() => {
    const handleActiveCallChanged = (e: Event) => {
      const next = (e as CustomEvent<ActiveCallSession | null>).detail ?? getActiveCallSessionSync();
      setActiveCallSession(next);
    };
    window.addEventListener(ACTIVE_CALL_CHANGED_EVENT, handleActiveCallChanged);
    return () => window.removeEventListener(ACTIVE_CALL_CHANGED_EVENT, handleActiveCallChanged);
  }, []);

  // Android-only enforcement scheduler, cold-start call session recovery & hardware back lock
  useEffect(() => {
    if (!isAndroidNativeCallRuntime()) {
      return;
    }

    let cancelled = false;
    const initNativeCallEngine = async () => {
      const persisted = await loadPersistedActiveCallSession();
      if (cancelled || !mountedRef.current) return;
      if (persisted) {
        setActiveCallSession(persisted);
      }
      const evaluated = evaluateDueCalls();
      if (!cancelled && mountedRef.current && evaluated !== undefined) {
        setActiveCallSession(getActiveCallSessionSync());
      }
    };
    void initNativeCallEngine();

    const intervalId = setInterval(() => {
      evaluateDueCalls();
    }, 10_000);

    const handleNativeFocus = () => {
      evaluateDueCalls();
    };
    const handleNativeVisibility = () => {
      if (document.visibilityState === "visible") {
        evaluateDueCalls();
      }
    };
    const handleNativeDataSync = () => {
      evaluateDueCalls();
    };

    window.addEventListener("focus", handleNativeFocus);
    window.addEventListener("visibilitychange", handleNativeVisibility);
    window.addEventListener("focusflow-data-changed", handleNativeDataSync);
    window.addEventListener("focusflow-db-synced", handleNativeDataSync);

    const backListenerPromise = CapacitorApp.addListener("backButton", () => {
      const cur = activeCallRef.current;
      if (cur && !cur.snoozedUntil) {
        if (menuOpenRef.current) {
          setMenuOpen(false);
        }
        return;
      }
      if (menuOpenRef.current) {
        setMenuOpen(false);
        return;
      }
      CapacitorApp.minimizeApp().catch(() => {});
    });

    return () => {
      cancelled = true;
      clearInterval(intervalId);
      window.removeEventListener("focus", handleNativeFocus);
      window.removeEventListener("visibilitychange", handleNativeVisibility);
      window.removeEventListener("focusflow-data-changed", handleNativeDataSync);
      window.removeEventListener("focusflow-db-synced", handleNativeDataSync);
      void backListenerPromise.then((handle) => handle.remove()).catch(() => {});
    };
  }, []);

  // Check 3-hour limit and mid-flow resume for Intro Overlay
  const checkIntro = useCallback(async () => {
    const autoIntroEnabled = AppSettingsService.get().autoShowIntro;
    const activeSession = getIntroSessionState();
    if (activeSession?.active) {
      if (activeSession.manual || (autoIntroEnabled && shouldShowIntro(getLastIntroTimeRaw()))) {
        manualIntroRef.current = Boolean(activeSession.manual);
        setShowIntro(true);
      } else {
        clearIntroSessionState();
        manualIntroRef.current = false;
        setShowIntro(false);
      }
      return;
    }

    if (showIntroRef.current || !autoIntroEnabled) return;

    let lastTimeRaw = getLastIntroTimeRaw();
    if (!lastTimeRaw) {
      await syncManager.waitForInitialSync(1000);
      if (!mountedRef.current) return;
      const sessionAfterSync = getIntroSessionState();
      if (sessionAfterSync?.active || showIntroRef.current || !AppSettingsService.get().autoShowIntro) return;
      lastTimeRaw = getLastIntroTimeRaw();
    }

    if (AppSettingsService.get().autoShowIntro && shouldShowIntro(lastTimeRaw)) {
      manualIntroRef.current = false;
      saveIntroSessionState({
        active: true,
        step: 1,
        userChoice: null,
        showReasonInput: false,
        unsatisfiedReason: "",
        manual: false,
      });
      setShowIntro(true);
    }
  }, []);

  useEffect(() => {
    // Check on mount
    void checkIntro();
    TimeCheckService.init();
    AudioStorageService.getAllAudio().catch(() => {});

    // راه‌اندازی بررسی مستمر یادآورهای عادت‌ها و تسک‌ها
    const stopReminders = startReminderScheduler();

    // Check when window gets focus or page visibility changes (especially for suspended mobile tabs)
    const handleFocus = () => {
      void checkIntro();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void checkIntro();
        runActiveRemindersCheck();
      }
    };

    window.addEventListener("focus", handleFocus);
    window.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      stopReminders();
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [checkIntro]);

  // Listen for triggering intro overlay on demand
  useEffect(() => {
    const handleTrigger = () => {
      manualIntroRef.current = true;
      saveIntroSessionState({
        active: true,
        step: 1,
        userChoice: null,
        showReasonInput: false,
        unsatisfiedReason: "",
        manual: true,
      });
      setIntroKey((prev) => prev + 1);
      setShowIntro(true);
    };
    window.addEventListener("trigger-intro-overlay", handleTrigger);
    return () => window.removeEventListener("trigger-intro-overlay", handleTrigger);
  }, []);

  // File synchronization and Setup states
  const [isBackupOpen, setIsBackupOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{
    title: string;
    onConfirm: () => void;
  } | null>(null);

  // Set up listener for delete confirmation requests from components
  useEffect(() => {
    const handleRequestDelete = (e: Event) => {
      const customEvent = e as CustomEvent<{ title: string; onConfirm: () => void }>;
      const { title, onConfirm } = customEvent.detail;
      const isSafeMode = localStorage.getItem("focusflow_safe_mode") !== "false";
      if (isSafeMode) {
        setPendingDelete({ title, onConfirm });
      } else {
        onConfirm();
      }
    };
    window.addEventListener("request-delete", handleRequestDelete as any);
    return () => window.removeEventListener("request-delete", handleRequestDelete as any);
  }, []);

  // Load data on mount and refresh when synced from server
  const reloadAllData = useCallback(() => {
    setTasks(TaskStore.list());
    setHabits(HabitStore.list());
    setTopics(TopicStore.list());
    setActivities(RecurringActivityStore.list());
    setNotes(NoteStore.list());
    setNoteFolders(NoteFolderStore.list());
    setCalendarEvents(CalendarEventStore.list());
    setCallScenarios(CallScenarioStore.list());
  }, []);

  useEffect(() => {
    reloadAllData();
    setLoading(false);

    const handler = () => setActivities(RecurringActivityStore.list());
    const dataChangedHandler = () => reloadAllData();
    const dbSyncedHandler = () => {
      reloadAllData();
      if (!manualIntroRef.current && !shouldShowIntro(getLastIntroTimeRaw())) {
        clearIntroSessionState();
        setShowIntro(false);
      }
    };
    window.addEventListener("activities-updated", handler);
    window.addEventListener("focusflow-db-synced", dbSyncedHandler);
    window.addEventListener("focusflow-data-changed", dataChangedHandler);
    
    return () => {
      window.removeEventListener("activities-updated", handler);
      window.removeEventListener("focusflow-db-synced", dbSyncedHandler);
      window.removeEventListener("focusflow-data-changed", dataChangedHandler);
    };
  }, [reloadAllData]);

  const refreshActivities = useCallback(() => {
    setActivities(RecurringActivityStore.list());
  }, []);

  const createTask = useCallback(
    (data: {
      title: string;
      priority: "low" | "medium" | "high";
      scheduled_date: string;
      description?: string;
      comment?: string;
      tags?: string[];
      activity_id?: string | null;
    }) => {
      const descText = typeof data.description === "string" ? data.description : "";
      const commentText = typeof data.comment === "string" ? data.comment.trim() : "";
      const resolvedDescription =
        descText.trim() && commentText && descText.trim() !== commentText
          ? `${commentText}\n${descText}`
          : descText.trim()
            ? descText
            : commentText;
      const { comment: _legacyComment, ...restData } = data;
      TaskStore.create({
        ...restData,
        status: "todo",
        kanban_column: "todo",
        description: resolvedDescription,
        elapsed_seconds: 0,
        timer_started_at: null,
        timeline_slot: null,
        timeline_date: null,
        activity_id: data.activity_id ?? null,
        intervals: [],
      });
      setTasks(TaskStore.list());
    },
    []
  );

  const changeTaskStatus = useCallback((task: Task, status: "todo" | "in_progress" | "done") => {
    const now = Date.now();
    const subtaskPatch = flushActiveSubtaskOnTaskTransition(task, status, now);
    let extraData: Partial<Task> = { status, kanban_column: status, ...subtaskPatch };
    if (status === "in_progress") {
      extraData.timer_started_at = now;
      extraData.completed_at = null;
    } else if (task.status === "in_progress") {
      const elapsed = task.timer_started_at ? Math.floor((now - task.timer_started_at) / 1000) : 0;
      extraData.elapsed_seconds = (task.elapsed_seconds || 0) + elapsed;
      extraData.timer_started_at = null; 
      if (task.timer_started_at) {
        const newInterval = {
          id: Math.random().toString(36).substr(2, 9) + Date.now().toString(36),
          started_at: task.timer_started_at,
          ended_at: now,
          elapsed_seconds: elapsed,
          status_at_end: status,
        };
        extraData.intervals = [...(task.intervals || []), newInterval];
      }
    }
    if (status === "done") {
      extraData.completed_at = now;
    } else {
      extraData.completed_at = null;
    }
    const updated = TaskStore.update(task.id, extraData);
    if (updated) setTasks((prev) => prev.map((t) => (t.id === task.id ? updated : t)));
  }, []);

  const deleteTask = useCallback((id: string) => {
    const task = tasks.find((t) => t.id === id);
    const title = task ? `تسک: ${task.title}` : "تسک";
    confirmAndDelete(title, () => {
      TaskStore.delete(id);
      setTasks((prev) => prev.filter((t) => t.id !== id));
    });
  }, [tasks]);

  const moveKanban = useCallback((id: string, column: "todo" | "in_progress" | "done", extraData?: Partial<Task>) => {
    const task = tasks.find((t) => t.id === id);
    if (!task) return;
    const now = Date.now();
    const subtaskPatch = flushActiveSubtaskOnTaskTransition(task, column, now);
    let finalExtraData = { ...extraData, ...subtaskPatch, kanban_column: column, status: column };
    
    if (column === "done" && task.status === "in_progress" && task.timer_started_at) {
      finalExtraData = {
        ...finalExtraData,
        timer_started_at: task.timer_started_at,
      };
    }
    if (column === "done") {
      finalExtraData.completed_at = now;
    } else {
      finalExtraData.completed_at = null;
    }

    if (task.status === "in_progress" && column !== "in_progress") {
      const elapsed = task.timer_started_at ? Math.floor((now - task.timer_started_at) / 1000) : 0;
      if (task.timer_started_at) {
        const newInterval = {
          id: Math.random().toString(36).substr(2, 9) + Date.now().toString(36),
          started_at: task.timer_started_at,
          ended_at: now,
          elapsed_seconds: elapsed,
          status_at_end: column,
        };
        finalExtraData.intervals = [...(task.intervals || []), newInterval];
      }
      finalExtraData.timer_started_at = null;
    }
    
    const updated = TaskStore.update(id, finalExtraData);
    if (updated) setTasks((prev) => prev.map((t) => (t.id === id ? updated : t)));
  }, [tasks]);

  const createHabit = useCallback((data: { name: string; color: string; target_weekdays?: WeekdayIndex[]; allow_bonus_days?: boolean }) => {
    HabitStore.create({ ...data, completed_dates: [] });
    setHabits(HabitStore.list());
  }, []);

  const toggleHabit = useCallback((habit: Habit, date?: string, force?: boolean) => {
    if (!force && (habit.is_pinned || habit.id === "system-habit-stay-in-study")) return;
    const targetDate = date || getGregorianToday();
    const dates = habit.completed_dates || [];
    const newDates = dates.includes(targetDate) ? dates.filter((d) => d !== targetDate) : [...dates, targetDate];
    const { streakCount, lastCompletedDate } = calculateHabitStreak(newDates, habit);
    const updated = HabitStore.update(habit.id, {
      completed_dates: newDates,
      streakCount,
      lastCompletedDate: lastCompletedDate || undefined
    });
    if (updated) setHabits(HabitStore.list());
  }, []);

  const deleteHabit = useCallback((id: string) => {
    const habit = habits.find((h) => h.id === id);
    const title = habit ? `عادت: ${habit.name}` : "عادت";
    confirmAndDelete(title, () => {
      HabitStore.delete(id);
      setHabits(HabitStore.list());
    });
  }, [habits]);

  const updateHabit = useCallback((id: string, data: Partial<Habit>) => {
    const updated = HabitStore.update(id, data);
    if (updated) setHabits(HabitStore.list());
  }, []);

  const createTopic = useCallback(
    (data: { title: string; description?: string; total_stages?: number }) => {
      const today = getGregorianToday();
      const stages = data.total_stages ?? DEFAULT_STAGES;
      TopicStore.create({
        title: data.title,
        description: data.description,
        last_reviewed_date: today,
        next_review_date: addDays(today, ALL_INTERVALS[0]),
        current_interval: ALL_INTERVALS[0],
        review_count: 0,
        total_stages: stages,
      });
      setTopics(TopicStore.list());
    },
    []
  );

  const reviewTopic = useCallback((topic: StudyTopic) => {
    const today = getGregorianToday();
    const stages = topic.total_stages ?? DEFAULT_STAGES;
    const intervals = ALL_INTERVALS.slice(0, stages);
    const nextCount = (topic.review_count || 0) + 1;
    const completed = nextCount >= stages;
    const interval = intervals[Math.min(nextCount, intervals.length - 1)];
    const updated = TopicStore.update(topic.id, {
      last_reviewed_date: today,
      next_review_date: completed ? undefined : addDays(today, interval),
      current_interval: completed ? 0 : interval,
      review_count: nextCount,
    });
    if (updated) {
      setTopics((prev) =>
        prev
          .map((t) => (t.id === topic.id ? updated : t))
          .sort((a, b) => (a.next_review_date || "").localeCompare(b.next_review_date || ""))
      );
    }
  }, []);

  const deleteTopic = useCallback((id: string) => {
    const topic = topics.find((t) => t.id === id);
    const title = topic ? `موضوع مرور: ${topic.title}` : "موضوع مرور";
    confirmAndDelete(title, () => {
      TopicStore.delete(id);
      setTopics((prev) => prev.filter((t) => t.id !== id));
    });
  }, [topics]);

  const updateTopic = useCallback((id: string, data: Partial<StudyTopic>) => {
    const updated = TopicStore.update(id, data);
    if (updated) {
      setTopics((prev) =>
        prev
          .map((t) => (t.id === id ? updated : t))
          .sort((a, b) => (a.next_review_date || "").localeCompare(b.next_review_date || ""))
      );
    }
  }, []);

  const createNote = useCallback((data: {
    title: string;
    content: string;
    folder: string;
    folder_id?: string | null;
    tags: string[];
    note_type?: NoteType;
    ledger_items?: NoteLedgerItem[];
  }): Note => {
    const created = NoteStore.create(data);
    setNotes(NoteStore.list());
    return created;
  }, []);

  const updateNote = useCallback((id: string, data: Partial<Note>) => {
    const updated = NoteStore.update(id, data);
    if (updated) {
      setNotes(NoteStore.list());
    }
  }, []);

  const deleteNote = useCallback((id: string) => {
    const note = NoteStore.list().find((n) => n.id === id);
    const title = note ? `یادداشت: ${note.title}` : "یادداشت";
    confirmAndDelete(title, () => {
      NoteStore.delete(id);
      setNotes((prev) => prev.filter((n) => n.id !== id));
    });
  }, []);

  const createNoteFolder = useCallback((name: string, parentId?: string | null): NoteFolder | null => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const created = NoteFolderStore.create({ name: trimmed, parent_id: parentId ?? null });
    setNoteFolders(NoteFolderStore.list());
    return created;
  }, []);

  const renameNoteFolder = useCallback((id: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const updated = NoteFolderStore.update(id, { name: trimmed });
    if (updated) {
      setNoteFolders(NoteFolderStore.list());
    }
  }, []);

  const moveNoteFolder = useCallback((id: string, parentId: string | null) => {
    const updated = NoteFolderStore.update(id, { parent_id: parentId });
    if (updated) {
      setNoteFolders(NoteFolderStore.list());
    }
  }, []);

  const togglePinNoteFolder = useCallback((id: string) => {
    const target = NoteFolderStore.list().find((f) => f.id === id);
    if (!target) return;
    const updated = NoteFolderStore.update(id, { is_pinned: !target.is_pinned });
    if (updated) {
      setNoteFolders(NoteFolderStore.list());
    }
  }, []);

  const changeNoteFolderSortMode = useCallback((id: string, sortMode: NoteSortMode) => {
    const updated = NoteFolderStore.update(id, { sort_mode: sortMode });
    if (updated) {
      setNoteFolders(NoteFolderStore.list());
    }
  }, []);

  const deleteNoteFolder = useCallback((id: string) => {
    const folder = NoteFolderStore.list().find((f) => f.id === id);
    const title = folder
      ? `پوشه «${folder.name}» (یادداشت‌های داخل آن به «همه یادداشت‌ها» و زیرپوشه‌های آن یک سطح بالاتر منتقل می‌شوند)`
      : "پوشه یادداشت (یادداشت‌ها حذف نمی‌شوند و زیرپوشه‌ها حفظ می‌شوند)";
    confirmAndDelete(title, () => {
      NoteFolderStore.delete(id);
      setNoteFolders(NoteFolderStore.list());
      setNotes(NoteStore.list());
    });
  }, []);

  const createCalendarEvent = useCallback((data: CalendarEventInput) => {
    CalendarEventStore.create(data);
    setCalendarEvents(CalendarEventStore.list());
  }, []);

  const updateCalendarEvent = useCallback((id: string, data: Partial<CalendarEvent>) => {
    const updated = CalendarEventStore.update(id, data);
    if (updated) {
      setCalendarEvents(CalendarEventStore.list());
    }
  }, []);

  const deleteCalendarEvent = useCallback((id: string) => {
    const ev = CalendarEventStore.list().find((e) => e.id === id);
    const title = ev ? `رویداد: ${ev.title}` : "رویداد تقویم";
    confirmAndDelete(title, () => {
      CalendarEventStore.delete(id);
      setCalendarEvents((prev) => prev.filter((e) => e.id !== id));
    });
  }, []);

  if (loading) {
    return (
      <div style={{ backgroundColor: bg, color: fg, minHeight: "100vh" }} className="flex items-center justify-center">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-white/10 border-t-indigo-500" />
      </div>
    );
  }

  const isFixedViewportView = view === "notes";

  return (
    <PullToRefresh>
      <div dir="rtl" className={`${isFixedViewportView ? "h-dvh overflow-hidden" : "min-h-screen"} flex flex-col font-sans transition-colors duration-300`} style={{ backgroundColor: bg, color: fg }}>
      <TaharatAmbientOverlay />
      {/* نوار بالایی و تایم‌لاین نماز به صورت چسبان در بالای صفحه */}
      <div className="sticky top-0 z-30 w-full shrink-0">
        <TopBar 
          view={view} 
          menuOpen={menuOpen} 
          onMenuToggle={() => setMenuOpen((o) => !o)} 
        />
        {appSettings.showPrayerBar && <PrayerTimelineBar />}
        <ActiveCallOverlay
          variant="sticky"
          session={visibleCallSession}
          scenario={activeCallScenario}
          currentView={view}
          onNavigateView={(nextViewId) => setView(nextViewId as AppViewId)}
        />
      </div>
      <PlannerFloatingTimer />
      <Sidebar 
        open={menuOpen} 
        view={view} 
        onViewChange={(v) => setView(v as typeof view)} 
        onClose={() => setMenuOpen(false)} 
        onOpenBackup={() => setIsBackupOpen(true)}
        allowedViewsLocked={allowedViewsLocked}
      />
      <main className={`mx-auto px-4 flex-1 w-full ${isFixedViewportView ? "py-3 sm:py-4 overflow-hidden min-h-0 flex flex-col max-w-5xl" : view === "settings" ? "py-6 max-w-6xl" : "py-6 max-w-5xl"}`}>
        <AnimatePresence mode="wait">
          <motion.div
            key={view}
            className={isFixedViewportView ? "flex-1 min-h-0 flex flex-col" : undefined}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.3 }}
          >
            {view === "tasks" && (
              <TaskManagerView tasks={tasks} activities={activities} onAdd={createTask} onStatusChange={changeTaskStatus} onDelete={deleteTask} onActivitiesChange={refreshActivities} />
            )}
            {view === "kanban" && (
              <KanbanView tasks={tasks} activities={activities} onMove={moveKanban} onTasksChange={setTasks} />
            )}
            {view === "postpone" && (
              <EmergencyPostponeView
                tasks={tasks}
                activities={activities}
                onTasksUpdated={() => setTasks(TaskStore.list())}
              />
            )}
            {view === "planner" && (
              <PlannerView />
            )}
            {view === "calendar" && (
              <CalendarView
                events={calendarEvents}
                onAdd={createCalendarEvent}
                onUpdate={updateCalendarEvent}
                onDelete={deleteCalendarEvent}
              />
            )}
            {view === "habits" && (
              <HabitTrackerView habits={habits} onAdd={createHabit} onToggle={toggleHabit} onDelete={deleteHabit} onUpdate={updateHabit} />
            )}
            {view === "going_up" && (
              <GoingUpView />
            )}
            {view === "srs" && (
              <SRSView topics={topics} onAdd={createTopic} onReview={reviewTopic} onDelete={deleteTopic} onUpdateTopic={updateTopic} />
            )}
            {view === "quiz" && <QuizTrackerView />}
            {view === "notes" && (
              <NotesView
                notes={notes}
                folders={noteFolders}
                onAdd={createNote}
                onUpdate={updateNote}
                onDelete={deleteNote}
                onCreateFolder={createNoteFolder}
                onRenameFolder={renameNoteFolder}
                onMoveFolder={moveNoteFolder}
                onTogglePinFolder={togglePinNoteFolder}
                onChangeFolderSortMode={changeNoteFolderSortMode}
                onDeleteFolder={deleteNoteFolder}
              />
            )}
            {view === "motivation" && (
              <MotivationView />
            )}
            {view === "taharat" && (
              <TaharatView />
            )}
            {view === "calls" && (
              <CallsView />
            )}
            {view === "ai" && (
              <AiChatView />
            )}
            {view === "settings" && (
              <SettingsView
                onNavigateView={(v) => setView(v as AppViewId)}
                onOpenBackup={() => setIsBackupOpen(true)}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      <footer className={`mt-auto text-center text-xs select-none shrink-0 ${isFixedViewportView ? "py-2" : "py-4"}`} style={{ color: fgMuted }}>
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/5 border text-[11px]" style={{ borderColor: cardBorder }}>
          <span>نسخه</span>
          <span className="font-semibold">۸.۰.۵</span>
        </div>
      </footer>

      {/* Backup & Restore Modal */}
      <AnimatePresence>
        {isBackupOpen && (
          <BackupModal 
            isOpen={isBackupOpen} 
            onClose={() => setIsBackupOpen(false)} 
            onSuccess={() => window.location.reload()} 
          />
        )}
      </AnimatePresence>

      {/* Unified Deletion Safety Modal */}
      <AnimatePresence>
        {pendingDelete && (
          <DeleteConfirmationModal
            title={pendingDelete.title}
            onConfirm={() => {
              pendingDelete.onConfirm();
              setPendingDelete(null);
            }}
            onCancel={() => setPendingDelete(null)}
          />
        )}
      </AnimatePresence>

      {/* Intro Stress-induction Countdown Overlay */}
      <AnimatePresence>
        {showIntro && (
          <IntroStressOverlay
            key={introKey}
            onClose={() => {
              manualIntroRef.current = false;
              setShowIntro(false);
            }}
          />
        )}
      </AnimatePresence>

      <ActiveCallOverlay
        variant="modal"
        session={visibleCallSession}
        scenario={activeCallScenario}
      />

      </div>
    </PullToRefresh>
  );
}

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error("FocusFlow App Crash caught by ErrorBoundary:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ backgroundColor: "#0d0d0d", color: "#fafafa", minHeight: "100vh", padding: 24, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", direction: "rtl", fontFamily: "system-ui, sans-serif" }}>
          <div style={{ maxWidth: 440, width: "100%", background: "#18181b", padding: 24, borderRadius: 16, border: "1px solid rgba(255,255,255,0.1)", textAlign: "center" }}>
            <h2 style={{ fontSize: 18, fontWeight: "bold", marginBottom: 12, color: "#f87171" }}>خطا در بارگذاری برنامه</h2>
            <p style={{ fontSize: 13, color: "#a1a1aa", marginBottom: 16 }}>{this.state.error?.message || "خطای ناشناخته رخ داده است."}</p>
            <button
              onClick={() => {
                sessionStorage.clear();
                window.location.reload();
              }}
              style={{ background: "#6366f1", color: "#fff", border: "none", padding: "10px 20px", borderRadius: 10, cursor: "pointer", fontWeight: "bold", fontSize: 13 }}
            >
              بارگذاری مجدد
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function AppShell() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <AppContent />
      </ThemeProvider>
    </ErrorBoundary>
  );
}
