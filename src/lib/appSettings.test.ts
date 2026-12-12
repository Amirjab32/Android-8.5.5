import test from "node:test";
import assert from "node:assert/strict";
import {
  APP_SETTINGS_KEY,
  AppSettingsService,
  DEFAULT_APP_SETTINGS,
  DEFAULT_PLANNER_EXTRA_COLUMN_LABEL,
  DEFAULT_PLANNER_EXTRA_COLUMN_MEANING,
  LEGACY_PLANNER_EXTRA_COLUMN_LABEL,
  LEGACY_PLANNER_EXTRA_COLUMN_MEANING,
  normalizeAppSettings,
} from "./appSettings";
import { MAIN_NAV_IDS } from "./navigation";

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

test("AppSettingsService returns defaults on empty storage and handles hide/show", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  const initial = AppSettingsService.get();
  assert.deepEqual(initial, DEFAULT_APP_SETTINGS);
  assert.equal(AppSettingsService.getVisibleNavItems().length, MAIN_NAV_IDS.length);
  assert.equal(AppSettingsService.getHiddenNavItems().length, 0);

  const hideResult = AppSettingsService.toggleMenuSection("kanban");
  assert.equal(hideResult.changed, true);
  assert.deepEqual(hideResult.settings.hiddenMenuIds, ["kanban"]);
  assert.equal(AppSettingsService.isSectionHidden("kanban"), true);
  assert.equal(AppSettingsService.getHiddenNavItems().map((x) => x.id).join(","), "kanban");

  const showResult = AppSettingsService.toggleMenuSection("kanban");
  assert.equal(showResult.changed, true);
  assert.deepEqual(showResult.settings.hiddenMenuIds, []);
  assert.equal(AppSettingsService.isSectionHidden("kanban"), false);
});

test("AppSettingsService prevents hiding the last remaining visible section", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  // Hide all except "notes"
  for (const id of MAIN_NAV_IDS) {
    if (id !== "notes") {
      const res = AppSettingsService.toggleMenuSection(id);
      assert.equal(res.changed, true);
    }
  }

  assert.equal(AppSettingsService.getVisibleNavItems().length, 1);
  assert.equal(AppSettingsService.getEffectiveStartView(), "notes");

  // Attempting to hide "notes" must be rejected
  const blocked = AppSettingsService.toggleMenuSection("notes");
  assert.equal(blocked.changed, false);
  assert.equal(blocked.reason, "last_visible");
  assert.equal(AppSettingsService.getVisibleNavItems().length, 1);
  assert.equal(AppSettingsService.isSectionHidden("notes"), false);
});

test("AppSettingsService auto-switches defaultStartView when the start section is hidden", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  AppSettingsService.update({ defaultStartView: "planner" });
  assert.equal(AppSettingsService.getEffectiveStartView(), "planner");

  AppSettingsService.toggleMenuSection("planner");
  assert.equal(AppSettingsService.isSectionHidden("planner"), true);
  assert.equal(AppSettingsService.getEffectiveStartView(), "tasks");

  // Even when persisted directly with hidden start view, normalization falls back cleanly
  const normalized = normalizeAppSettings({
    hiddenMenuIds: ["tasks", "kanban", "planner", "calendar", "habits"],
    defaultStartView: "kanban",
    showPrayerBar: false,
    autoShowIntro: false,
  });
  assert.equal(normalized.defaultStartView, "going_up");
  assert.equal(normalized.showPrayerBar, false);
  assert.equal(normalized.autoShowIntro, false);
});

test("AppSettingsService reset restores all defaults and persists", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  AppSettingsService.update({
    hiddenMenuIds: ["quiz", "notes"],
    defaultStartView: "habits",
    showPrayerBar: false,
    autoShowIntro: false,
  });

  const resetSettings = AppSettingsService.reset();
  assert.deepEqual(resetSettings, DEFAULT_APP_SETTINGS);

  const raw = JSON.parse(mockStorage.getItem(APP_SETTINGS_KEY)!);
  assert.deepEqual(raw, DEFAULT_APP_SETTINGS);
});

test("AppSettingsService moveMenuSection reorders items, respects boundaries, and updates visible items", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  const firstId = MAIN_NAV_IDS[0];
  const secondId = MAIN_NAV_IDS[1];
  const lastId = MAIN_NAV_IDS[MAIN_NAV_IDS.length - 1];

  // Moving first item up or last item down is a no-op
  const upBlocked = AppSettingsService.moveMenuSection(firstId, "up");
  assert.equal(upBlocked.changed, false);
  const downBlocked = AppSettingsService.moveMenuSection(lastId, "down");
  assert.equal(downBlocked.changed, false);

  // Move first item down -> swaps with second item
  const movedDown = AppSettingsService.moveMenuSection(firstId, "down");
  assert.equal(movedDown.changed, true);
  assert.equal(movedDown.settings.menuOrder[0], secondId);
  assert.equal(movedDown.settings.menuOrder[1], firstId);

  const orderedIds = AppSettingsService.getOrderedNavItems().map((item) => item.id);
  assert.equal(orderedIds[0], secondId);
  assert.equal(orderedIds[1], firstId);

  // Hide secondId and verify getVisibleNavItems keeps the custom order
  AppSettingsService.toggleMenuSection(secondId);
  const visibleIds = AppSettingsService.getVisibleNavItems().map((item) => item.id);
  assert.equal(visibleIds[0], firstId);
  assert.equal(visibleIds.includes(secondId), false);

  // Move firstId back up -> swaps back before secondId in menuOrder
  const movedUp = AppSettingsService.moveMenuSection(firstId, "up");
  assert.equal(movedUp.changed, true);
  assert.equal(movedUp.settings.menuOrder[0], firstId);
  assert.equal(movedUp.settings.menuOrder[1], secondId);
});

test("normalizeAppSettings deduplicates menuOrder, drops unknown IDs, and appends missing MAIN_NAV_IDS", () => {
  const normalized = normalizeAppSettings({
    menuOrder: ["notes", "invalid_id", "tasks", "notes", "kanban"],
  });

  assert.equal(normalized.menuOrder[0], "notes");
  assert.equal(normalized.menuOrder[1], "tasks");
  assert.equal(normalized.menuOrder[2], "kanban");
  assert.equal(normalized.menuOrder.length, MAIN_NAV_IDS.length);

  for (const id of MAIN_NAV_IDS) {
    assert.equal(
      normalized.menuOrder.filter((entry) => entry === id).length,
      1,
      `Expected ${id} to appear exactly once in normalized menuOrder`
    );
  }
});

test("AppSettingsService setMenuOrder normalizes, persists, updates ordered nav items, and emits change event", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  const dispatchedEvents: string[] = [];
  const prevWindow = (globalThis as any).window;
  (globalThis as any).window = {
    dispatchEvent(evt: { type?: string }) {
      if (evt?.type) dispatchedEvents.push(evt.type);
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

  try {
    const customOrder = ["taharat", "notes", "tasks", "notes"] as any;
    const saved = AppSettingsService.setMenuOrder(customOrder);

    assert.equal(saved.menuOrder[0], "taharat");
    assert.equal(saved.menuOrder[1], "notes");
    assert.equal(saved.menuOrder[2], "tasks");
    assert.equal(saved.menuOrder.length, MAIN_NAV_IDS.length);

    const orderedIds = AppSettingsService.getOrderedNavItems().map((item) => item.id);
    assert.deepEqual(orderedIds, saved.menuOrder);

    const raw = JSON.parse(mockStorage.getItem(APP_SETTINGS_KEY)!);
    assert.deepEqual(raw.menuOrder, saved.menuOrder);
    assert.ok(mockStorage.getItem("focusflow_local_mtime"));
    assert.ok(dispatchedEvents.includes("focusflow-app-settings-changed"));
  } finally {
    (globalThis as any).window = prevWindow;
  }
});

test("AppSettingsService persists and normalizes custom plannerExtraColumnLabel and plannerExtraColumnMeaning", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  const initial = AppSettingsService.get();
  assert.equal(initial.plannerExtraColumnLabel, DEFAULT_PLANNER_EXTRA_COLUMN_LABEL);
  assert.equal(initial.plannerExtraColumnMeaning, DEFAULT_PLANNER_EXTRA_COLUMN_MEANING);

  const updated = AppSettingsService.update({
    plannerExtraColumnLabel: "  شیفت داروخانه  ",
    plannerExtraColumnMeaning: "  ساعات کار در داروخانه و کارآموزی روزانه  ",
  });
  assert.equal(updated.plannerExtraColumnLabel, "شیفت داروخانه");
  assert.equal(updated.plannerExtraColumnMeaning, "ساعات کار در داروخانه و کارآموزی روزانه");

  const stored = AppSettingsService.get();
  assert.equal(stored.plannerExtraColumnLabel, "شیفت داروخانه");
  assert.equal(stored.plannerExtraColumnMeaning, "ساعات کار در داروخانه و کارآموزی روزانه");

  // Blank/whitespace strings or invalid types fall back to defaults cleanly
  const normalizedBlank = normalizeAppSettings({
    plannerExtraColumnLabel: "   ",
    plannerExtraColumnMeaning: "",
  });
  assert.equal(normalizedBlank.plannerExtraColumnLabel, DEFAULT_PLANNER_EXTRA_COLUMN_LABEL);
  assert.equal(normalizedBlank.plannerExtraColumnMeaning, DEFAULT_PLANNER_EXTRA_COLUMN_MEANING);
});

test("AppSettingsService.update does not rewrite localStorage, bump mtime, or emit events when settings are unchanged", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  const dispatchedEvents: string[] = [];
  const prevWindow = (globalThis as any).window;
  (globalThis as any).window = {
    dispatchEvent(evt: { type?: string }) {
      if (evt?.type) dispatchedEvents.push(evt.type);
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

  try {
    AppSettingsService.update({
      plannerExtraColumnLabel: "شیفت داروخانه",
    });
    const mtimeAfterFirstSave = mockStorage.getItem("focusflow_local_mtime");
    assert.ok(mtimeAfterFirstSave);
    dispatchedEvents.length = 0;

    // Updating with equivalent trimmed/unchanged values must be a complete no-op
    AppSettingsService.update({
      plannerExtraColumnLabel: "  شیفت داروخانه  ",
    });
    assert.equal(dispatchedEvents.length, 0);
    assert.equal(mockStorage.getItem("focusflow_local_mtime"), mtimeAfterFirstSave);
  } finally {
    (globalThis as any).window = prevWindow;
  }
});

test("normalizeAppSettings migrates exact legacy defaults to امور جانبی while preserving custom values", () => {
  assert.equal(DEFAULT_PLANNER_EXTRA_COLUMN_LABEL, "امور جانبی");

  const migrated = normalizeAppSettings({
    plannerExtraColumnLabel: LEGACY_PLANNER_EXTRA_COLUMN_LABEL,
    plannerExtraColumnMeaning: LEGACY_PLANNER_EXTRA_COLUMN_MEANING,
  });
  assert.equal(migrated.plannerExtraColumnLabel, DEFAULT_PLANNER_EXTRA_COLUMN_LABEL);
  assert.equal(migrated.plannerExtraColumnMeaning, DEFAULT_PLANNER_EXTRA_COLUMN_MEANING);

  const customPreserved = normalizeAppSettings({
    plannerExtraColumnLabel: "پروژه شخصی",
    plannerExtraColumnMeaning: "کدنویسی و ساخت محصول جانبی",
  });
  assert.equal(customPreserved.plannerExtraColumnLabel, "پروژه شخصی");
  assert.equal(customPreserved.plannerExtraColumnMeaning, "کدنویسی و ساخت محصول جانبی");
});

test("normalizeAppSettings and AppSettingsService handle callRingtoneMode safely", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  assert.equal(AppSettingsService.get().callRingtoneMode, "system");
  assert.equal(normalizeAppSettings({ callRingtoneMode: "invalid" }).callRingtoneMode, "system");
  assert.equal(normalizeAppSettings({ callRingtoneMode: "xiaomi" }).callRingtoneMode, "xiaomi");
  assert.equal(normalizeAppSettings({ callRingtoneMode: "local" }).callRingtoneMode, "local");

  const updated = AppSettingsService.update({ callRingtoneMode: "xiaomi" });
  assert.equal(updated.callRingtoneMode, "xiaomi");
  assert.equal(AppSettingsService.get().callRingtoneMode, "xiaomi");
});
