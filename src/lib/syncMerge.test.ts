import test from "node:test";
import assert from "node:assert/strict";
import {
  DELETED_ITEMS_CLEARED_AT_KEY,
  DELETED_ITEMS_KEY,
  HabitStore,
  PlannerStore,
  TOMBSTONE_RETENTION_MS,
  clearDeletedItemsHistory,
  exportDatabase,
  getDeletedItemsClearedAt,
  getDeletedItemsStats,
  getLocalModifiedTime,
  getModuleMtimes,
  importDatabase,
  recordDeletedItem,
} from "./store";
import {
  buildMergedDatabase,
  calculateEffectiveItemCount,
  isEffectivelyEmptyForSync,
  syncManager,
} from "./sync";
import { TaharatStore } from "./taharat";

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

test("Scenario 1: 30+ days offline two-device merge preserves all tasks, notes, habit daily checks, and taharat state", () => {
  const now = Date.UTC(2026, 6, 15, 12, 0, 0);
  const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;

  const days1To15 = Array.from({ length: 15 }, (_, idx) => {
    const d = String(idx + 1).padStart(2, "0");
    return `2026-06-${d}`;
  });
  const days16To30 = Array.from({ length: 15 }, (_, idx) => {
    const d = String(idx + 16).padStart(2, "0");
    return `2026-06-${d}`;
  });

  const deviceADateMtimes: Record<string, { checked: boolean; updated_at: number }> = {};
  for (let i = 0; i < days1To15.length; i++) {
    deviceADateMtimes[days1To15[i]] = { checked: true, updated_at: thirtyDaysAgo + (i + 1) * 86_400_000 };
  }
  const deviceBDateMtimes: Record<string, { checked: boolean; updated_at: number }> = {};
  for (let i = 0; i < days16To30.length; i++) {
    deviceBDateMtimes[days16To30[i]] = { checked: true, updated_at: thirtyDaysAgo + (i + 16) * 86_400_000 };
  }

  const localDeviceA = {
    focusflow_tasks: [
      { id: "task-shared", title: "مرور قدیمی", status: "todo", priority: "medium", kanban_column: "todo", created_date: "2026-06-01", elapsed_seconds: 0, updated_at: thirtyDaysAgo },
      { id: "task-phone", title: "تسک آفلاین گوشی", status: "in_progress", priority: "high", kanban_column: "in_progress", created_date: "2026-06-20", elapsed_seconds: 600, updated_at: now - 3600_000 },
    ],
    focusflow_notes: [
      { id: "note-phone", title: "یادداشت گوشی", content: "متن گوشی در قطعی اینترنت", created_date: "2026-06-18", updated_at: now - 7200_000 },
    ],
    focusflow_habits: [
      {
        id: "habit-study",
        name: "مطالعه روزانه",
        color: "#6366f1",
        completed_dates: days1To15,
        date_mtimes: deviceADateMtimes,
        created_date: "2026-06-01",
        updated_at: now - 5000_000,
      },
    ],
    focusflow_taharat_state: {
      currentStatus: "pak",
      statusStartedAt: thirtyDaysAgo,
      updatedAt: thirtyDaysAgo + 10_000,
      history: [{ id: "th-1", status: "janabat", startedAt: thirtyDaysAgo - 3600_000, endedAt: thirtyDaysAgo }],
    },
    _last_modified: now - 3600_000,
  };

  const serverDeviceB = {
    focusflow_tasks: [
      { id: "task-shared", title: "مرور جدید لپ‌تاپ", status: "done", priority: "high", kanban_column: "done", created_date: "2026-06-01", elapsed_seconds: 1200, updated_at: now - 1800_000 },
      { id: "task-laptop", title: "تسک آفلاین لپ‌تاپ", status: "todo", priority: "low", kanban_column: "todo", created_date: "2026-06-25", elapsed_seconds: 0, updated_at: now - 1000_000 },
    ],
    focusflow_notes: [
      { id: "note-laptop", title: "یادداشت لپ‌تاپ", content: "متن لپ‌تاپ در قطعی اینترنت", created_date: "2026-06-22", updated_at: now - 1000_000 },
    ],
    focusflow_habits: [
      {
        id: "habit-study",
        name: "مطالعه روزانه",
        color: "#6366f1",
        completed_dates: days16To30,
        date_mtimes: deviceBDateMtimes,
        created_date: "2026-06-01",
        updated_at: now - 2000_000,
      },
    ],
    focusflow_taharat_state: {
      currentStatus: "janabat",
      statusStartedAt: now - 900_000,
      updatedAt: now - 900_000,
      history: [
        { id: "th-1", status: "janabat", startedAt: thirtyDaysAgo - 3600_000, endedAt: thirtyDaysAgo },
        { id: "th-2", status: "pak", startedAt: thirtyDaysAgo, endedAt: now - 900_000 },
      ],
    },
    _last_modified: now - 900_000,
  };

  const merged = buildMergedDatabase(localDeviceA, serverDeviceB, now);

  assert.equal(merged.focusflow_tasks.length, 3);
  assert.ok(merged.focusflow_tasks.some((t: any) => t.id === "task-phone"));
  assert.ok(merged.focusflow_tasks.some((t: any) => t.id === "task-laptop"));
  const sharedTask = merged.focusflow_tasks.find((t: any) => t.id === "task-shared");
  assert.equal(sharedTask.status, "done");

  assert.equal(merged.focusflow_notes.length, 2);
  assert.ok(merged.focusflow_notes.some((n: any) => n.id === "note-phone"));
  assert.ok(merged.focusflow_notes.some((n: any) => n.id === "note-laptop"));

  const mergedHabit = merged.focusflow_habits.find((h: any) => h.id === "habit-study");
  assert.ok(mergedHabit);
  assert.equal(mergedHabit.completed_dates.length, 30);
  for (const d of [...days1To15, ...days16To30]) {
    assert.ok(mergedHabit.completed_dates.includes(d), `missing habit date ${d}`);
    assert.equal(mergedHabit.date_mtimes[d]?.checked, true);
  }

  assert.equal(merged.focusflow_taharat_state.currentStatus, "janabat");
  assert.equal(merged.focusflow_taharat_state.history.length, 2);
});

test("Scenario 2: Concurrent offline edits to the same note preserve conflict version inside note.history", () => {
  const now = Date.UTC(2026, 6, 15, 12, 0, 0);

  const localData = {
    focusflow_notes: [
      {
        id: "note-1",
        title: "خلاصه فصل دوم (گوشی)",
        content: "یادداشت ویرایش‌شده روی گوشی در حالت آفلاین",
        created_date: "2026-06-01",
        updated_at: now - 10_000,
        history: [{ id: "v-old", title: "نسخه قدیمی", content: "محتوای قبلی", saved_at: now - 100_000 }],
      },
    ],
  };

  const serverData = {
    focusflow_notes: [
      {
        id: "note-1",
        title: "خلاصه فصل دوم (لپ‌تاپ)",
        content: "یادداشت کامل‌تر ویرایش‌شده روی لپ‌تاپ",
        created_date: "2026-06-01",
        updated_at: now - 2_000,
        history: [],
      },
    ],
  };

  const merged = buildMergedDatabase(localData, serverData, now);
  assert.equal(merged.focusflow_notes.length, 1);

  const mergedNote = merged.focusflow_notes[0];
  assert.equal(mergedNote.title, "خلاصه فصل دوم (لپ‌تاپ)");
  assert.equal(mergedNote.content, "یادداشت کامل‌تر ویرایش‌شده روی لپ‌تاپ");

  assert.ok(Array.isArray(mergedNote.history));
  assert.ok(
    mergedNote.history.some(
      (v: any) => v.title === "خلاصه فصل دوم (گوشی)" && v.content === "یادداشت ویرایش‌شده روی گوشی در حالت آفلاین"
    ),
    "Losing offline edit must be preserved in note.history"
  );
  assert.ok(mergedNote.history.some((v: any) => v.id === "v-old"));
});

test("Scenario 3: Deleted items with tombstones do not resurrect after 60 days offline even if offline device has newer _last_modified", () => {
  const now = Date.UTC(2026, 8, 1, 12, 0, 0);
  const sixtyDaysAgo = now - 60 * 24 * 60 * 60 * 1000;
  const seventyDaysAgo = now - 70 * 24 * 60 * 60 * 1000;
  const twoHundredDaysAgo = now - 200 * 24 * 60 * 60 * 1000;
  const yesterday = now - 24 * 60 * 60 * 1000;

  const offlineDeviceData = {
    focusflow_tasks: [
      { id: "task-deleted-with-ts", title: "حذف‌شده دارای زمان", status: "todo", priority: "low", kanban_column: "todo", created_date: "2026-06-01", elapsed_seconds: 0, updated_at: seventyDaysAgo },
      { id: "task-deleted-legacy", title: "حذف‌شده قدیمی بدون فیلد زمان", status: "todo", priority: "low", kanban_column: "todo", created_date: "2026-06-01", elapsed_seconds: 0 },
      { id: "task-unrelated-edit", title: "تسک تغییریافته دیروز", status: "todo", priority: "medium", kanban_column: "todo", created_date: "2026-08-30", elapsed_seconds: 0, updated_at: yesterday },
    ],
    _module_mtimes: {
      focusflow_tasks: yesterday,
    },
    _last_modified: yesterday,
  };

  const serverData = {
    focusflow_tasks: [],
    [DELETED_ITEMS_KEY]: {
      focusflow_tasks: [
        { id: "task-deleted-with-ts", deleted_at: sixtyDaysAgo },
        { id: "task-deleted-legacy", deleted_at: sixtyDaysAgo },
        { id: "task-expired-tombstone", deleted_at: twoHundredDaysAgo },
      ],
    },
    _last_modified: sixtyDaysAgo,
  };

  const merged = buildMergedDatabase(offlineDeviceData, serverData, now);

  assert.equal(merged.focusflow_tasks.length, 1);
  assert.equal(merged.focusflow_tasks[0].id, "task-unrelated-edit");

  const taskTombstones = merged[DELETED_ITEMS_KEY].focusflow_tasks;
  assert.ok(taskTombstones.some((r: any) => r.id === "task-deleted-with-ts"));
  assert.ok(taskTombstones.some((r: any) => r.id === "task-deleted-legacy"));
  assert.ok(!taskTombstones.some((r: any) => r.id === "task-expired-tombstone"));
  assert.ok(TOMBSTONE_RETENTION_MS > 60 * 24 * 60 * 60 * 1000);
});

test("Scenario 4: Incognito / fresh device with untouched default items is treated as effectively empty and pulls server data without pushing", async () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  // Simulate auto-initialized default entities on fresh device
  HabitStore.list();
  PlannerStore.listByDate("2026-07-01");
  TaharatStore.getState();

  const localData = JSON.parse(exportDatabase());
  assert.equal(isEffectivelyEmptyForSync(localData), true);
  assert.equal(calculateEffectiveItemCount(localData), 0);

  const serverPayload = {
    lastUpdated: 1_780_000_000_000,
    data: {
      focusflow_tasks: [
        { id: "srv-task-1", title: "تسک مهم سرور", status: "todo", priority: "high", kanban_column: "todo", created_date: "2026-07-01", elapsed_seconds: 0, updated_at: 1_780_000_000_000 },
      ],
      focusflow_notes: [
        { id: "srv-note-1", title: "یادداشت سرور", content: "اطلاعات مهم کاربر", created_date: "2026-07-01", updated_at: 1_780_000_000_000 },
      ],
      _last_modified: 1_780_000_000_000,
    },
  };

  const calls: Array<{ url: string; method: string }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: any) => {
    calls.push({ url: String(input), method: init?.method || "GET" });
    return {
      ok: true,
      status: 200,
      json: async () => serverPayload,
    } as any;
  }) as typeof fetch;

  try {
    const ok = await syncManager.reconcileWithServer();
    assert.equal(ok, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "GET");

    const afterPull = JSON.parse(exportDatabase());
    assert.equal(afterPull.focusflow_tasks.length, 1);
    assert.equal(afterPull.focusflow_tasks[0].id, "srv-task-1");
    assert.equal(afterPull.focusflow_notes.length, 1);
    assert.equal(afterPull.focusflow_notes[0].id, "srv-note-1");
  } finally {
    globalThis.fetch = originalFetch;
    // Reset local storage cleanly
    importDatabase("{}", true);
  }
});

test("Scenario 5: HabitStore.list() auto-init and streak recalculation run silently without modifying mtime", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  assert.equal(getLocalModifiedTime(), 0);
  assert.deepEqual(getModuleMtimes(), {});

  // First call creates system-habit-stay-in-study silently
  const initialHabits = HabitStore.list();
  assert.ok(initialHabits.some((h) => h.id === "system-habit-stay-in-study"));
  assert.equal(getLocalModifiedTime(), 0);
  assert.deepEqual(getModuleMtimes(), {});

  // Seed a habit whose cached streakCount is stale (0 instead of 1) without bumping mtime
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const pad = (n: number) => String(n).padStart(2, "0");
  const yesterdayIso = `${yesterday.getFullYear()}-${pad(yesterday.getMonth() + 1)}-${pad(yesterday.getDate())}`;

  mockStorage.setItem(
    "focusflow_habits",
    JSON.stringify([
      {
        id: "habit-stale-streak",
        name: "عادت با استریک قدیمی",
        color: "#10b981",
        completed_dates: [yesterdayIso],
        created_date: yesterdayIso,
        streakCount: 0,
        lastCompletedDate: undefined,
      },
    ])
  );

  const recalculated = HabitStore.list();
  const target = recalculated.find((h) => h.id === "habit-stale-streak");
  assert.ok(target);
  assert.equal(target.streakCount, 1);
  assert.equal(target.lastCompletedDate, yesterdayIso);
  assert.equal(getLocalModifiedTime(), 0);
  assert.deepEqual(getModuleMtimes(), {});
});

test("Scenario 6: _deleted_items_cleared_at discards older tombstones across devices while preserving newer deletions", () => {
  const now = Date.UTC(2026, 9, 1, 12, 0, 0);
  const clearedAt = now - 60_000;
  const oldDeletedAt = clearedAt - 10_000;
  const exactClearedDeletedAt = clearedAt;
  const newerDeletedAt = clearedAt + 15_000;

  const localClearedDevice = {
    focusflow_tasks: [
      {
        id: "task-kept",
        title: "تسک فعال",
        status: "todo",
        priority: "medium",
        kanban_column: "todo",
        created_date: "2026-09-25",
        elapsed_seconds: 0,
        updated_at: now - 120_000,
      },
      {
        id: "task-deleted-after-clear",
        title: "تسک حذف‌شده پس از پاکسازی",
        status: "todo",
        priority: "low",
        kanban_column: "todo",
        created_date: "2026-09-25",
        elapsed_seconds: 0,
        updated_at: clearedAt + 5_000,
      },
    ],
    [DELETED_ITEMS_KEY]: {},
    _deleted_items_cleared_at: clearedAt,
    _last_modified: clearedAt,
  };

  const serverOrOtherDevice = {
    focusflow_tasks: [
      {
        id: "task-kept",
        title: "تسک فعال",
        status: "todo",
        priority: "medium",
        kanban_column: "todo",
        created_date: "2026-09-25",
        elapsed_seconds: 0,
        updated_at: now - 120_000,
      },
    ],
    [DELETED_ITEMS_KEY]: {
      focusflow_tasks: [
        { id: "task-old-1", deleted_at: oldDeletedAt },
        { id: "task-old-exact", deleted_at: exactClearedDeletedAt },
        { id: "task-deleted-after-clear", deleted_at: newerDeletedAt },
      ],
      focusflow_notes: [{ id: "note-old-1", deleted_at: oldDeletedAt }],
    },
    _last_modified: newerDeletedAt,
  };

  const merged = buildMergedDatabase(localClearedDevice, serverOrOtherDevice, now);

  assert.equal(merged._deleted_items_cleared_at, clearedAt);
  assert.equal(merged.focusflow_tasks.length, 1);
  assert.equal(merged.focusflow_tasks[0].id, "task-kept");

  const mergedTaskTombstones = merged[DELETED_ITEMS_KEY].focusflow_tasks || [];
  assert.equal(mergedTaskTombstones.length, 1);
  assert.equal(mergedTaskTombstones[0].id, "task-deleted-after-clear");
  assert.equal(mergedTaskTombstones[0].deleted_at, newerDeletedAt);
  assert.equal(merged[DELETED_ITEMS_KEY].focusflow_notes, undefined);

  // Verify local store stats, clearDeletedItemsHistory(), exportDatabase(), and importDatabase()
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;
  recordDeletedItem("focusflow_tasks", "t-1", now - 5_000);
  recordDeletedItem("focusflow_notes", "n-1", now - 2_000);
  assert.equal(getDeletedItemsStats().count, 2);
  assert.ok(getDeletedItemsStats().bytes > 0);

  const clearedTs = clearDeletedItemsHistory();
  assert.equal(getDeletedItemsClearedAt(), clearedTs);
  assert.equal(mockStorage.getItem(DELETED_ITEMS_CLEARED_AT_KEY), String(clearedTs));
  assert.deepEqual(getDeletedItemsStats(), { count: 0, bytes: 0 });

  const exported = JSON.parse(exportDatabase());
  assert.equal(exported._deleted_items_cleared_at, clearedTs);

  // Importing payload with mixed old and newer tombstones must discard <= clearedTs
  const importPayload = {
    focusflow_tasks: [],
    [DELETED_ITEMS_KEY]: {
      focusflow_tasks: [
        { id: "stale-tombstone", deleted_at: clearedTs },
        { id: "fresh-tombstone", deleted_at: clearedTs + 1000 },
      ],
    },
    _deleted_items_cleared_at: clearedTs,
  };
  assert.equal(importDatabase(JSON.stringify(importPayload), true), true);
  assert.equal(getDeletedItemsStats().count, 1);
  const exportedAfterImport = JSON.parse(exportDatabase());
  assert.equal(exportedAfterImport[DELETED_ITEMS_KEY].focusflow_tasks[0].id, "fresh-tombstone");
});

test("Scenario 7: Cross-device sync preserves plan_extra, actual_extra, focusflow_app_settings, and treats untouched tpl_* extra rows as empty", () => {
  const now = Date.UTC(2026, 10, 10, 12, 0, 0);

  const localData = {
    focusflow_planner: [
      {
        id: "tpl_2026-11-10_0",
        date: "2026-11-10",
        time_slot: "08:00 - 12:00",
        is_checked: false,
        plan_main: "",
        plan_extra: "",
        plan_rest: "",
        actual_main: "",
        actual_extra: "",
        actual_rest: "",
        subject: "",
        created_date: "2026-11-10",
        order: 0,
      },
    ],
  };
  assert.equal(isEffectivelyEmptyForSync(localData), true);

  const deviceA = {
    focusflow_planner: [
      {
        id: "pl-shop-1",
        date: "2026-11-10",
        time_slot: "09:00 - 16:00",
        is_checked: false,
        plan_main: "",
        plan_extra: "420",
        plan_rest: "0",
        actual_main: "",
        actual_extra: "400",
        actual_rest: "20",
        subject: "مغازه",
        created_date: "2026-11-10",
        order: 0,
        updated_at: now - 5_000,
      },
    ],
    focusflow_planner_presets: [
      {
        id: "preset-shop",
        name: "روز کاری",
        created_at: now - 10_000,
        updated_at: now - 10_000,
        slots: [
          {
            time_slot: "09:00 - 16:00",
            is_checked: false,
            plan_main: "",
            plan_extra: "420",
            plan_rest: "0",
            actual_main: "",
            actual_extra: "",
            actual_rest: "",
            subject: "مغازه",
            order: 0,
          },
        ],
      },
    ],
    focusflow_app_settings: {
      plannerExtraColumnLabel: "کار / مغازه",
      plannerExtraColumnMeaning: "ساعات کار در مغازه",
    },
    _module_mtimes: {
      focusflow_app_settings: now - 5_000,
    },
    _last_modified: now - 5_000,
  };

  const deviceB = {
    focusflow_planner: [
      {
        id: "pl-study-2",
        date: "2026-11-10",
        time_slot: "17:00 - 19:00",
        is_checked: true,
        plan_main: "100",
        plan_extra: "",
        plan_rest: "20",
        actual_main: "95",
        actual_extra: "",
        actual_rest: "25",
        subject: "زیست",
        created_date: "2026-11-10",
        order: 1,
        updated_at: now - 1_000,
      },
    ],
    focusflow_app_settings: {
      plannerExtraColumnLabel: "کارگاه / پروژه",
      plannerExtraColumnMeaning: "ساعات کارگاه و امور روزانه خارج از مطالعه",
    },
    _module_mtimes: {
      focusflow_app_settings: now - 1_000,
    },
    _last_modified: now - 1_000,
  };

  const merged = buildMergedDatabase(deviceA, deviceB, now);
  const shopRow = merged.focusflow_planner.find((r: any) => r.id === "pl-shop-1");
  const studyRow = merged.focusflow_planner.find((r: any) => r.id === "pl-study-2");
  assert.ok(shopRow);
  assert.equal(shopRow.plan_extra, "420");
  assert.equal(shopRow.actual_extra, "400");
  assert.ok(studyRow);
  assert.equal(studyRow.actual_main, "95");

  const mergedPreset = merged.focusflow_planner_presets.find((p: any) => p.id === "preset-shop");
  assert.equal(mergedPreset?.slots[0]?.plan_extra, "420");

  assert.equal(merged.focusflow_app_settings.plannerExtraColumnLabel, "کارگاه / پروژه");
  assert.equal(
    merged.focusflow_app_settings.plannerExtraColumnMeaning,
    "ساعات کارگاه و امور روزانه خارج از مطالعه"
  );
});

test("Scenario 8: Legacy planner records omitting plan_extra/actual_extra do not trigger regeneration, mtime bumps, or sync loops", async () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  const dispatchedEvents: Array<{ type: string; key?: string }> = [];
  const prevWindow = (globalThis as any).window;
  (globalThis as any).window = {
    dispatchEvent(evt: { type?: string; detail?: { key?: string } }) {
      if (evt?.type) {
        dispatchedEvents.push({ type: evt.type, key: evt.detail?.key });
      }
      return true;
    },
  };
  if (typeof (globalThis as any).CustomEvent === "undefined") {
    (globalThis as any).CustomEvent = class {
      type: string;
      detail: unknown;
      constructor(type: string, init?: { detail?: unknown }) {
        this.type = type;
        this.detail = init?.detail;
      }
    };
  }

  const futureDate = "2099-12-31";
  const defaultSlots = [
    "07:30 - 09:00",
    "09:00 - 10:30",
    "10:30 - 12:00",
    "12:00 - 13:30",
    "13:30 - 15:00",
    "15:00 - 16:30",
    "16:30 - 18:00",
    "18:00 - 19:30",
    "19:30 - 21:00",
    "21:00 - 22:30",
  ];
  const legacyEntries = defaultSlots.map((slot, index) => ({
    id: `legacy_${futureDate}_${index}`,
    date: futureDate,
    time_slot: slot,
    is_checked: false,
    plan_main: "",
    plan_side: "",
    plan_rest: "",
    plan_music: "",
    actual_main: "",
    actual_side: "",
    actual_rest: "",
    actual_music: "",
    subject: "",
    created_date: futureDate,
    order: index,
    updated_at: 1_700_000_000_000,
  }));

  mockStorage.setItem("focusflow_planner", JSON.stringify(legacyEntries));
  const originalFetch = globalThis.fetch;

  try {
    // 1. listByDate on a future day must recognize legacy entries (missing plan_extra) as matching default template
    const listed = PlannerStore.listByDate(futureDate);
    assert.equal(listed.length, legacyEntries.length);
    assert.equal(listed[0].id, `legacy_${futureDate}_0`);
    assert.equal(getLocalModifiedTime(), 0);
    assert.equal(dispatchedEvents.length, 0);

    // 2. saveAll with equivalent entries that have "" for plan_extra/actual_extra must not update updated_at or emit events
    const normalizedCopy = listed.map((e) => ({
      ...e,
      plan_extra: "",
      actual_extra: "",
    }));
    PlannerStore.saveAll(normalizedCopy);
    assert.equal(getLocalModifiedTime(), 0);
    assert.equal(dispatchedEvents.length, 0);
    const storedAfterSaveAll = JSON.parse(mockStorage.getItem("focusflow_planner")!);
    assert.equal(storedAfterSaveAll[0].updated_at, 1_700_000_000_000);

    // 3. update with no-op "" vs undefined must not bump updated_at or fire focusflow-data-changed
    const noopUpdated = PlannerStore.update(`legacy_${futureDate}_0`, { plan_extra: "", actual_extra: "" });
    assert.equal(noopUpdated?.updated_at, 1_700_000_000_000);
    assert.equal(getLocalModifiedTime(), 0);
    assert.equal(dispatchedEvents.length, 0);

    // 4. clearUntouchedFutureDays clears untouched future entries without plan_extra/actual_extra, while keeping entries with actual_extra
    const keptFutureDate = "2099-12-30";
    mockStorage.setItem(
      "focusflow_planner",
      JSON.stringify([
        ...legacyEntries,
        {
          id: "kept_extra_future",
          date: keptFutureDate,
          time_slot: "08:00 - 10:00",
          is_checked: false,
          plan_main: "",
          plan_extra: "120",
          plan_side: "",
          plan_rest: "",
          actual_main: "",
          actual_extra: "60",
          actual_side: "",
          actual_rest: "",
          subject: "مغازه",
          created_date: keptFutureDate,
          order: 0,
        },
      ])
    );
    PlannerStore.clearUntouchedFutureDays("2026-01-01");
    const afterClear = JSON.parse(mockStorage.getItem("focusflow_planner")!);
    assert.equal(afterClear.length, 1);
    assert.equal(afterClear[0].id, "kept_extra_future");

    // 5. syncManager.reconcileWithServer treats local "" and server omitted plan_extra/actual_extra as equivalent (no POST, no import loop)
    const syncLocalRow = {
      id: "sync-row-1",
      date: "2026-11-10",
      time_slot: "08:00 - 09:00",
      is_checked: false,
      plan_main: "60",
      plan_extra: "",
      plan_side: "",
      plan_rest: "0",
      plan_music: "",
      actual_main: "60",
      actual_extra: "",
      actual_side: "",
      actual_rest: "0",
      actual_music: "",
      subject: "ریاضی",
      created_date: "2026-11-10",
      order: 0,
      updated_at: 1_780_000_000_000,
    };
    const syncServerRow = {
      id: "sync-row-1",
      date: "2026-11-10",
      time_slot: "08:00 - 09:00",
      is_checked: false,
      plan_main: "60",
      plan_side: "",
      plan_rest: "0",
      plan_music: "",
      actual_main: "60",
      actual_side: "",
      actual_rest: "0",
      actual_music: "",
      subject: "ریاضی",
      created_date: "2026-11-10",
      order: 0,
      updated_at: 1_780_000_000_000,
    };

    // Export a full server snapshot from an older-schema payload (omitting plan_extra/actual_extra)
    mockStorage.setItem("focusflow_planner", JSON.stringify([syncServerRow]));
    const serverSnapshot = JSON.parse(exportDatabase());
    serverSnapshot._last_modified = 1_780_000_000_000;

    // Local device has the new schema with "" for plan_extra/actual_extra
    mockStorage.setItem("focusflow_planner", JSON.stringify([syncLocalRow]));
    mockStorage.setItem("focusflow_local_mtime", "1780000000000");

    const fetchCalls: Array<{ method: string }> = [];
    globalThis.fetch = (async (_input: any, init?: any) => {
      fetchCalls.push({ method: init?.method || "GET" });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          lastUpdated: 1_780_000_000_000,
          data: serverSnapshot,
        }),
      } as any;
    }) as typeof fetch;

    dispatchedEvents.length = 0;
    const synced = await syncManager.reconcileWithServer();
    assert.equal(synced, true);
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].method, "GET");
    assert.equal(
      dispatchedEvents.some((e) => e.type === "focusflow-data-changed"),
      false,
      "Equivalent databases must not trigger focusflow-data-changed"
    );
  } finally {
    globalThis.fetch = originalFetch;
    (globalThis as any).window = prevWindow;
    importDatabase("{}", true);
  }
});


