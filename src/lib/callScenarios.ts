import { Capacitor } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import {
  CallScenario,
  CallScenarioStore,
  CallStep,
  Habit,
  HabitStore,
  Task,
  TaskStore,
  WeekdayIndex,
  calculateHabitStreak,
  isHabitScheduledForDate,
} from "./store";
import { getGregorianToday, timeToMinutes } from "./shamsi";
import { isValidIsoDate } from "./postpone";
import { flushActiveSubtaskOnTaskTransition } from "./subtaskTiming";

export const ACTIVE_CALL_SESSION_KEY = "focusflow_active_call_session";
export const CALL_RUNTIME_META_KEY = "focusflow_call_runtime_meta";
export const ACTIVE_CALL_CHANGED_EVENT = "focusflow-active-call-changed";

export type ActiveCallStepStatus =
  | "ringing"
  | "active_step"
  | "timer_running"
  | "timer_finished"
  | "guided_views";

export interface ActiveCallSession {
  callId: string;
  isPreview?: boolean;
  currentStepIndex: number;
  skippedStepIds: string[];
  stepStatus: ActiveCallStepStatus;
  timerStartedAt?: number;
  timerTargetSec?: number;
  timerExtended?: boolean;
  snoozedUntil?: number;
  firedKey?: string;
  dateStr: string;
  startedAt: number;
  queue?: string[];
}

export interface CallRuntimeMeta {
  firedKeysByCallId: Record<string, string>;
  snoozedUntilByCallId: Record<string, number>;
  completedTodayByCallId: Record<string, string>;
}

const EMPTY_META: CallRuntimeMeta = {
  firedKeysByCallId: {},
  snoozedUntilByCallId: {},
  completedTodayByCallId: {},
};

export function isAndroidNativeCallRuntime(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
  } catch {
    return false;
  }
}

export function formatLocalIsoDate(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatLocalHHmm(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function getIsoWeekdayUtc(dateStr: string): WeekdayIndex | null {
  if (!isValidIsoDate(dateStr)) return null;
  const [y, m, d] = dateStr.split("T")[0].split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() as WeekdayIndex;
}

export function isCallScheduledForDate(
  scenario: CallScenario,
  dateStr: string,
  habits: ReadonlyArray<Habit>
): boolean {
  if (!scenario || !isValidIsoDate(dateStr)) return false;

  if (scenario.schedule_type === "daily") {
    return true;
  }

  if (scenario.schedule_type === "specific_date") {
    return Boolean(scenario.target_date && scenario.target_date === dateStr);
  }

  if (scenario.schedule_type === "weekdays") {
    const weekday = getIsoWeekdayUtc(dateStr);
    if (weekday === null) return false;
    const days = Array.isArray(scenario.weekdays) ? scenario.weekdays : [];
    return days.includes(weekday);
  }

  if (scenario.schedule_type === "habit_sync") {
    if (!scenario.linked_habit_id) return false;
    const habit = habits.find((h) => h.id === scenario.linked_habit_id);
    if (!habit) return false; // Orphan-safe
    return isHabitScheduledForDate(habit, dateStr);
  }

  return false;
}

export function isCallStepCompletedToday(
  step: CallStep,
  dateStr: string,
  tasks: ReadonlyArray<Task>,
  habits: ReadonlyArray<Habit>
): boolean {
  if (!step) return false;

  if (step.linked_habit_id) {
    const habit = habits.find((h) => h.id === step.linked_habit_id);
    if (habit && Array.isArray(habit.completed_dates) && habit.completed_dates.includes(dateStr)) {
      return true;
    }
  }

  if (step.linked_task_id) {
    const task = tasks.find((t) => t.id === step.linked_task_id);
    if (task && task.status === "done") {
      return true;
    }
  }

  return false;
}

export interface CallExecutionPlan {
  skippedStepIds: string[];
  firstPendingIndex: number;
  shouldTriggerCall: boolean;
}

export function resolveCallExecutionPlan(
  scenario: CallScenario,
  dateStr: string,
  tasks: ReadonlyArray<Task>,
  habits: ReadonlyArray<Habit>
): CallExecutionPlan {
  const steps = Array.isArray(scenario.steps) ? scenario.steps : [];
  if (steps.length === 0) {
    return { skippedStepIds: [], firstPendingIndex: -1, shouldTriggerCall: false };
  }

  const skippedStepIds: string[] = [];
  let firstPendingIndex = -1;

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (isCallStepCompletedToday(step, dateStr, tasks, habits)) {
      skippedStepIds.push(step.id);
    } else if (firstPendingIndex === -1) {
      firstPendingIndex = i;
    }
  }

  return {
    skippedStepIds,
    firstPendingIndex,
    shouldTriggerCall: firstPendingIndex !== -1,
  };
}

export function findNextPendingStepIndex(
  scenario: CallScenario,
  fromIndexExclusive: number,
  skippedStepIds: ReadonlyArray<string>,
  dateStr: string,
  tasks: ReadonlyArray<Task>,
  habits: ReadonlyArray<Habit>
): { nextIndex: number; skippedIds: string[] } {
  const steps = Array.isArray(scenario.steps) ? scenario.steps : [];
  const nextSkipped = new Set(skippedStepIds);

  for (let i = fromIndexExclusive + 1; i < steps.length; i++) {
    const step = steps[i];
    if (nextSkipped.has(step.id)) continue;
    if (isCallStepCompletedToday(step, dateStr, tasks, habits)) {
      nextSkipped.add(step.id);
      continue;
    }
    return { nextIndex: i, skippedIds: Array.from(nextSkipped) };
  }

  return { nextIndex: -1, skippedIds: Array.from(nextSkipped) };
}

export function completeCallStepLinkedItem(
  step: CallStep,
  dateStr: string = getGregorianToday()
): { habitCompleted: boolean; taskCompleted: boolean } {
  let habitCompleted = false;
  let taskCompleted = false;

  if (!step || !step.auto_complete_linked) {
    return { habitCompleted, taskCompleted };
  }

  if (step.linked_habit_id) {
    const habit = HabitStore.list().find((h) => h.id === step.linked_habit_id);
    if (habit) {
      const currentDates = Array.isArray(habit.completed_dates) ? habit.completed_dates : [];
      if (!currentDates.includes(dateStr)) {
        const nextDates = [...currentDates, dateStr];
        const { streakCount, lastCompletedDate } = calculateHabitStreak(nextDates, habit);
        HabitStore.update(habit.id, {
          completed_dates: nextDates,
          streakCount,
          lastCompletedDate: lastCompletedDate || undefined,
        });
        habitCompleted = true;
      }
    }
  }

  if (step.linked_task_id) {
    const task = TaskStore.list().find((t) => t.id === step.linked_task_id);
    if (task && task.status !== "done") {
      const now = Date.now();
      const subtaskPatch = flushActiveSubtaskOnTaskTransition(task, "done", now);
      let nextElapsed = task.elapsed_seconds || 0;
      let nextIntervals = task.intervals || [];
      if (task.status === "in_progress" && task.timer_started_at) {
        const elapsed = Math.max(0, Math.floor((now - task.timer_started_at) / 1000));
        nextElapsed += elapsed;
        nextIntervals = [
          ...nextIntervals,
          {
            id: Math.random().toString(36).slice(2, 11) + now.toString(36),
            started_at: task.timer_started_at,
            ended_at: now,
            elapsed_seconds: elapsed,
            status_at_end: "done",
          },
        ];
      }
      TaskStore.update(task.id, {
        ...subtaskPatch,
        status: "done",
        kanban_column: "done",
        elapsed_seconds: nextElapsed,
        timer_started_at: null,
        completed_at: now,
        intervals: nextIntervals,
      });
      taskCompleted = true;
    }
  }

  if (typeof window !== "undefined") {
    if (habitCompleted) {
      window.dispatchEvent(new CustomEvent("focusflow-habits-updated"));
    }
    if (taskCompleted) {
      window.dispatchEvent(new CustomEvent("tasks-updated"));
    }
  }

  return { habitCompleted, taskCompleted };
}

export function computeRemainingCallTimerSec(
  session: Pick<ActiveCallSession, "timerStartedAt" | "timerTargetSec">,
  nowMs: number = Date.now()
): number {
  const started = Number(session.timerStartedAt);
  const target = Number(session.timerTargetSec);
  if (!Number.isFinite(started) || started <= 0 || !Number.isFinite(target) || target <= 0) {
    return 0;
  }
  const elapsed = Math.max(0, Math.floor((nowMs - started) / 1000));
  return Math.max(0, target - elapsed);
}

export function getCallRuntimeMeta(): CallRuntimeMeta {
  if (typeof localStorage === "undefined") return { ...EMPTY_META };
  try {
    const raw = localStorage.getItem(CALL_RUNTIME_META_KEY);
    if (!raw) return { ...EMPTY_META };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return { ...EMPTY_META };
    return {
      firedKeysByCallId:
        parsed.firedKeysByCallId && typeof parsed.firedKeysByCallId === "object"
          ? parsed.firedKeysByCallId
          : {},
      snoozedUntilByCallId:
        parsed.snoozedUntilByCallId && typeof parsed.snoozedUntilByCallId === "object"
          ? parsed.snoozedUntilByCallId
          : {},
      completedTodayByCallId:
        parsed.completedTodayByCallId && typeof parsed.completedTodayByCallId === "object"
          ? parsed.completedTodayByCallId
          : {},
    };
  } catch {
    return { ...EMPTY_META };
  }
}

export function saveCallRuntimeMeta(meta: CallRuntimeMeta): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(CALL_RUNTIME_META_KEY, JSON.stringify(meta));
  } catch {
    // ignore storage errors
  }
}

function normalizeActiveSession(raw: unknown): ActiveCallSession | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const callId = typeof obj.callId === "string" ? obj.callId.trim() : "";
  if (!callId) return null;

  const validStatuses: ActiveCallStepStatus[] = [
    "ringing",
    "active_step",
    "timer_running",
    "timer_finished",
    "guided_views",
  ];
  const stepStatus = validStatuses.includes(obj.stepStatus as ActiveCallStepStatus)
    ? (obj.stepStatus as ActiveCallStepStatus)
    : "ringing";

  return {
    callId,
    ...(obj.isPreview === true ? { isPreview: true } : {}),
    currentStepIndex:
      typeof obj.currentStepIndex === "number" && Number.isFinite(obj.currentStepIndex)
        ? Math.max(0, Math.round(obj.currentStepIndex))
        : 0,
    skippedStepIds: Array.isArray(obj.skippedStepIds)
      ? obj.skippedStepIds.filter((x): x is string => typeof x === "string")
      : [],
    stepStatus,
    ...(typeof obj.timerStartedAt === "number" && Number.isFinite(obj.timerStartedAt)
      ? { timerStartedAt: obj.timerStartedAt }
      : {}),
    ...(typeof obj.timerTargetSec === "number" && Number.isFinite(obj.timerTargetSec)
      ? { timerTargetSec: obj.timerTargetSec }
      : {}),
    ...(obj.timerExtended === true ? { timerExtended: true } : {}),
    ...(typeof obj.snoozedUntil === "number" && Number.isFinite(obj.snoozedUntil)
      ? { snoozedUntil: obj.snoozedUntil }
      : {}),
    ...(typeof obj.firedKey === "string" ? { firedKey: obj.firedKey } : {}),
    dateStr: typeof obj.dateStr === "string" && isValidIsoDate(obj.dateStr)
      ? obj.dateStr
      : getGregorianToday(),
    startedAt:
      typeof obj.startedAt === "number" && Number.isFinite(obj.startedAt)
        ? obj.startedAt
        : Date.now(),
    ...(Array.isArray(obj.queue)
      ? { queue: obj.queue.filter((x): x is string => typeof x === "string" && x.trim().length > 0) }
      : {}),
  };
}

function dispatchActiveCallChanged(session: ActiveCallSession | null): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(ACTIVE_CALL_CHANGED_EVENT, { detail: session }));
  }
}

export function getActiveCallSessionSync(): ActiveCallSession | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(ACTIVE_CALL_SESSION_KEY);
    if (!raw) return null;
    return normalizeActiveSession(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveActiveCallSession(
  session: ActiveCallSession | null,
  silent: boolean = false
): void {
  if (typeof localStorage !== "undefined") {
    try {
      if (session) {
        localStorage.setItem(ACTIVE_CALL_SESSION_KEY, JSON.stringify(session));
      } else {
        localStorage.removeItem(ACTIVE_CALL_SESSION_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }

  if (Capacitor.isNativePlatform()) {
    if (session) {
      Preferences.set({
        key: ACTIVE_CALL_SESSION_KEY,
        value: JSON.stringify(session),
      }).catch(() => {});
    } else {
      Preferences.remove({ key: ACTIVE_CALL_SESSION_KEY }).catch(() => {});
    }
  }

  if (!silent) {
    dispatchActiveCallChanged(session);
  }
}

export async function loadPersistedActiveCallSession(): Promise<ActiveCallSession | null> {
  const local = getActiveCallSessionSync();
  if (local) return local;

  if (Capacitor.isNativePlatform()) {
    try {
      const res = await Preferences.get({ key: ACTIVE_CALL_SESSION_KEY });
      if (res.value) {
        const parsed = normalizeActiveSession(JSON.parse(res.value));
        if (parsed) {
          if (typeof localStorage !== "undefined") {
            localStorage.setItem(ACTIVE_CALL_SESSION_KEY, JSON.stringify(parsed));
          }
          return parsed;
        }
      }
    } catch {
      // ignore preference errors
    }
  }

  return null;
}

function isTimeFormatHHmm(value?: string): value is string {
  return typeof value === "string" && /^\d{1,2}:\d{2}$/.test(value.trim());
}

export function evaluateDueCalls(
  now: Date = new Date(),
  options?: { forceNative?: boolean }
): ActiveCallSession | null {
  if (!options?.forceNative && !isAndroidNativeCallRuntime()) {
    return null;
  }

  const nowMs = now.getTime();
  const dateStr = formatLocalIsoDate(now);
  const hhmm = formatLocalHHmm(now);
  const nowMin = now.getHours() * 60 + now.getMinutes();

  const scenarios = CallScenarioStore.list().filter((c) => c.enabled);
  const scenarioById = new Map(scenarios.map((c) => [c.id, c]));
  const tasks = TaskStore.list();
  const habits = HabitStore.list();
  const meta = getCallRuntimeMeta();
  let metaChanged = false;

  const existing = getActiveCallSessionSync();

  // Validate existing active call session (orphan / snooze expiry check)
  if (existing) {
    const existingScenario =
      CallScenarioStore.get(existing.callId) || scenarioById.get(existing.callId) || null;
    if (!existingScenario) {
      saveActiveCallSession(null);
      return null;
    }

    if (existing.snoozedUntil && !existing.isPreview) {
      if (nowMs >= existing.snoozedUntil) {
        const plan = resolveCallExecutionPlan(existingScenario, dateStr, tasks, habits);
        if (!plan.shouldTriggerCall) {
          meta.completedTodayByCallId[existingScenario.id] = dateStr;
          delete meta.snoozedUntilByCallId[existingScenario.id];
          saveCallRuntimeMeta(meta);
          return advanceOrClearCallQueue(existing.queue || [], dateStr, tasks, habits, meta);
        }
        const woken: ActiveCallSession = {
          ...existing,
          stepStatus: "ringing",
          currentStepIndex: plan.firstPendingIndex,
          skippedStepIds: plan.skippedStepIds,
          dateStr,
          startedAt: nowMs,
        };
        delete woken.snoozedUntil;
        delete meta.snoozedUntilByCallId[existingScenario.id];
        saveCallRuntimeMeta(meta);
        saveActiveCallSession(woken);
        return woken;
      }
      // Still snoozed -> allow checking other due calls, or return null while waiting
    } else {
      // Currently active non-snoozed session: do not interrupt, only append newly due calls to queue
      const dueNowIds: string[] = [];
      for (const sc of scenarios) {
        if (sc.id === existing.callId) continue;
        if (existing.queue?.includes(sc.id)) continue;
        const firedKey = findDueFiredKeyForScenario(sc, dateStr, hhmm, nowMin, nowMs, meta, habits);
        if (!firedKey) continue;
        const plan = resolveCallExecutionPlan(sc, dateStr, tasks, habits);
        if (!plan.shouldTriggerCall) {
          meta.firedKeysByCallId[sc.id] = firedKey;
          meta.completedTodayByCallId[sc.id] = dateStr;
          metaChanged = true;
          continue;
        }
        meta.firedKeysByCallId[sc.id] = firedKey;
        delete meta.snoozedUntilByCallId[sc.id];
        metaChanged = true;
        dueNowIds.push(sc.id);
      }

      if (dueNowIds.length > 0) {
        const updated: ActiveCallSession = {
          ...existing,
          queue: Array.from(new Set([...(existing.queue || []), ...dueNowIds])),
        };
        if (metaChanged) saveCallRuntimeMeta(meta);
        saveActiveCallSession(updated);
        return updated;
      }

      if (metaChanged) saveCallRuntimeMeta(meta);
      return existing;
    }
  }

  // No active (non-snoozed) session -> evaluate all due scenarios
  const dueScenarios: Array<{ scenario: CallScenario; firedKey: string; plan: CallExecutionPlan }> = [];
  for (const sc of scenarios) {
    if (existing?.callId === sc.id && existing.snoozedUntil && nowMs < existing.snoozedUntil) {
      continue;
    }
    const firedKey = findDueFiredKeyForScenario(sc, dateStr, hhmm, nowMin, nowMs, meta, habits);
    if (!firedKey) continue;

    const plan = resolveCallExecutionPlan(sc, dateStr, tasks, habits);
    if (!plan.shouldTriggerCall) {
      meta.firedKeysByCallId[sc.id] = firedKey;
      meta.completedTodayByCallId[sc.id] = dateStr;
      delete meta.snoozedUntilByCallId[sc.id];
      metaChanged = true;
      continue;
    }

    dueScenarios.push({ scenario: sc, firedKey, plan });
  }

  if (dueScenarios.length === 0) {
    if (metaChanged) saveCallRuntimeMeta(meta);
    return null;
  }

  for (const item of dueScenarios) {
    meta.firedKeysByCallId[item.scenario.id] = item.firedKey;
    delete meta.snoozedUntilByCallId[item.scenario.id];
  }
  saveCallRuntimeMeta(meta);

  const first = dueScenarios[0];
  const queueIds = dueScenarios.slice(1).map((d) => d.scenario.id);
  if (existing?.snoozedUntil && existing.callId !== first.scenario.id) {
    queueIds.push(existing.callId);
  }

  const nextSession: ActiveCallSession = {
    callId: first.scenario.id,
    currentStepIndex: first.plan.firstPendingIndex,
    skippedStepIds: first.plan.skippedStepIds,
    stepStatus: "ringing",
    firedKey: first.firedKey,
    dateStr,
    startedAt: nowMs,
    ...(queueIds.length > 0 ? { queue: Array.from(new Set(queueIds)) } : {}),
  };

  saveActiveCallSession(nextSession);
  return nextSession;
}

function findDueFiredKeyForScenario(
  sc: CallScenario,
  dateStr: string,
  _hhmm: string,
  nowMin: number,
  nowMs: number,
  meta: CallRuntimeMeta,
  habits: ReadonlyArray<Habit>
): string | null {
  if (!sc.enabled) return null;
  if (!isCallScheduledForDate(sc, dateStr, habits)) return null;

  const snoozeTs = meta.snoozedUntilByCallId[sc.id];
  if (typeof snoozeTs === "number" && snoozeTs > 0) {
    if (nowMs < snoozeTs) {
      return null;
    }
    return `snooze_${dateStr}_${Math.floor(snoozeTs / 60000)}`;
  }

  if (sc.trigger_mode === "morning_on_open") {
    const startMin = isTimeFormatHHmm(sc.time) ? timeToMinutes(sc.time) : 0;
    const morningKey = `morning_${dateStr}`;
    if (
      nowMin >= startMin &&
      meta.firedKeysByCallId[sc.id] !== morningKey &&
      meta.completedTodayByCallId[sc.id] !== dateStr
    ) {
      return morningKey;
    }
    return null;
  }

  if (sc.trigger_mode === "scheduled") {
    if (!isTimeFormatHHmm(sc.time)) return null;
    const schedMin = timeToMinutes(sc.time);
    const cleanTime = sc.time.trim();
    const key = `${dateStr}_${cleanTime}`;
    if (meta.firedKeysByCallId[sc.id] === key) return null;
    // Allow 15-minute catch-up window if Android woke up slightly late
    if (nowMin >= schedMin && nowMin <= schedMin + 15) {
      return key;
    }
  }

  return null;
}

function advanceOrClearCallQueue(
  queue: string[],
  dateStr: string,
  tasks: ReadonlyArray<Task>,
  habits: ReadonlyArray<Habit>,
  meta: CallRuntimeMeta
): ActiveCallSession | null {
  for (let i = 0; i < queue.length; i++) {
    const nextId = queue[i];
    const nextScenario = CallScenarioStore.get(nextId);
    if (!nextScenario || !nextScenario.enabled) continue;
    const plan = resolveCallExecutionPlan(nextScenario, dateStr, tasks, habits);
    if (!plan.shouldTriggerCall) {
      meta.completedTodayByCallId[nextScenario.id] = dateStr;
      continue;
    }
    const remaining = queue.slice(i + 1);
    const nextSession: ActiveCallSession = {
      callId: nextScenario.id,
      currentStepIndex: plan.firstPendingIndex,
      skippedStepIds: plan.skippedStepIds,
      stepStatus: "ringing",
      dateStr,
      startedAt: Date.now(),
      ...(remaining.length > 0 ? { queue: remaining } : {}),
    };
    saveCallRuntimeMeta(meta);
    saveActiveCallSession(nextSession);
    return nextSession;
  }

  saveCallRuntimeMeta(meta);
  saveActiveCallSession(null);
  return null;
}

export function startManualCallPreview(callId: string): ActiveCallSession | null {
  const scenario = CallScenarioStore.get(callId);
  if (!scenario || scenario.steps.length === 0) return null;
  const session: ActiveCallSession = {
    callId: scenario.id,
    isPreview: true,
    currentStepIndex: 0,
    skippedStepIds: [],
    stepStatus: "ringing",
    dateStr: getGregorianToday(),
    startedAt: Date.now(),
  };
  saveActiveCallSession(session);
  return session;
}

export function triggerCallFromNotification(callId: string): ActiveCallSession | null {
  if (!isAndroidNativeCallRuntime()) return null;
  const scenario = CallScenarioStore.get(callId);
  if (!scenario || !scenario.enabled) return null;

  const current = getActiveCallSessionSync();
  if (current && current.callId === callId && !current.snoozedUntil) {
    return current;
  }

  const dateStr = getGregorianToday();
  const tasks = TaskStore.list();
  const habits = HabitStore.list();
  const plan = resolveCallExecutionPlan(scenario, dateStr, tasks, habits);
  if (!plan.shouldTriggerCall) return null;

  if (current && !current.snoozedUntil && current.callId !== callId) {
    const updated: ActiveCallSession = {
      ...current,
      queue: Array.from(new Set([...(current.queue || []), callId])),
    };
    saveActiveCallSession(updated);
    return updated;
  }

  const meta = getCallRuntimeMeta();
  delete meta.snoozedUntilByCallId[callId];
  saveCallRuntimeMeta(meta);

  const session: ActiveCallSession = {
    callId: scenario.id,
    currentStepIndex: plan.firstPendingIndex,
    skippedStepIds: plan.skippedStepIds,
    stepStatus: "ringing",
    dateStr,
    startedAt: Date.now(),
  };
  saveActiveCallSession(session);
  return session;
}

export function snoozeActiveCallSession(
  minutes?: number
): { snoozedUntil: number } | null {
  const session = getActiveCallSessionSync();
  if (!session) return null;
  const scenario = CallScenarioStore.get(session.callId);

  if (session.isPreview) {
    saveActiveCallSession(null);
    return null;
  }

  if (scenario && !scenario.allow_snooze) {
    return null;
  }

  const snoozeMin = Math.max(1, Math.round(minutes ?? scenario?.snooze_minutes ?? 10));
  const snoozedUntil = Date.now() + snoozeMin * 60 * 1000;

  const meta = getCallRuntimeMeta();
  meta.snoozedUntilByCallId[session.callId] = snoozedUntil;
  saveCallRuntimeMeta(meta);

  const nextQueue = session.queue || [];
  if (nextQueue.length > 0) {
    const tasks = TaskStore.list();
    const habits = HabitStore.list();
    const advanced = advanceOrClearCallQueue(nextQueue, session.dateStr, tasks, habits, meta);
    if (advanced) {
      return { snoozedUntil };
    }
  }

  saveActiveCallSession({
    ...session,
    stepStatus: "ringing",
    snoozedUntil,
    timerStartedAt: undefined,
    timerTargetSec: undefined,
    timerExtended: undefined,
  });

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("focusflow-reminders-reschedule"));
  }
  return { snoozedUntil };
}

export function finishActiveCallSession(): ActiveCallSession | null {
  const session = getActiveCallSessionSync();
  if (!session) return null;

  if (session.isPreview) {
    saveActiveCallSession(null);
    return null;
  }

  const meta = getCallRuntimeMeta();
  meta.completedTodayByCallId[session.callId] = session.dateStr || getGregorianToday();
  delete meta.snoozedUntilByCallId[session.callId];

  const queue = session.queue || [];
  if (queue.length > 0) {
    return advanceOrClearCallQueue(
      queue,
      session.dateStr || getGregorianToday(),
      TaskStore.list(),
      HabitStore.list(),
      meta
    );
  }

  saveCallRuntimeMeta(meta);
  saveActiveCallSession(null);
  return null;
}

export function getAllowedViewsForActiveCall(
  session: ActiveCallSession | null,
  scenario: CallScenario | null
): string[] | null {
  if (!session || !scenario) return null;
  if (session.stepStatus !== "guided_views") return null;
  const views = Array.isArray(scenario.allowed_views)
    ? scenario.allowed_views.filter((v) => typeof v === "string" && v.trim())
    : [];
  return views.length > 0 ? views : ["ai", "planner"];
}
