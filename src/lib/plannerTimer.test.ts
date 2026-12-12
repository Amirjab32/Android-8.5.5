import test from "node:test";
import assert from "node:assert/strict";
import {
  PlannerTimerService,
  computeMissedRestPatch,
  computePlannerDayKpis,
  hasTimeSlotEnded,
  isMissedWorkSlot,
  isSlotCurrentTime,
  parseTimeSlotBounds,
  parseTimeSlotDuration,
  resolvePlannerTimerLane,
} from "./plannerTimer";
import { PlannerEntry, PlannerStore, getLocalModifiedTime } from "./store";

function createMockLocalStorage() {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

function createMockWindow() {
  const listeners = new Map<string, Array<(e: any) => void>>();
  return {
    localStorage: createMockLocalStorage(),
    addEventListener(type: string, cb: (e: any) => void) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type)!.push(cb);
    },
    removeEventListener(type: string, cb: (e: any) => void) {
      const list = listeners.get(type) || [];
      listeners.set(type, list.filter((fn) => fn !== cb));
    },
    dispatchEvent(_event: any) {
      return true;
    },
  };
}

function makeEntry(overrides: Partial<PlannerEntry> = {}): PlannerEntry {
  return {
    id: "entry-1",
    date: "2026-11-29",
    time_slot: "15:00 - 18:00",
    is_checked: false,
    plan_main: "",
    plan_rest: "",
    actual_main: "",
    actual_rest: "",
    subject: "",
    created_date: "2026-11-29",
    order: 0,
    ...overrides,
  };
}

test("parseTimeSlotBounds extracts start, end, duration, midnight crossing and returns null for 00:00 - 00:00", () => {
  assert.deepEqual(parseTimeSlotBounds("15:00 - 18:00"), {
    startMin: 900,
    endMin: 1080,
    durationMin: 180,
    crossesMidnight: false,
  });

  // Persian/Arabic digits, hidden RTL/LTR markers, Persian separator
  assert.deepEqual(parseTimeSlotBounds("\u200f۱۸:۰۰ تا ۱۹:۰۰\u200e"), {
    startMin: 1080,
    endMin: 1140,
    durationMin: 60,
    crossesMidnight: false,
  });

  // Reversed RTL order
  assert.deepEqual(parseTimeSlotBounds("09:00 - 07:30"), {
    startMin: 450,
    endMin: 540,
    durationMin: 90,
    crossesMidnight: false,
  });

  // Midnight crossing
  assert.deepEqual(parseTimeSlotBounds("23:00 - 01:00"), {
    startMin: 1380,
    endMin: 60,
    durationMin: 120,
    crossesMidnight: true,
  });

  // PM/AM labels
  assert.deepEqual(parseTimeSlotBounds("3 عصر - 6 عصر"), {
    startMin: 900,
    endMin: 1080,
    durationMin: 180,
    crossesMidnight: false,
  });

  assert.equal(parseTimeSlotBounds("00:00 - 00:00"), null);
  assert.equal(parseTimeSlotBounds("09:00 - 09:00"), null);
  assert.equal(parseTimeSlotBounds(""), null);
  assert.equal(parseTimeSlotDuration("00:00 - 00:00"), 0);
});

test("hasTimeSlotEnded handles future, today, midnight crossing, and past days accurately", () => {
  const nowEvening = new Date(2026, 10, 29, 19, 0, 1); // 2026-11-29 19:00:01
  assert.equal(hasTimeSlotEnded("18:00 - 19:00", "2026-11-30", nowEvening), false);
  assert.equal(hasTimeSlotEnded("18:00 - 19:00", "2026-11-29", nowEvening), true);
  assert.equal(hasTimeSlotEnded("18:00 - 19:00", "2026-11-29", new Date(2026, 10, 29, 18, 59, 59)), false);
  assert.equal(hasTimeSlotEnded("23:00 - 01:00", "2026-11-29", new Date(2026, 10, 29, 23, 30, 0)), false);

  // Yesterday's midnight-crossing slot still ongoing at 00:30, ended at 01:00
  assert.equal(hasTimeSlotEnded("23:00 - 01:00", "2026-11-28", new Date(2026, 10, 29, 0, 30, 0)), false);
  assert.equal(hasTimeSlotEnded("23:00 - 01:00", "2026-11-28", new Date(2026, 10, 29, 1, 0, 0)), true);

  // Past regular slot
  assert.equal(hasTimeSlotEnded("18:00 - 19:00", "2026-11-28", new Date(2026, 10, 29, 0, 5, 0)), true);
  assert.equal(hasTimeSlotEnded("00:00 - 00:00", "2026-11-28", nowEvening), false);
  assert.equal(isSlotCurrentTime("18:00 - 19:00", "2026-11-29", new Date(2026, 10, 29, 18, 30, 0)), true);
  assert.equal(isSlotCurrentTime("18:00 - 19:00", "2026-11-29", nowEvening), false);
});

test("Scenario 1: stopTimer completes remaining slot or planned duration as actual_rest", () => {
  const mockWindow = createMockWindow();
  (globalThis as any).window = mockWindow;
  (globalThis as any).localStorage = mockWindow.localStorage;

  // Case A: plan_main and plan_rest empty, slot is 15:00 - 18:00 (180 mins), studied 120 mins -> 60 rest
  const emptyPlanEntry = PlannerStore.create("2026-11-29", {
    time_slot: "15:00 - 18:00",
    subject: "فیزیک",
  });
  const timerA = PlannerTimerService.startTimer(emptyPlanEntry, 180);
  // Simulate 120 minutes elapsed
  mockWindow.localStorage.setItem(
    "focusflow_active_planner_timer",
    JSON.stringify({ ...timerA, startedAt: Date.now() - 120 * 60 * 1000 })
  );
  const resA = PlannerTimerService.stopTimer(emptyPlanEntry.id);
  assert.ok(resA?.entry);
  assert.equal(resA.entry.actual_main, "120");
  assert.equal(resA.entry.actual_rest, "60");

  // Case B: plan_main = 180, plan_rest = 0, studied 120 mins -> 60 rest
  const plannedEntry = PlannerStore.create("2026-11-29", {
    time_slot: "18:00 - 21:00",
    plan_main: "180",
    plan_rest: "0",
    subject: "ریاضی",
  });
  const timerB = PlannerTimerService.startTimer(plannedEntry, 180);
  mockWindow.localStorage.setItem(
    "focusflow_active_planner_timer",
    JSON.stringify({ ...timerB, startedAt: Date.now() - 120 * 60 * 1000 })
  );
  const resB = PlannerTimerService.stopTimer(plannedEntry.id);
  assert.ok(resB?.entry);
  assert.equal(resB.entry.actual_main, "120");
  assert.equal(resB.entry.actual_rest, "60");
});

test("Scenario 2: computeMissedRestPatch fills missed rest safely and preserves existing subject or manual edits", () => {
  const now = new Date(2026, 10, 29, 19, 1, 0);

  // Untouched ended slot with empty subject -> fills actual_rest from slot duration and sets subject to استراحت
  const missedEmpty = makeEntry({
    id: "e1",
    date: "2026-11-29",
    time_slot: "15:00 - 18:00",
  });
  assert.deepEqual(computeMissedRestPatch(missedEmpty, now, null), {
    actual_rest: "180",
    subject: "استراحت",
  });

  // Untouched ended slot with existing subject & plan -> keeps subject, uses plannedSum
  const missedWithSubject = makeEntry({
    id: "e2",
    date: "2026-11-29",
    time_slot: "18:00 - 19:00",
    plan_main: "45",
    plan_rest: "15",
    subject: "زبان",
  });
  assert.deepEqual(computeMissedRestPatch(missedWithSubject, now, null), {
    actual_rest: "60",
  });

  // Safety checks: active timer, checked, elapsed_seconds > 0, ongoing slot, manual "0"
  assert.equal(computeMissedRestPatch(missedEmpty, now, "e1"), null);
  assert.equal(computeMissedRestPatch(makeEntry({ ...missedEmpty, timer_started_at: 123 }), now, null), null);
  assert.equal(computeMissedRestPatch(makeEntry({ ...missedEmpty, is_checked: true }), now, null), null);
  assert.equal(computeMissedRestPatch(makeEntry({ ...missedEmpty, elapsed_seconds: 10 }), now, null), null);
  assert.equal(computeMissedRestPatch(makeEntry({ ...missedEmpty, time_slot: "18:00 - 20:00" }), now, null), null);
  assert.equal(computeMissedRestPatch(makeEntry({ ...missedEmpty, actual_main: "0" }), now, null), null);
  assert.equal(computeMissedRestPatch(makeEntry({ ...missedEmpty, actual_rest: "0" }), now, null), null);
  assert.equal(computeMissedRestPatch(makeEntry({ ...missedEmpty, time_slot: "00:00 - 00:00" }), now, null), null);
});

test("Untouched fresh device keeps mtime at 0", () => {
  const mockWindow = createMockWindow();
  (globalThis as any).window = mockWindow;
  (globalThis as any).localStorage = mockWindow.localStorage;
  PlannerStore.listByDate("2026-11-29");
  assert.equal(getLocalModifiedTime(), 0);
});

test("Scenario 3: Timer routes to actual_extra when only plan_extra > 0, prioritizes actual_main when both exist, and balances rest", () => {
  const mockWindow = createMockWindow();
  (globalThis as any).window = mockWindow;
  (globalThis as any).localStorage = mockWindow.localStorage;

  assert.equal(resolvePlannerTimerLane({ plan_main: "", plan_extra: "120" }), "extra");
  assert.equal(resolvePlannerTimerLane({ plan_main: "60", plan_extra: "60" }), "main");
  assert.equal(resolvePlannerTimerLane({ plan_main: "", plan_extra: "" }), "main");

  // Extra-only row (e.g. shop shift): 120m planned extra, 30m planned rest, 20m already in actual_extra + 80m timed -> 100m actual_extra, 50m actual_rest
  const shopEntry = PlannerStore.create("2026-11-29", {
    time_slot: "09:00 - 11:30",
    plan_main: "",
    plan_extra: "120",
    plan_rest: "30",
    actual_extra: "20",
    subject: "مغازه",
  });
  const timerExtra = PlannerTimerService.startTimer(shopEntry, 150);
  assert.equal(timerExtra.targetLane, "extra");
  assert.equal(timerExtra.accumulatedSeconds, 1200);
  mockWindow.localStorage.setItem(
    "focusflow_active_planner_timer",
    JSON.stringify({ ...timerExtra, startedAt: Date.now() - 80 * 60 * 1000 })
  );
  const stopExtra = PlannerTimerService.stopTimer(shopEntry.id);
  assert.ok(stopExtra?.entry);
  assert.equal(stopExtra.entry.actual_extra, "100");
  assert.equal(stopExtra.entry.actual_main, "");
  assert.equal(stopExtra.entry.actual_rest, "50");

  // Mixed row (both plan_main and plan_extra > 0): prioritizes actual_main and subtracts both lanes from total budget (90 + 60 + 30 = 180)
  const mixedEntry = PlannerStore.create("2026-11-29", {
    time_slot: "14:00 - 17:00",
    plan_main: "90",
    plan_extra: "60",
    plan_rest: "30",
    actual_extra: "60",
    subject: "ترکیبی",
  });
  const timerMixed = PlannerTimerService.startTimer(mixedEntry, 180);
  assert.equal(timerMixed.targetLane, "main");
  mockWindow.localStorage.setItem(
    "focusflow_active_planner_timer",
    JSON.stringify({ ...timerMixed, startedAt: Date.now() - 80 * 60 * 1000 })
  );
  const stopMixed = PlannerTimerService.stopTimer(mixedEntry.id);
  assert.ok(stopMixed?.entry);
  assert.equal(stopMixed.entry.actual_main, "80");
  assert.equal(stopMixed.entry.actual_extra, "60");
  assert.equal(stopMixed.entry.actual_rest, "40");
});

test("Scenario 4: computeMissedRestPatch detects missed plan_extra slots and skips already logged actual_extra rows", () => {
  const now = new Date(2026, 10, 29, 19, 1, 0);

  const missedExtra = makeEntry({
    id: "e-extra-1",
    date: "2026-11-29",
    time_slot: "15:00 - 18:00",
    plan_main: "",
    plan_extra: "150",
    plan_rest: "30",
    subject: "مغازه",
  });
  assert.deepEqual(computeMissedRestPatch(missedExtra, now, null), {
    actual_rest: "180",
  });

  const loggedExtra = makeEntry({
    ...missedExtra,
    actual_extra: "140",
  });
  assert.equal(computeMissedRestPatch(loggedExtra, now, null), null);
});

test("Scenario 5: Pure plan_rest routine routes timer to actual_rest, checks slot on stop, and avoids missed-slot flagging", () => {
  const mockWindow = createMockWindow();
  (globalThis as any).window = mockWindow;
  (globalThis as any).localStorage = mockWindow.localStorage;

  assert.equal(
    resolvePlannerTimerLane({ plan_main: "", plan_extra: "", plan_rest: "45" }),
    "rest"
  );

  const restEntry = PlannerStore.create("2026-11-29", {
    time_slot: "12:30 - 13:15",
    plan_main: "",
    plan_extra: "",
    plan_rest: "45",
    subject: "ناهار و استراحت",
  });

  const started = PlannerTimerService.startTimer(restEntry, 45);
  assert.equal(started.targetLane, "rest");

  mockWindow.localStorage.setItem(
    "focusflow_active_planner_timer",
    JSON.stringify({ ...started, startedAt: Date.now() - 35 * 60 * 1000 })
  );

  const stopped = PlannerTimerService.stopTimer(restEntry.id);
  assert.ok(stopped?.entry);
  assert.equal(stopped.entry.actual_rest, "35");
  assert.equal(stopped.entry.actual_main, "");
  assert.equal(stopped.entry.actual_extra, "");
  assert.equal(stopped.entry.is_checked, true);

  const afterEnd = new Date(2026, 10, 29, 15, 0, 0);
  assert.equal(computeMissedRestPatch(stopped.entry, afterEnd, null), null);
  assert.equal(isMissedWorkSlot(stopped.entry, "2026-11-29", afterEnd, null), false);
});

test("Scenario 6: computePlannerDayKpis handles active extra days without plan_main and computes restPct & totalUsefulPct", () => {
  const entries: PlannerEntry[] = [
    makeEntry({
      id: "k1",
      plan_main: "",
      plan_extra: "200",
      plan_rest: "40",
      actual_main: "",
      actual_extra: "150",
      actual_rest: "20",
      is_checked: true,
    }),
    makeEntry({
      id: "k2",
      plan_main: "",
      plan_extra: "",
      plan_rest: "60",
      actual_main: "",
      actual_extra: "",
      actual_rest: "30",
      is_checked: false,
    }),
  ];

  const kpis = computePlannerDayKpis(entries);
  assert.equal(kpis.planMain, 0);
  assert.equal(kpis.actualMain, 0);
  assert.equal(kpis.mainPct, null);
  assert.equal(kpis.planExtra, 200);
  assert.equal(kpis.actualExtra, 150);
  assert.equal(kpis.extraPct, 75);
  assert.equal(kpis.planRest, 100);
  assert.equal(kpis.actualRest, 50);
  assert.equal(kpis.restPct, 50);
  assert.equal(kpis.totalUsefulPct, 75);
  assert.equal(kpis.checkedCount, 1);
  assert.equal(kpis.completedSlotsPct, 50);
});

test("Scenario 7: isMissedWorkSlot flags ended missed work slots even after auto-rest patch, and ignores rest/checked/timed slots", () => {
  const now = new Date(2026, 10, 29, 19, 0, 0);

  const missedMainWithAutoRest = makeEntry({
    id: "m1",
    date: "2026-11-29",
    time_slot: "08:00 - 10:00",
    plan_main: "100",
    plan_rest: "20",
    actual_main: "",
    actual_extra: "",
    actual_rest: "120",
    is_checked: false,
    elapsed_seconds: 0,
  });
  assert.equal(isMissedWorkSlot(missedMainWithAutoRest, "2026-11-29", now, null), true);

  const missedExtra = makeEntry({
    id: "m2",
    date: "2026-11-29",
    time_slot: "10:00 - 12:00",
    plan_main: "",
    plan_extra: "120",
    actual_extra: "",
    is_checked: false,
  });
  assert.equal(isMissedWorkSlot(missedExtra, "2026-11-29", now, null), true);

  const pureRestRoutine = makeEntry({
    id: "r1",
    date: "2026-11-29",
    time_slot: "13:00 - 14:00",
    plan_main: "",
    plan_extra: "",
    plan_rest: "60",
    is_checked: false,
  });
  assert.equal(isMissedWorkSlot(pureRestRoutine, "2026-11-29", now, null), false);

  const checkedSlot = makeEntry({ ...missedMainWithAutoRest, id: "c1", is_checked: true });
  assert.equal(isMissedWorkSlot(checkedSlot, "2026-11-29", now, null), false);

  const ongoingSlot = makeEntry({
    ...missedMainWithAutoRest,
    id: "o1",
    time_slot: "18:30 - 20:30",
  });
  assert.equal(isMissedWorkSlot(ongoingSlot, "2026-11-29", now, null), false);

  const activeTimerSlot = makeEntry({ ...missedMainWithAutoRest, id: "a1" });
  assert.equal(isMissedWorkSlot(activeTimerSlot, "2026-11-29", now, "a1"), false);
});

test("Scenario 8: computeMissedRestPatch applied via PlannerStore.batchUpdate preserves subject, #tags, task_id, habit_id, custom_threshold, and planned minutes", () => {
  const mockWindow = createMockWindow();
  (globalThis as any).window = mockWindow;
  (globalThis as any).localStorage = mockWindow.localStorage;

  const entry = PlannerStore.create("2026-11-29", {
    time_slot: "08:00 - 10:00",
    plan_main: "90",
    plan_extra: "30",
    plan_rest: "0",
    subject: "مطالعه زیست #کنکور #فصل_۳",
    task_id: "task-bio-1",
    habit_id: "habit-study-1",
    custom_threshold: 75,
  });

  const now = new Date(2026, 10, 29, 10, 30, 0);
  const patch = computeMissedRestPatch(entry, now, null);
  assert.deepEqual(patch, { actual_rest: "120" });

  PlannerStore.batchUpdate([{ id: entry.id, data: patch! }]);
  const updated = PlannerStore.get(entry.id)!;

  assert.equal(updated.subject, "مطالعه زیست #کنکور #فصل_۳");
  assert.equal(updated.task_id, "task-bio-1");
  assert.equal(updated.habit_id, "habit-study-1");
  assert.equal(updated.custom_threshold, 75);
  assert.equal(updated.plan_main, "90");
  assert.equal(updated.plan_extra, "30");
  assert.equal(updated.actual_rest, "120");
  assert.equal(updated.actual_main, "");
  assert.equal(updated.actual_extra, "");
  assert.equal(isMissedWorkSlot(updated, "2026-11-29", now, null), true);

  const kpis = computePlannerDayKpis([updated]);
  assert.equal(kpis.planMain, 90);
  assert.equal(kpis.planExtra, 30);
  assert.equal(kpis.actualRest, 120);
});
