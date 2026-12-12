import test from "node:test";
import assert from "node:assert/strict";
import {
  MONTHLY_QUOTA_MAX,
  PostponeChainSelection,
  createDefaultPostponeState,
  executeChainPostponement,
  getAvailableShiftOptions,
  getAvailableTagsForActivity,
  getChainMatchingTasks,
  getConsecutivePostponeStreakDays,
  getDefaultChainStartDate,
  isDailyLimitReached,
  isReasonValid,
  normalizePostponeState,
  resolveQueuedTasks,
} from "./postpone";
import {
  POSTPONE_STATE_KEY,
  PostponeStore,
  Task,
  exportDatabase,
  exportTasksJSON,
  importDatabase,
  importTasksJSON,
} from "./store";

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

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "t1",
    title: "تمرین گیتار",
    description: "",
    comment: "",
    tags: ["کاتانا"],
    scheduled_date: "2026-11-25",
    status: "todo",
    priority: "medium",
    kanban_column: "todo",
    created_date: "2026-11-20",
    elapsed_seconds: 1200,
    timer_started_at: null,
    timeline_slot: "09-12",
    timeline_date: "2026-11-25",
    activity_id: "act-guitar",
    completed_at: null,
    intervals: [
      {
        id: "int-1",
        started_at: 1000,
        ended_at: 2200,
        elapsed_seconds: 1200,
        status_at_end: "todo",
      },
    ],
    subtask_timings: {
      sub_0: { text: "گام‌ها", spent_seconds: 600, completed: true, completed_at: 2200, mode: "active" },
    },
    ...overrides,
  };
}

test("open-task-only filtering excludes done tasks and requires at least one hashtag", () => {
  const tasks: Task[] = [
    makeTask({ id: "t-done", status: "done", kanban_column: "done", scheduled_date: "2026-11-24", tags: ["کاتانا"] }),
    makeTask({ id: "t-todo", status: "todo", scheduled_date: "2026-11-25", tags: ["کاتانا"] }),
    makeTask({ id: "t-prog", status: "in_progress", kanban_column: "in_progress", scheduled_date: "2026-11-26", tags: ["مودز-نویگیتور"] }),
    makeTask({ id: "t-other-act", activity_id: "act-chinese", tags: ["چینی"], scheduled_date: "2026-11-25" }),
  ];

  const guitarTags = getAvailableTagsForActivity(tasks, "act-guitar");
  assert.deepEqual(guitarTags, [
    { tag: "کاتانا", count: 1 },
    { tag: "مودز-نویگیتور", count: 1 },
  ]);

  assert.deepEqual(getChainMatchingTasks(tasks, "act-guitar", [], undefined, "2026-11-25"), []);

  const matched = getChainMatchingTasks(
    tasks,
    "act-guitar",
    ["کاتانا", "مودز-نویگیتور"],
    undefined,
    "2026-11-25"
  );
  assert.deepEqual(
    matched.map((t) => t.id),
    ["t-todo", "t-prog"]
  );
  assert.equal(
    getDefaultChainStartDate(tasks, "act-guitar", ["کاتانا", "مودز-نویگیتور"], "2026-11-25"),
    "2026-11-25"
  );
});

test("batch queue across multiple activities charges exponential cost once and preserves timings & timeline_date", () => {
  const tasks: Task[] = [
    makeTask({ id: "g1", activity_id: "act-guitar", tags: ["کاتانا"], scheduled_date: "2026-11-30" }),
    makeTask({ id: "g2", activity_id: "act-guitar", tags: ["مودز-نویگیتور"], scheduled_date: "2026-12-01" }),
    makeTask({ id: "c1", activity_id: "act-chinese", tags: ["چینی"], scheduled_date: "2026-11-29", status: "in_progress" }),
    makeTask({ id: "d1", activity_id: "act-chinese", tags: ["چینی"], scheduled_date: "2026-11-28", status: "done" }),
  ];

  const chains: PostponeChainSelection[] = [
    {
      id: "chain-1",
      activityId: "act-guitar",
      activityName: "گیتار",
      tags: ["کاتانا", "مودز-نویگیتور"],
      startDate: "2026-11-30",
    },
    {
      id: "chain-2",
      activityId: "act-chinese",
      activityName: "چینی",
      tags: ["چینی"],
      startDate: "2026-11-29",
    },
  ];

  const resolved = resolveQueuedTasks(tasks, chains, "2026-11-29");
  assert.equal(resolved.tasks.length, 3);

  const initialState = createDefaultPostponeState("1405-09");
  const result = executeChainPostponement(tasks, initialState, {
    chains,
    shiftDays: 2,
    reason: "بیماری و استراحت اجباری",
    consecutiveConfirmed: false,
    todayDate: "2026-11-29",
    nowMs: 1700000000000,
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;

  // Cost of +2 days is 3 tokens (charged once for all 3 tasks across 2 activities)
  assert.equal(result.nextState.remainingTokens, MONTHLY_QUOTA_MAX - 3);
  assert.equal(result.nextState.lastPostponeDate, "2026-11-29");
  assert.equal(result.entry.quotaCost, 3);
  assert.equal(result.entry.taskCount, 3);

  const g1 = result.nextTasks.find((t) => t.id === "g1")!;
  const g2 = result.nextTasks.find((t) => t.id === "g2")!;
  const c1 = result.nextTasks.find((t) => t.id === "c1")!;
  const d1 = result.nextTasks.find((t) => t.id === "d1")!;

  assert.equal(g1.scheduled_date, "2026-12-02"); // 2026-11-30 + 2
  assert.equal(g2.scheduled_date, "2026-12-03");
  assert.equal(c1.scheduled_date, "2026-12-01");
  assert.equal(g1.last_postponed_on, "2026-11-29");
  // Timeline, elapsed_seconds, intervals, subtask_timings untouched
  assert.equal(g1.timeline_date, "2026-11-25");
  assert.equal(g1.timeline_slot, "09-12");
  assert.equal(g1.elapsed_seconds, 1200);
  assert.equal(g1.intervals?.length, 1);
  assert.equal(g1.subtask_timings?.sub_0.spent_seconds, 600);

  // Done task untouched and no last_postponed_on added
  assert.equal(d1.scheduled_date, "2026-11-28");
  assert.equal(d1.last_postponed_on, undefined);
});

test("strict daily lock blocks any second postponement on the same day even on a different chain", () => {
  const tasks: Task[] = [
    makeTask({ id: "g1", activity_id: "act-guitar", tags: ["کاتانا"], scheduled_date: "2026-11-25" }),
    makeTask({ id: "c1", activity_id: "act-chinese", tags: ["چینی"], scheduled_date: "2026-11-25" }),
  ];

  const first = executeChainPostponement(tasks, createDefaultPostponeState("1405-09"), {
    chains: [
      { id: "c1", activityId: "act-guitar", activityName: "گیتار", tags: ["کاتانا"], startDate: "2026-11-25" },
    ],
    shiftDays: 1,
    reason: "مشکل اینترنت امروز",
    consecutiveConfirmed: false,
    todayDate: "2026-11-25",
  });
  assert.equal(first.ok, true);
  if (!first.ok) return;

  assert.equal(isDailyLimitReached(first.nextState, "2026-11-25"), true);

  const second = executeChainPostponement(first.nextTasks, first.nextState, {
    chains: [
      { id: "c2", activityId: "act-chinese", activityName: "چینی", tags: ["چینی"], startDate: "2026-11-25" },
    ],
    shiftDays: 1,
    reason: "دلیل دوم در همان روز",
    consecutiveConfirmed: false,
    todayDate: "2026-11-25",
  });
  assert.equal(second.ok, false);
});

test("quota auto-lock disables +2 and +3 when 2 tokens remain, and resets to 5/5 on new Shamsi month", () => {
  const optsWith2 = getAvailableShiftOptions(2);
  assert.deepEqual(
    optsWith2.map((o) => ({ days: o.days, enabled: o.enabled })),
    [
      { days: 1, enabled: true },
      { days: 2, enabled: false },
      { days: 3, enabled: false },
    ]
  );

  const oldMonthState = {
    monthKey: "1405-08",
    remainingTokens: 1,
    lastPostponeDate: "2026-11-20",
    history: [
      {
        id: "h1",
        date: "2026-11-20",
        shamsiDate: "جمعه، ۳۰ آبان ۱۴۰۵",
        shamsiMonthKey: "1405-08",
        chains: [],
        taskIds: ["t1"],
        taskCount: 1,
        shiftDays: 3 as const,
        quotaCost: 4,
        reason: "سفر اضطراری خانوادگی",
        dateRangeFrom: "2026-11-20",
        dateRangeTo: "2026-11-20",
        createdAt: 1000,
      },
    ],
  };

  const normalized = normalizePostponeState(oldMonthState, "1405-09");
  assert.equal(normalized.monthKey, "1405-09");
  assert.equal(normalized.remainingTokens, 5);
  assert.equal(normalized.history.length, 1);
});

test("reason validation and consecutive-day soft warning enforcement", () => {
  assert.equal(isReasonValid(""), false);
  assert.equal(isReasonValid("تست"), false);
  assert.equal(isReasonValid("یک دو"), true);

  const stateWithYesterday = normalizePostponeState(
    {
      monthKey: "1405-09",
      remainingTokens: 4,
      lastPostponeDate: "2026-11-24",
      history: [
        {
          id: "h-yest",
          date: "2026-11-24",
          shamsiDate: "سه‌شنبه، ۳ آذر ۱۴۰۵",
          shamsiMonthKey: "1405-09",
          chains: [],
          taskIds: ["t1"],
          taskCount: 1,
          shiftDays: 1,
          quotaCost: 1,
          reason: "کار اداری مهم",
          dateRangeFrom: "2026-11-24",
          dateRangeTo: "2026-11-24",
          createdAt: 1000,
        },
      ],
    },
    "1405-09"
  );

  assert.equal(getConsecutivePostponeStreakDays(stateWithYesterday, "2026-11-25"), 1);

  const tasks = [makeTask({ id: "t1", tags: ["کاتانا"], scheduled_date: "2026-11-25" })];
  const chains: PostponeChainSelection[] = [
    { id: "c1", activityId: "act-guitar", activityName: "گیتار", tags: ["کاتانا"], startDate: "2026-11-25" },
  ];

  const blockedWithoutCheckbox = executeChainPostponement(tasks, stateWithYesterday, {
    chains,
    shiftDays: 1,
    reason: "ادامه مشکل دیروز",
    consecutiveConfirmed: false,
    todayDate: "2026-11-25",
  });
  assert.equal(blockedWithoutCheckbox.ok, false);

  const allowedWithCheckbox = executeChainPostponement(tasks, stateWithYesterday, {
    chains,
    shiftDays: 1,
    reason: "ادامه مشکل دیروز",
    consecutiveConfirmed: true,
    todayDate: "2026-11-25",
  });
  assert.equal(allowedWithCheckbox.ok, true);
});

test("exportTasksJSON, importTasksJSON, exportDatabase, and importDatabase preserve postpone state and last_postponed_on safely", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  const taskLegacy = makeTask({ id: "legacy", scheduled_date: "2026-11-25" });
  delete taskLegacy.last_postponed_on;
  const taskShifted = makeTask({
    id: "shifted",
    scheduled_date: "2026-11-26",
    last_postponed_on: "2026-11-25",
  });

  const postponeState = {
    monthKey: "1405-09",
    remainingTokens: 4,
    lastPostponeDate: "2026-11-25",
    history: [
      {
        id: "h1",
        date: "2026-11-25",
        shamsiDate: "چهارشنبه، ۴ آذر ۱۴۰۵",
        shamsiMonthKey: "1405-09",
        chains: [{ activityId: "act-guitar", activityName: "گیتار", tags: ["کاتانا"], startDate: "2026-11-25", taskCount: 1 }],
        taskIds: ["shifted"],
        taskCount: 1,
        shiftDays: 1 as const,
        quotaCost: 1,
        reason: "تست همگام‌سازی کامل",
        dateRangeFrom: "2026-11-25",
        dateRangeTo: "2026-11-25",
        createdAt: 1700000000000,
      },
    ],
  };

  PostponeStore.applyAtomicPostpone([taskLegacy, taskShifted], postponeState);

  const exportedTasksJson = exportTasksJSON();
  const parsedTasks = JSON.parse(exportedTasksJson).focusflow_tasks as Task[];
  assert.equal(parsedTasks.find((t) => t.id === "legacy")?.last_postponed_on, undefined);
  assert.equal(parsedTasks.find((t) => t.id === "shifted")?.last_postponed_on, "2026-11-25");

  const fullBackup = exportDatabase();
  mockStorage.clear();

  const restored = importDatabase(fullBackup, true);
  assert.equal(restored, true);
  assert.ok(mockStorage.getItem(POSTPONE_STATE_KEY));

  const restoredState = PostponeStore.get("1405-09");
  assert.equal(restoredState.remainingTokens, 4);
  assert.equal(restoredState.history.length, 1);

  const importRes = importTasksJSON(exportedTasksJson, "replace");
  assert.equal(importRes.success, true);
  const reloadedTasks = JSON.parse(mockStorage.getItem("focusflow_tasks") || "[]") as Task[];
  assert.equal(reloadedTasks.find((t) => t.id === "legacy")?.last_postponed_on, undefined);
  assert.equal(reloadedTasks.find((t) => t.id === "shifted")?.last_postponed_on, "2026-11-25");
});
