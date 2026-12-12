import { MAIN_NAV_IDS, MainNavId, NAV_ITEMS, NavItemConfig, isMainNavId } from "./navigation";
import { markLocalModified } from "./store";

export const APP_SETTINGS_KEY = "focusflow_app_settings";
export const APP_SETTINGS_EVENT = "focusflow-app-settings-changed";

export const LEGACY_PLANNER_EXTRA_COLUMN_LABEL = "کار / مغازه";
export const LEGACY_PLANNER_EXTRA_COLUMN_MEANING =
  "ساعات کار روزمره و امور شغلی مانند مغازه که نه مطالعه/تمرین اصلی و نه استراحت محسوب می‌شوند.";

export const DEFAULT_PLANNER_EXTRA_COLUMN_LABEL = "امور جانبی";
export const DEFAULT_PLANNER_EXTRA_COLUMN_MEANING =
  "فعالیت‌های مفید یا ضروریِ غیرمرتبط با هدف اصلی (مانند کار و مغازه، کارهای خانه و اسکان، امور اداری/اجرایی و کارهای متفرقه مفید) که نه مطالعه و تمرین اصلی (مانند چینی و گیتار) هستند و نه استراحت و بطالت. این ساعات نباید جزو پیشرفت هدف اصلی محاسبه شوند و نباید به عنوان استراحت یا تنبلی تحلیل گردند.";

export type CallRingtoneMode = "system" | "xiaomi" | "local";

export const CALL_RINGTONE_MODES: ReadonlyArray<CallRingtoneMode> = [
  "system",
  "xiaomi",
  "local",
];

export function isCallRingtoneMode(value: unknown): value is CallRingtoneMode {
  return value === "system" || value === "xiaomi" || value === "local";
}

export interface AppSettings {
  hiddenMenuIds: MainNavId[];
  menuOrder: MainNavId[];
  defaultStartView: MainNavId;
  showPrayerBar: boolean;
  autoShowIntro: boolean;
  plannerExtraColumnLabel: string;
  plannerExtraColumnMeaning: string;
  callRingtoneMode: CallRingtoneMode;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  hiddenMenuIds: [],
  menuOrder: [...MAIN_NAV_IDS],
  defaultStartView: "tasks",
  showPrayerBar: true,
  autoShowIntro: true,
  plannerExtraColumnLabel: DEFAULT_PLANNER_EXTRA_COLUMN_LABEL,
  plannerExtraColumnMeaning: DEFAULT_PLANNER_EXTRA_COLUMN_MEANING,
  callRingtoneMode: "system",
};

function createDefaultAppSettings(): AppSettings {
  return {
    ...DEFAULT_APP_SETTINGS,
    hiddenMenuIds: [],
    menuOrder: [...MAIN_NAV_IDS],
  };
}

export function normalizeAppSettings(raw: unknown): AppSettings {
  if (!raw || typeof raw !== "object") {
    return createDefaultAppSettings();
  }

  const obj = raw as Record<string, unknown>;

  const rawOrder = Array.isArray(obj.menuOrder) ? obj.menuOrder : [];
  const menuOrder: MainNavId[] = [];
  for (const entry of rawOrder) {
    if (typeof entry === "string" && isMainNavId(entry) && !menuOrder.includes(entry)) {
      menuOrder.push(entry);
    }
  }
  for (const id of MAIN_NAV_IDS) {
    if (!menuOrder.includes(id)) {
      menuOrder.push(id);
    }
  }

  const rawHidden = Array.isArray(obj.hiddenMenuIds) ? obj.hiddenMenuIds : [];
  const dedupedHidden: MainNavId[] = [];
  for (const entry of rawHidden) {
    if (typeof entry === "string" && isMainNavId(entry) && !dedupedHidden.includes(entry)) {
      dedupedHidden.push(entry);
    }
  }

  // Always preserve at least one visible menu section
  if (dedupedHidden.length >= MAIN_NAV_IDS.length) {
    dedupedHidden.pop();
  }

  const visibleIds = menuOrder.filter((id) => !dedupedHidden.includes(id));
  const fallbackStart: MainNavId = visibleIds[0] ?? "tasks";

  const candidateStart =
    typeof obj.defaultStartView === "string" && isMainNavId(obj.defaultStartView)
      ? obj.defaultStartView
      : fallbackStart;

  const defaultStartView: MainNavId = visibleIds.includes(candidateStart)
    ? candidateStart
    : fallbackStart;

  const rawExtraLabel =
    typeof obj.plannerExtraColumnLabel === "string" ? obj.plannerExtraColumnLabel.trim() : "";
  const plannerExtraColumnLabel =
    rawExtraLabel.length > 0 && rawExtraLabel !== LEGACY_PLANNER_EXTRA_COLUMN_LABEL
      ? rawExtraLabel
      : DEFAULT_PLANNER_EXTRA_COLUMN_LABEL;

  const rawExtraMeaning =
    typeof obj.plannerExtraColumnMeaning === "string" ? obj.plannerExtraColumnMeaning.trim() : "";
  const plannerExtraColumnMeaning =
    rawExtraMeaning.length > 0 && rawExtraMeaning !== LEGACY_PLANNER_EXTRA_COLUMN_MEANING
      ? rawExtraMeaning
      : DEFAULT_PLANNER_EXTRA_COLUMN_MEANING;

  const callRingtoneMode: CallRingtoneMode = isCallRingtoneMode(obj.callRingtoneMode)
    ? obj.callRingtoneMode
    : "system";

  return {
    hiddenMenuIds: dedupedHidden,
    menuOrder,
    defaultStartView,
    showPrayerBar: obj.showPrayerBar !== false,
    autoShowIntro: obj.autoShowIntro !== false,
    plannerExtraColumnLabel,
    plannerExtraColumnMeaning,
    callRingtoneMode,
  };
}

function readStoredSettings(): AppSettings {
  if (typeof localStorage === "undefined") {
    return createDefaultAppSettings();
  }
  try {
    const raw = localStorage.getItem(APP_SETTINGS_KEY);
    if (!raw) {
      return createDefaultAppSettings();
    }
    return normalizeAppSettings(JSON.parse(raw));
  } catch {
    return createDefaultAppSettings();
  }
}

function persistSettings(settings: AppSettings): AppSettings {
  const normalized = normalizeAppSettings(settings);
  const serialized = JSON.stringify(normalized);
  if (typeof localStorage !== "undefined") {
    const existingRaw = localStorage.getItem(APP_SETTINGS_KEY);
    if (existingRaw === serialized) {
      return normalized;
    }
    localStorage.setItem(APP_SETTINGS_KEY, serialized);
    markLocalModified(APP_SETTINGS_KEY);
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(APP_SETTINGS_EVENT, { detail: normalized }));
    window.dispatchEvent(new CustomEvent("focusflow-data-changed", { detail: { key: APP_SETTINGS_KEY } }));
  }
  return normalized;
}

const NAV_ITEMS_BY_ID = new Map<MainNavId, NavItemConfig>(
  NAV_ITEMS.map((item) => [item.id, item])
);

export const AppSettingsService = {
  get(): AppSettings {
    return readStoredSettings();
  },

  update(partial: Partial<AppSettings>): AppSettings {
    const current = readStoredSettings();
    return persistSettings({
      ...current,
      ...partial,
      hiddenMenuIds: partial.hiddenMenuIds ?? current.hiddenMenuIds,
      menuOrder: partial.menuOrder ?? current.menuOrder,
    });
  },

  toggleMenuSection(id: MainNavId): {
    settings: AppSettings;
    changed: boolean;
    reason?: "last_visible";
  } {
    const current = readStoredSettings();
    const isCurrentlyHidden = current.hiddenMenuIds.includes(id);

    if (isCurrentlyHidden) {
      const nextHidden = current.hiddenMenuIds.filter((item) => item !== id);
      const saved = persistSettings({ ...current, hiddenMenuIds: nextHidden });
      return { settings: saved, changed: true };
    }

    const visibleCount = MAIN_NAV_IDS.length - current.hiddenMenuIds.length;
    if (visibleCount <= 1) {
      return { settings: current, changed: false, reason: "last_visible" };
    }

    const nextHidden = [...current.hiddenMenuIds, id];
    const saved = persistSettings({ ...current, hiddenMenuIds: nextHidden });
    return { settings: saved, changed: true };
  },

  moveMenuSection(
    id: MainNavId,
    direction: "up" | "down"
  ): {
    settings: AppSettings;
    changed: boolean;
  } {
    const current = readStoredSettings();
    const nextOrder = [...current.menuOrder];
    const index = nextOrder.indexOf(id);
    if (index === -1) {
      return { settings: current, changed: false };
    }
    const targetIndex = direction === "up" ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= nextOrder.length) {
      return { settings: current, changed: false };
    }
    [nextOrder[index], nextOrder[targetIndex]] = [
      nextOrder[targetIndex],
      nextOrder[index],
    ];
    const saved = persistSettings({ ...current, menuOrder: nextOrder });
    return { settings: saved, changed: true };
  },

  setMenuOrder(order: MainNavId[]): AppSettings {
    const current = readStoredSettings();
    return persistSettings({
      ...current,
      menuOrder: order,
    });
  },

  isSectionHidden(id: MainNavId): boolean {
    return readStoredSettings().hiddenMenuIds.includes(id);
  },

  getOrderedNavItems(): NavItemConfig[] {
    const { menuOrder } = readStoredSettings();
    return menuOrder
      .map((id) => NAV_ITEMS_BY_ID.get(id))
      .filter((item): item is NavItemConfig => Boolean(item));
  },

  getVisibleNavItems(): NavItemConfig[] {
    const hidden = new Set(readStoredSettings().hiddenMenuIds);
    return this.getOrderedNavItems().filter((item) => !hidden.has(item.id));
  },

  getHiddenNavItems(): NavItemConfig[] {
    const hidden = new Set(readStoredSettings().hiddenMenuIds);
    return this.getOrderedNavItems().filter((item) => hidden.has(item.id));
  },

  getEffectiveStartView(): MainNavId {
    return readStoredSettings().defaultStartView;
  },

  reset(): AppSettings {
    return persistSettings(createDefaultAppSettings());
  },
};
