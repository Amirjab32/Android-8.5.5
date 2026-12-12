import { useState, useEffect, useMemo, useRef } from "react";
import { Reorder, useDragControls } from "framer-motion";
import {
  Settings,
  LayoutGrid,
  Palette,
  Flame,
  Bell,
  Database,
  Search,
  Check,
  ExternalLink,
  Play,
  Sun,
  Moon,
  RotateCcw,
  AlertCircle,
  X,
  EyeOff,
  GripVertical,
  RefreshCw,
  Trash2,
  Volume2,
  Square,
  LucideIcon,
} from "lucide-react";
import { useTheme } from "@/lib/ThemeContext";
import { useThemeStyles } from "@/lib/useThemeStyles";
import { MAIN_NAV_IDS, NAV_ITEMS, MainNavId, NavItemConfig } from "@/lib/navigation";
import {
  APP_SETTINGS_EVENT,
  AppSettings,
  AppSettingsService,
  CallRingtoneMode,
  DEFAULT_PLANNER_EXTRA_COLUMN_LABEL,
  DEFAULT_PLANNER_EXTRA_COLUMN_MEANING,
} from "@/lib/appSettings";
import { startCallRingtone, stopCallRingtone } from "@/lib/callAudio";
import {
  DELETED_ITEMS_KEY,
  MotivationStore,
  SrsReminderSettings,
  SrsReminderStore,
  getDeletedItemsStats,
  markLocalModified,
} from "@/lib/store";
import { IRAN_PROVINCES, PrayerSettingsService } from "@/lib/prayerTimes";
import { DEFAULT_CLOUDFLARE_URL, syncManager } from "@/lib/sync";
import {
  getNotificationPermission,
  requestNotificationPermission,
} from "@/lib/notifications";
import { toPersianDigits } from "@/lib/shamsi";
import ShamsiDatePicker from "@/components/shared/ShamsiDatePicker";

interface Props {
  onNavigateView: (view: string) => void;
  onOpenBackup: () => void;
}

type CategoryId =
  | "general"
  | "menu"
  | "theme"
  | "motivation"
  | "reminders"
  | "sync";

interface CategoryDef {
  id: CategoryId;
  label: string;
  icon: LucideIcon;
  keywords: string[];
}

const CATEGORIES: CategoryDef[] = [
  {
    id: "general",
    label: "عمومی",
    icon: Settings,
    keywords: [
      "عمومی",
      "صفحه شروع",
      "پیش فرض",
      "پیش‌فرض",
      "اوقات شرعی",
      "نوار",
      "حالت اطمینان",
      "حذف امن",
      "بازنشانی",
      "پلنر",
      "ستون سوم",
      "برچسب",
      "امور جانبی",
      "مغازه",
      "کار روزمره",
      "هوش مصنوعی",
    ],
  },
  {
    id: "menu",
    label: "منوی همبرگری",
    icon: LayoutGrid,
    keywords: [
      "منو",
      "همبرگری",
      "بخش",
      "مخفی",
      "پنهان",
      ...NAV_ITEMS.map((item) => item.label),
    ],
  },
  {
    id: "theme",
    label: "ظاهر و تم",
    icon: Palette,
    keywords: ["ظاهر", "تم", "تیره", "روشن", "رنگ", "پوسته"],
  },
  {
    id: "motivation",
    label: "انگیزه و هدف‌ها",
    icon: Flame,
    keywords: [
      "انگیزه",
      "انگیزشی",
      "کنکور",
      "امتحانات",
      "نهایی",
      "تاریخ",
      "روزشمار",
      "شروع خودکار",
    ],
  },
  {
    id: "reminders",
    label: "اوقات و یادآور",
    icon: Bell,
    keywords: [
      "نماز",
      "اوقات شرعی",
      "استان",
      "شهر",
      "تعدیل",
      "یادآور",
      "مرور فاصله‌دار",
      "ساعت",
      "تماس",
      "زنگ",
      "شیائومی",
      "صدای لوکال",
    ],
  },
  {
    id: "sync",
    label: "همگام‌سازی و بکاپ",
    icon: Database,
    keywords: [
      "سرور",
      "همگام",
      "بکاپ",
      "پشتیبان",
      "آدرس",
      "انتقال",
      "لپ‌تاپ",
      "حذف‌شده",
      "تاریخچه",
      "پاکسازی",
    ],
  },
];

function SettingCheckbox({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
  description?: string;
}) {
  const { isDark, fg, fgMuted } = useThemeStyles();
  const uncheckedBg = isDark ? "rgba(255,255,255,0.05)" : "#ffffff";
  const uncheckedBorder = isDark ? "rgba(255,255,255,0.26)" : "rgba(0,0,0,0.28)";

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className="flex items-start gap-2.5 text-right cursor-pointer group py-0.5 select-none"
    >
      <span
        className="mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[4px] border transition-colors"
        style={{
          backgroundColor: checked ? "#2589f5" : uncheckedBg,
          borderColor: checked ? "#2589f5" : uncheckedBorder,
          color: "#ffffff",
        }}
      >
        {checked && <Check className="h-3.5 w-3.5 stroke-[2.75]" />}
      </span>
      <span className="flex flex-col">
        <span className="text-[13px] font-medium leading-snug" style={{ color: fg }}>
          {label}
        </span>
        {description && (
          <span className="text-[11px] mt-0.5 leading-relaxed" style={{ color: fgMuted }}>
            {description}
          </span>
        )}
      </span>
    </button>
  );
}

const formatDeletedBytesPersian = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "۰ بایت";
  if (bytes < 1024) return `${toPersianDigits(bytes)} بایت`;
  if (bytes < 1024 * 1024) {
    return `${toPersianDigits((bytes / 1024).toFixed(1))} کیلوبایت`;
  }
  return `${toPersianDigits((bytes / (1024 * 1024)).toFixed(2))} مگابایت`;
};

const NAV_ITEMS_BY_ID = new Map<MainNavId, NavItemConfig>(
  NAV_ITEMS.map((item) => [item.id, item])
);

function DraggableMenuRow({
  item,
  isHidden,
  isDark,
  fgMuted,
  windowBorder,
  controlSurface,
  accentBlue,
  onToggle,
  onNavigate,
  onDragStart,
  onDragEnd,
}: {
  item: NavItemConfig;
  isHidden: boolean;
  isDark: boolean;
  fgMuted: string;
  windowBorder: string;
  controlSurface: string;
  accentBlue: string;
  onToggle: () => void;
  onNavigate: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const dragControls = useDragControls();
  const [isDragging, setIsDragging] = useState(false);
  const Icon = item.icon;
  const isChecked = !isHidden;

  const rowBg = isDragging
    ? isDark
      ? "#2d3247"
      : "#eef4ff"
    : isDark
      ? "rgba(255,255,255,0.025)"
      : "#ffffff";
  const rowBorder = isDragging
    ? isDark
      ? "rgba(99, 102, 241, 0.65)"
      : "rgba(37, 137, 245, 0.55)"
    : windowBorder;

  return (
    <Reorder.Item
      as="div"
      value={item.id}
      dragListener={false}
      dragControls={dragControls}
      layout
      transition={{ type: "spring", stiffness: 500, damping: 35 }}
      whileDrag={{
        scale: 1.025,
        boxShadow: "0 14px 32px rgba(0,0,0,0.45)",
        zIndex: 30,
      }}
      onDragStart={() => {
        setIsDragging(true);
        onDragStart();
      }}
      onDragEnd={() => {
        setIsDragging(false);
        onDragEnd();
      }}
      className="relative flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 transition-colors"
      style={{
        backgroundColor: rowBg,
        borderColor: rowBorder,
      }}
    >
      <div className="flex items-center gap-2 min-w-0 flex-1">
        <button
          type="button"
          aria-label={`جابجایی ${item.label}`}
          title="برای تغییر ترتیب بکشید"
          onPointerDown={(e) => {
            navigator.vibrate?.(10);
            dragControls.start(e);
          }}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg touch-none select-none cursor-grab active:cursor-grabbing transition-colors hover:bg-white/10"
          style={{
            color: isDragging ? "#6366f1" : fgMuted,
          }}
        >
          <GripVertical className="h-4 w-4" />
        </button>

        <div className="min-w-0">
          <SettingCheckbox
            checked={isChecked}
            onChange={onToggle}
            label={`نمایش ${item.label} در منو`}
          />
        </div>

        <Icon
          className="h-3.5 w-3.5 shrink-0 hidden sm:block"
          style={{ color: fgMuted }}
        />
      </div>

      <button
        type="button"
        onClick={onNavigate}
        className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold border transition-colors hover:bg-white/5 cursor-pointer shrink-0"
        style={{
          backgroundColor: controlSurface,
          borderColor: windowBorder,
          color: isHidden ? accentBlue : fgMuted,
        }}
      >
        <span>باز کردن</span>
        <ExternalLink className="h-3 w-3" />
      </button>
    </Reorder.Item>
  );
}

export default function SettingsView({ onNavigateView, onOpenBackup }: Props) {
  const { theme, toggleTheme } = useTheme();
  const { isDark, bg, fg, fgMuted, cardBorder } = useThemeStyles();

  const [activeCategory, setActiveCategory] = useState<CategoryId>("general");
  const [searchQuery, setSearchQuery] = useState("");

  const [appSettings, setAppSettings] = useState<AppSettings>(() =>
    AppSettingsService.get()
  );
  const [extraLabelDraft, setExtraLabelDraft] = useState<string>(
    () => AppSettingsService.get().plannerExtraColumnLabel
  );
  const [extraMeaningDraft, setExtraMeaningDraft] = useState<string>(
    () => AppSettingsService.get().plannerExtraColumnMeaning
  );
  const editingExtraLabelRef = useRef(false);
  const editingExtraMeaningRef = useRef(false);

  const [safeMode, setSafeMode] = useState<boolean>(() => {
    return localStorage.getItem("focusflow_safe_mode") !== "false";
  });
  const [konkurDate, setKonkurDate] = useState<string>(() =>
    MotivationStore.getKonkurDate()
  );
  const [finalExamsDate, setFinalExamsDate] = useState<string>(() =>
    MotivationStore.getFinalExamsDate()
  );
  const [province, setProvince] = useState<string>(() =>
    PrayerSettingsService.getProvince()
  );
  const [city, setCity] = useState<string>(() =>
    PrayerSettingsService.getCity()
  );
  const [prayerOffset, setPrayerOffset] = useState<number>(() =>
    PrayerSettingsService.getOffset()
  );
  const [srsReminder, setSrsReminder] = useState<SrsReminderSettings>(() =>
    SrsReminderStore.get()
  );
  const [serverUrl, setServerUrl] = useState<string>(() => {
    return localStorage.getItem("focusflow_server_url") || "";
  });

  const [menuGuardNotice, setMenuGuardNotice] = useState<string | null>(null);
  const [serverFeedback, setServerFeedback] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetDoneMsg, setResetDoneMsg] = useState(false);
  const [deletedStats, setDeletedStats] = useState<{ count: number; bytes: number }>(() =>
    getDeletedItemsStats()
  );
  const [confirmClearDeleted, setConfirmClearDeleted] = useState(false);
  const [clearingDeleted, setClearingDeleted] = useState(false);
  const [clearDeletedFeedback, setClearDeletedFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [isTestingCallRingtone, setIsTestingCallRingtone] = useState(false);

  const [orderedIds, setOrderedIds] = useState<MainNavId[]>(
    () => appSettings.menuOrder
  );
  const latestOrderRef = useRef<MainNavId[]>(appSettings.menuOrder);
  const isDraggingMenuRef = useRef(false);

  useEffect(() => {
    if (!isDraggingMenuRef.current) {
      setOrderedIds(appSettings.menuOrder);
      latestOrderRef.current = appSettings.menuOrder;
    }
  }, [appSettings.menuOrder]);

  useEffect(() => {
    const syncAppSettings = () => {
      const next = AppSettingsService.get();
      setAppSettings(next);
      if (!editingExtraLabelRef.current) {
        setExtraLabelDraft(next.plannerExtraColumnLabel);
      }
      if (!editingExtraMeaningRef.current) {
        setExtraMeaningDraft(next.plannerExtraColumnMeaning);
      }
    };
    const syncSafeMode = () =>
      setSafeMode(localStorage.getItem("focusflow_safe_mode") !== "false");
    const syncMotivation = () => {
      setKonkurDate(MotivationStore.getKonkurDate());
      setFinalExamsDate(MotivationStore.getFinalExamsDate());
    };
    const syncPrayer = () => {
      setProvince(PrayerSettingsService.getProvince());
      setCity(PrayerSettingsService.getCity());
      setPrayerOffset(PrayerSettingsService.getOffset());
    };
    const syncSrs = () => setSrsReminder(SrsReminderStore.get());
    const syncDeletedStats = () => setDeletedStats(getDeletedItemsStats());
    const handleStorage = (e: StorageEvent) => {
      if (!e.key || e.key === DELETED_ITEMS_KEY) {
        syncDeletedStats();
      }
    };
    const syncAll = () => {
      syncAppSettings();
      syncSafeMode();
      syncMotivation();
      syncPrayer();
      syncSrs();
      syncDeletedStats();
    };

    window.addEventListener(APP_SETTINGS_EVENT, syncAppSettings);
    window.addEventListener("safe-mode-changed", syncSafeMode);
    window.addEventListener("motivation-updated", syncMotivation);
    window.addEventListener("focusflow-prayer-settings-changed", syncPrayer);
    window.addEventListener("focusflow-srs-reminder-changed", syncSrs);
    window.addEventListener("storage", handleStorage);
    window.addEventListener("focusflow-data-changed", syncDeletedStats);
    window.addEventListener("focusflow-db-synced", syncAll);

    return () => {
      window.removeEventListener(APP_SETTINGS_EVENT, syncAppSettings);
      window.removeEventListener("safe-mode-changed", syncSafeMode);
      window.removeEventListener("motivation-updated", syncMotivation);
      window.removeEventListener("focusflow-prayer-settings-changed", syncPrayer);
      window.removeEventListener("focusflow-srs-reminder-changed", syncSrs);
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("focusflow-data-changed", syncDeletedStats);
      window.removeEventListener("focusflow-db-synced", syncAll);
    };
  }, []);

  useEffect(() => {
    if (activeCategory === "sync") {
      setDeletedStats(getDeletedItemsStats());
    }
    if (activeCategory !== "reminders" && isTestingCallRingtone) {
      stopCallRingtone();
      setIsTestingCallRingtone(false);
    }
  }, [activeCategory, isTestingCallRingtone]);

  useEffect(() => {
    return () => {
      stopCallRingtone();
    };
  }, []);

  const orderedNavItems = useMemo(
    () => AppSettingsService.getOrderedNavItems(),
    [appSettings]
  );
  const draggableNavItems = useMemo(
    () =>
      orderedIds
        .map((id) => NAV_ITEMS_BY_ID.get(id))
        .filter((item): item is NavItemConfig => Boolean(item)),
    [orderedIds]
  );
  const isCustomMenuOrder = useMemo(
    () => orderedIds.some((id, idx) => id !== MAIN_NAV_IDS[idx]),
    [orderedIds]
  );
  const visibleItems = useMemo(
    () => orderedNavItems.filter((item) => !appSettings.hiddenMenuIds.includes(item.id)),
    [orderedNavItems, appSettings.hiddenMenuIds]
  );
  const hiddenItems = useMemo(
    () => orderedNavItems.filter((item) => appSettings.hiddenMenuIds.includes(item.id)),
    [orderedNavItems, appSettings.hiddenMenuIds]
  );
  const provinceCities = PrayerSettingsService.getCitiesByProvince(province);

  const normalizedSearch = searchQuery.trim();
  const matchingCategories = useMemo(() => {
    if (!normalizedSearch) return CATEGORIES;
    return CATEGORIES.filter(
      (cat) =>
        cat.label.includes(normalizedSearch) ||
        cat.keywords.some((kw) => kw.includes(normalizedSearch))
    );
  }, [normalizedSearch]);

  useEffect(() => {
    if (
      normalizedSearch &&
      matchingCategories.length > 0 &&
      !matchingCategories.some((c) => c.id === activeCategory)
    ) {
      setActiveCategory(matchingCategories[0].id);
    }
  }, [normalizedSearch, matchingCategories, activeCategory]);

  const handleToggleMenuSection = (id: MainNavId) => {
    const result = AppSettingsService.toggleMenuSection(id);
    if (!result.changed && result.reason === "last_visible") {
      setMenuGuardNotice("حداقل یک بخش باید در منوی همبرگری فعال بماند.");
      setTimeout(() => setMenuGuardNotice(null), 4000);
      return;
    }
    setMenuGuardNotice(null);
    setAppSettings(result.settings);
  };

  const handleMenuReorder = (nextOrder: MainNavId[]) => {
    setOrderedIds(nextOrder);
    latestOrderRef.current = nextOrder;
  };

  const handleMenuDragStart = () => {
    isDraggingMenuRef.current = true;
  };

  const handleMenuDragEnd = () => {
    isDraggingMenuRef.current = false;
    const nextOrder = latestOrderRef.current;
    const hasChanged = nextOrder.some(
      (id, idx) => id !== appSettings.menuOrder[idx]
    );
    if (hasChanged) {
      setAppSettings(AppSettingsService.setMenuOrder(nextOrder));
    }
  };

  const handleResetMenuOrder = () => {
    const defaultOrder = [...MAIN_NAV_IDS];
    setOrderedIds(defaultOrder);
    latestOrderRef.current = defaultOrder;
    setAppSettings(AppSettingsService.setMenuOrder(defaultOrder));
  };

  const handleStartViewChange = (nextView: MainNavId) => {
    setAppSettings(AppSettingsService.update({ defaultStartView: nextView }));
  };

  const handleTogglePrayerBar = () => {
    setAppSettings(
      AppSettingsService.update({ showPrayerBar: !appSettings.showPrayerBar })
    );
  };

  const handleToggleAutoIntro = () => {
    setAppSettings(
      AppSettingsService.update({ autoShowIntro: !appSettings.autoShowIntro })
    );
  };

  const handleToggleSafeMode = () => {
    const next = !safeMode;
    setSafeMode(next);
    localStorage.setItem("focusflow_safe_mode", String(next));
    markLocalModified();
    window.dispatchEvent(
      new CustomEvent("safe-mode-changed", { detail: { enabled: next } })
    );
    window.dispatchEvent(
      new CustomEvent("focusflow-data-changed", {
        detail: { key: "focusflow_safe_mode" },
      })
    );
  };

  const handleThemeSwitch = (target: "dark" | "light") => {
    if (theme !== target) {
      toggleTheme();
      markLocalModified();
      window.dispatchEvent(
        new CustomEvent("focusflow-data-changed", {
          detail: { key: "focusflow-theme" },
        })
      );
    }
  };

  const handleProvinceChange = (nextProvince: string) => {
    PrayerSettingsService.setProvince(nextProvince);
    setProvince(PrayerSettingsService.getProvince());
    setCity(PrayerSettingsService.getCity());
  };

  const handleCityChange = (nextCity: string) => {
    PrayerSettingsService.setCity(nextCity);
    setCity(nextCity);
  };

  const handleOffsetChange = (delta: number) => {
    const next = Math.max(-30, Math.min(30, prayerOffset + delta));
    PrayerSettingsService.setOffset(next);
    setPrayerOffset(next);
  };

  const handleToggleSrsReminder = async () => {
    if (!srsReminder.enabled) {
      if (getNotificationPermission() !== "granted") {
        await requestNotificationPermission();
      }
      setSrsReminder(SrsReminderStore.save({ enabled: true }));
    } else {
      setSrsReminder(SrsReminderStore.save({ enabled: false }));
    }
  };

  const handleSrsTimeChange = (time: string) => {
    if (!time) return;
    setSrsReminder(SrsReminderStore.save({ time }));
  };

  const handleCallRingtoneModeChange = (mode: CallRingtoneMode) => {
    if (isTestingCallRingtone) {
      stopCallRingtone();
      setIsTestingCallRingtone(false);
    }
    setAppSettings(AppSettingsService.update({ callRingtoneMode: mode }));
  };

  const handleToggleTestCallRingtone = async () => {
    if (isTestingCallRingtone) {
      stopCallRingtone();
      setIsTestingCallRingtone(false);
      return;
    }
    setIsTestingCallRingtone(true);
    await startCallRingtone(undefined, {
      mode: appSettings.callRingtoneMode,
      requireRingingStatus: false,
    });
  };

  const handleSaveServerUrl = () => {
    const trimmed = serverUrl.trim().replace(/\/+$/, "");
    if (trimmed) {
      localStorage.setItem("focusflow_server_url", trimmed);
      setServerUrl(trimmed);
      setServerFeedback("آدرس سرور ذخیره شد.");
    } else {
      localStorage.removeItem("focusflow_server_url");
      setServerUrl("");
      setServerFeedback("آدرس پیش‌فرض سرور فعال شد.");
    }
    setTimeout(() => setServerFeedback(null), 3500);
  };

  const handleResetServerUrl = () => {
    localStorage.removeItem("focusflow_server_url");
    setServerUrl("");
    setServerFeedback("آدرس سرور به حالت پیش‌فرض بازگشت.");
    setTimeout(() => setServerFeedback(null), 3500);
  };

  const handleClearDeletedHistory = async () => {
    if (clearingDeleted) return;
    setClearingDeleted(true);
    setClearDeletedFeedback(null);
    try {
      const result = await syncManager.clearDeletedHistoryAndSync();
      setDeletedStats(getDeletedItemsStats());
      setConfirmClearDeleted(false);
      if (result.ok) {
        setClearDeletedFeedback({
          ok: true,
          message: "تاریخچه رکوردهای حذف‌شده پاکسازی و با سرور همگام شد.",
        });
      } else if (result.offline) {
        setClearDeletedFeedback({
          ok: false,
          message: "تاریخچه به‌صورت محلی پاکسازی شد؛ پس از اتصال با سرور همگام می‌شود.",
        });
      } else {
        setClearDeletedFeedback({
          ok: false,
          message: "پاکسازی محلی انجام شد اما همگام‌سازی فوری با سرور کامل نشد.",
        });
      }
      setTimeout(() => setClearDeletedFeedback(null), 5000);
    } finally {
      setClearingDeleted(false);
    }
  };

  const handleResetSettings = () => {
    const reset = AppSettingsService.reset();
    setAppSettings(reset);
    setExtraLabelDraft(reset.plannerExtraColumnLabel);
    setExtraMeaningDraft(reset.plannerExtraColumnMeaning);
    setConfirmReset(false);
    setResetDoneMsg(true);
    setTimeout(() => setResetDoneMsg(false), 3500);
  };

  // Palette tuned to match the ShareX desktop settings window while preserving light & dark parity
  const windowBorder = isDark ? "rgba(255,255,255,0.09)" : cardBorder;
  const sidebarSurface = isDark ? "#18181b" : "#f4f4f6";
  const contentSurface = isDark ? "#1f1f22" : "#ffffff";
  const groupSurface = isDark ? "#252529" : "#fafafa";
  const controlSurface = isDark ? "#2c2c31" : "#ffffff";
  const accentBlue = isDark ? "#3898ff" : "#0f6cbd";
  const activeNavBg = "#0f6cbd";

  const currentCategoryDef =
    CATEGORIES.find((c) => c.id === activeCategory) || CATEGORIES[0];
  const ActiveHeaderIcon = currentCategoryDef.icon;

  return (
    <div dir="rtl" className="pb-10">
      {/* Hidden accessible h1 for top-level document heading */}
      <h1 className="sr-only">تنظیمات</h1>

      <div
        className="rounded-xl border overflow-hidden flex flex-col md:flex-row min-h-[560px]"
        style={{
          borderColor: windowBorder,
          backgroundColor: contentSurface,
        }}
      >
        {/* Right Sidebar Category Menu (first child in RTL renders on the right) */}
        <aside
          className="w-full md:w-60 shrink-0 border-b md:border-b-0 md:border-l p-3 flex flex-col gap-3"
          style={{
            backgroundColor: sidebarSurface,
            borderColor: windowBorder,
          }}
        >
          {/* Search box */}
          <div className="relative">
            <Search
              className="h-4 w-4 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: fgMuted }}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="جستجو در تنظیمات..."
              aria-label="جستجو در تنظیمات"
              className="w-full rounded-lg pr-9 pl-8 py-2 text-xs border outline-none focus:ring-2 focus:ring-sky-500/60"
              style={{
                backgroundColor: controlSurface,
                borderColor: windowBorder,
                color: fg,
              }}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="پاک کردن جستجو"
                className="absolute left-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded hover:bg-white/10 cursor-pointer"
                style={{ color: fgMuted }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Vertical category menu (horizontal scrollable strip on narrow screens) */}
          <nav
            aria-label="دسته‌بندی تنظیمات"
            className="flex flex-row md:flex-col gap-1 overflow-x-auto md:overflow-visible pb-1 md:pb-0"
          >
            {matchingCategories.length === 0 ? (
              <div className="px-3 py-2 text-xs" style={{ color: fgMuted }}>
                موردی یافت نشد
              </div>
            ) : (
              matchingCategories.map((cat) => {
                const Icon = cat.icon;
                const isActive = cat.id === activeCategory;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    data-settings-category={cat.id}
                    onClick={() => setActiveCategory(cat.id)}
                    className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-[13px] font-medium transition-colors cursor-pointer shrink-0 md:w-full text-right ${
                      isActive ? "" : "hover:bg-white/5"
                    }`}
                    style={
                      isActive
                        ? { backgroundColor: activeNavBg, color: "#ffffff" }
                        : { color: isDark ? "#d4d4d8" : "#3f3f46" }
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{cat.label}</span>
                  </button>
                );
              })
            )}
          </nav>
        </aside>

        {/* Left Settings Content Pane */}
        <div className="flex-1 min-w-0 p-4 sm:p-6 space-y-5">
          {/* Category Page Heading */}
          <div className="flex items-center justify-between gap-3">
            <div
              className="flex items-center gap-2 text-lg font-bold"
              style={{ color: accentBlue }}
            >
              <ActiveHeaderIcon className="h-5 w-5 shrink-0" />
              <h2>{currentCategoryDef.label}</h2>
            </div>

            {activeCategory === "menu" && (
              <span
                className="text-xs font-medium tabular-nums"
                style={{ color: fgMuted }}
              >
                {toPersianDigits(visibleItems.length)} از{" "}
                {toPersianDigits(NAV_ITEMS.length)} فعال
              </span>
            )}
          </div>

          {/* 1. General Category */}
          {activeCategory === "general" && (
            <div className="space-y-4">
              <section
                className="rounded-lg border p-4 sm:p-5 space-y-4"
                style={{
                  backgroundColor: groupSurface,
                  borderColor: windowBorder,
                }}
              >
                <h3 className="text-sm font-bold" style={{ color: fg }}>
                  برنامه و صفحه شروع
                </h3>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                  <label
                    htmlFor="settings-default-start-view"
                    className="text-[13px] sm:w-44 shrink-0"
                    style={{ color: fg }}
                  >
                    صفحه شروع پیش‌فرض:
                  </label>
                  <select
                    id="settings-default-start-view"
                    value={appSettings.defaultStartView}
                    onChange={(e) =>
                      handleStartViewChange(e.target.value as MainNavId)
                    }
                    className="w-full sm:w-64 rounded-md px-3 py-1.5 text-[13px] border outline-none focus:ring-2 focus:ring-sky-500/60 cursor-pointer"
                    style={{
                      backgroundColor: controlSurface,
                      borderColor: windowBorder,
                      color: fg,
                    }}
                  >
                    {visibleItems.map((item) => (
                      <option
                        key={item.id}
                        value={item.id}
                        style={{ backgroundColor: bg, color: fg }}
                      >
                        {item.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2.5 pt-1">
                  <SettingCheckbox
                    checked={appSettings.showPrayerBar}
                    onChange={handleTogglePrayerBar}
                    label="نمایش نوار اوقات شرعی"
                    description="نمایش نوار زمان نماز بعدی و تایم‌لاین اوقات شرعی در بالای صفحه"
                  />
                  <SettingCheckbox
                    checked={safeMode}
                    onChange={handleToggleSafeMode}
                    label="حالت اطمینان (تایید پیش از حذف)"
                    description="درخواست تایید پیش از حذف تسک‌ها، عادت‌ها و یادداشت‌ها"
                  />
                </div>
              </section>

              <section
                className="rounded-lg border p-4 sm:p-5 space-y-4"
                style={{
                  backgroundColor: groupSurface,
                  borderColor: windowBorder,
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold" style={{ color: fg }}>
                      ستون تخصصی سوم پلنر
                    </h3>
                    <p className="text-xs mt-1 leading-relaxed" style={{ color: fgMuted }}>
                      برای فعالیت‌های مفید غیرمرتبط با هدف اصلی مانند امور جانبی، کار یا مغازه که نه مطالعه/تمرین اصلی و نه استراحت هستند. تغییر این مقادیر فوراً در جدول پلنر و بریفینگ AI اعمال می‌شود.
                    </p>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                  <label
                    htmlFor="settings-planner-extra-label"
                    className="text-[13px] sm:w-44 shrink-0"
                    style={{ color: fg }}
                  >
                    عنوان نمایشی ستون:
                  </label>
                  <input
                    id="settings-planner-extra-label"
                    type="text"
                    value={extraLabelDraft}
                    onFocus={() => {
                      editingExtraLabelRef.current = true;
                    }}
                    onChange={(e) => {
                      const val = e.target.value;
                      setExtraLabelDraft(val);
                      if (val.trim()) {
                        setAppSettings(
                          AppSettingsService.update({ plannerExtraColumnLabel: val })
                        );
                      }
                    }}
                    onBlur={() => {
                      editingExtraLabelRef.current = false;
                      const finalLabel =
                        extraLabelDraft.trim() || DEFAULT_PLANNER_EXTRA_COLUMN_LABEL;
                      setExtraLabelDraft(finalLabel);
                      setAppSettings(
                        AppSettingsService.update({ plannerExtraColumnLabel: finalLabel })
                      );
                    }}
                    placeholder={DEFAULT_PLANNER_EXTRA_COLUMN_LABEL}
                    className="w-full sm:w-64 rounded-md px-3 py-1.5 text-[13px] border outline-none focus:ring-2 focus:ring-sky-500/60"
                    style={{
                      backgroundColor: controlSurface,
                      borderColor: windowBorder,
                      color: fg,
                    }}
                  />
                </div>

                <div className="flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-4">
                  <label
                    htmlFor="settings-planner-extra-meaning"
                    className="text-[13px] sm:w-44 shrink-0 sm:pt-1.5"
                    style={{ color: fg }}
                  >
                    توضیح مفهوم برای هوش مصنوعی:
                  </label>
                  <textarea
                    id="settings-planner-extra-meaning"
                    rows={2}
                    value={extraMeaningDraft}
                    onFocus={() => {
                      editingExtraMeaningRef.current = true;
                    }}
                    onChange={(e) => {
                      const val = e.target.value;
                      setExtraMeaningDraft(val);
                      if (val.trim()) {
                        setAppSettings(
                          AppSettingsService.update({ plannerExtraColumnMeaning: val })
                        );
                      }
                    }}
                    onBlur={() => {
                      editingExtraMeaningRef.current = false;
                      const finalMeaning =
                        extraMeaningDraft.trim() || DEFAULT_PLANNER_EXTRA_COLUMN_MEANING;
                      setExtraMeaningDraft(finalMeaning);
                      setAppSettings(
                        AppSettingsService.update({ plannerExtraColumnMeaning: finalMeaning })
                      );
                    }}
                    placeholder={DEFAULT_PLANNER_EXTRA_COLUMN_MEANING}
                    className="flex-1 rounded-md px-3 py-1.5 text-[13px] border outline-none focus:ring-2 focus:ring-sky-500/60 leading-relaxed resize-y"
                    style={{
                      backgroundColor: controlSurface,
                      borderColor: windowBorder,
                      color: fg,
                    }}
                  />
                </div>
              </section>

              <section
                className="rounded-lg border p-4 sm:p-5 space-y-3"
                style={{
                  backgroundColor: groupSurface,
                  borderColor: windowBorder,
                }}
              >
                <h3 className="text-sm font-bold" style={{ color: fg }}>
                  بازنشانی
                </h3>
                <p className="text-xs leading-relaxed" style={{ color: fgMuted }}>
                  بازگردانی نمایش بخش‌های منو، صفحه شروع، نوار اوقات شرعی و نمایش خودکار صفحه انگیزشی به تنظیمات پیش‌فرض.
                </p>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {!confirmReset ? (
                    <button
                      type="button"
                      onClick={() => setConfirmReset(true)}
                      className="inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-xs font-semibold border transition-colors hover:bg-white/5 cursor-pointer"
                      style={{
                        backgroundColor: controlSurface,
                        borderColor: windowBorder,
                        color: fg,
                      }}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>بازنشانی تنظیمات پیش‌فرض...</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={handleResetSettings}
                        className="rounded-md bg-rose-600 hover:bg-rose-700 text-white px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer"
                      >
                        تایید بازنشانی
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmReset(false)}
                        className="rounded-md px-3 py-2 text-xs font-semibold border transition-colors hover:bg-white/5 cursor-pointer"
                        style={{
                          backgroundColor: controlSurface,
                          borderColor: windowBorder,
                          color: fg,
                        }}
                      >
                        انصراف
                      </button>
                    </>
                  )}
                  {resetDoneMsg && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-500">
                      <Check className="h-3.5 w-3.5" />
                      بازنشانی انجام شد
                    </span>
                  )}
                </div>
              </section>
            </div>
          )}

          {/* 2. Hamburger Menu Management Category */}
          {activeCategory === "menu" && (
            <div className="space-y-4">
              <section
                className="rounded-lg border p-4 sm:p-5 space-y-3.5"
                style={{
                  backgroundColor: groupSurface,
                  borderColor: windowBorder,
                }}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold" style={{ color: fg }}>
                      بخش‌های نمایش‌داده‌شده در منوی همبرگری
                    </h3>
                    <p className="text-xs mt-1 leading-relaxed" style={{ color: fgMuted }}>
                      تیک هر بخش را بردارید تا فقط از منوی همبرگری مخفی شود؛ با کشیدن دستگیره سمت راست می‌توانید ترتیب منو را تغییر دهید.
                    </p>
                  </div>

                  {isCustomMenuOrder && (
                    <button
                      type="button"
                      onClick={handleResetMenuOrder}
                      className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium border transition-colors hover:bg-white/5 cursor-pointer shrink-0"
                      style={{
                        backgroundColor: controlSurface,
                        borderColor: windowBorder,
                        color: fgMuted,
                      }}
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>بازگردانی ترتیب پیش‌فرض</span>
                    </button>
                  )}
                </div>

                {menuGuardNotice && (
                  <div className="flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-400">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{menuGuardNotice}</span>
                  </div>
                )}

                <Reorder.Group
                  as="div"
                  axis="y"
                  values={orderedIds}
                  onReorder={handleMenuReorder}
                  className="space-y-2"
                >
                  {draggableNavItems.map((item) => (
                    <DraggableMenuRow
                      key={item.id}
                      item={item}
                      isHidden={appSettings.hiddenMenuIds.includes(item.id)}
                      isDark={isDark}
                      fgMuted={fgMuted}
                      windowBorder={windowBorder}
                      controlSurface={controlSurface}
                      accentBlue={accentBlue}
                      onToggle={() => handleToggleMenuSection(item.id)}
                      onNavigate={() => onNavigateView(item.id)}
                      onDragStart={handleMenuDragStart}
                      onDragEnd={handleMenuDragEnd}
                    />
                  ))}
                </Reorder.Group>
              </section>

              {hiddenItems.length > 0 && (
                <section
                  className="rounded-lg border p-4 sm:p-5 space-y-3"
                  style={{
                    backgroundColor: groupSurface,
                    borderColor: windowBorder,
                  }}
                >
                  <div className="flex items-center gap-2 text-sm font-bold" style={{ color: fg }}>
                    <EyeOff className="h-4 w-4 text-amber-400" />
                    <span>
                      بخش‌های پنهان‌شده ({toPersianDigits(hiddenItems.length)})
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {hiddenItems.map((item) => {
                      const Icon = item.icon;
                      return (
                        <div
                          key={item.id}
                          className="flex items-center gap-2 rounded-md px-3 py-1.5 border text-xs"
                          style={{
                            borderColor: windowBorder,
                            backgroundColor: controlSurface,
                          }}
                        >
                          <Icon
                            className="h-3.5 w-3.5 shrink-0"
                            style={{ color: accentBlue }}
                          />
                          <span className="font-semibold" style={{ color: fg }}>
                            {item.label}
                          </span>
                          <button
                            type="button"
                            onClick={() => onNavigateView(item.id)}
                            className="rounded px-2 py-0.5 text-[11px] font-bold text-white cursor-pointer"
                            style={{ backgroundColor: activeNavBg }}
                          >
                            ورود
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleMenuSection(item.id)}
                            className="rounded px-1.5 py-0.5 text-[11px] font-semibold hover:bg-white/10 cursor-pointer"
                            style={{ color: fgMuted }}
                          >
                            بازگردانی
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          )}

          {/* 3. Theme & Appearance Category */}
          {activeCategory === "theme" && (
            <div className="space-y-4">
              <section
                className="rounded-lg border p-4 sm:p-5 space-y-4"
                style={{
                  backgroundColor: groupSurface,
                  borderColor: windowBorder,
                }}
              >
                <h3 className="text-sm font-bold" style={{ color: fg }}>
                  انتخاب پوسته ظاهری
                </h3>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                  <span className="text-[13px] sm:w-44 shrink-0" style={{ color: fg }}>
                    تم برنامه:
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleThemeSwitch("dark")}
                      className="inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-bold border transition-colors cursor-pointer"
                      style={
                        theme === "dark"
                          ? {
                              backgroundColor: activeNavBg,
                              borderColor: activeNavBg,
                              color: "#ffffff",
                            }
                          : {
                              backgroundColor: controlSurface,
                              borderColor: windowBorder,
                              color: fgMuted,
                            }
                      }
                    >
                      <Moon className="h-3.5 w-3.5" />
                      <span>حالت تیره</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleThemeSwitch("light")}
                      className="inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-bold border transition-colors cursor-pointer"
                      style={
                        theme === "light"
                          ? {
                              backgroundColor: activeNavBg,
                              borderColor: activeNavBg,
                              color: "#ffffff",
                            }
                          : {
                              backgroundColor: controlSurface,
                              borderColor: windowBorder,
                              color: fgMuted,
                            }
                      }
                    >
                      <Sun className="h-3.5 w-3.5" />
                      <span>حالت روشن</span>
                    </button>
                  </div>
                </div>
              </section>
            </div>
          )}

          {/* 4. Motivation & Target Dates Category */}
          {activeCategory === "motivation" && (
            <div className="space-y-4">
              <section
                className="rounded-lg border p-4 sm:p-5 space-y-3.5"
                style={{
                  backgroundColor: groupSurface,
                  borderColor: windowBorder,
                }}
              >
                <h3 className="text-sm font-bold" style={{ color: fg }}>
                  صفحه شروع انگیزشی
                </h3>

                <SettingCheckbox
                  checked={appSettings.autoShowIntro}
                  onChange={handleToggleAutoIntro}
                  label="نمایش خودکار صفحه انگیزشی (هر ۳ ساعت)"
                  description="در صورت غیرفعال کردن، صفحه انگیزشی به صورت خودکار باز نمی‌شود ولی همچنان به صورت دستی قابل اجرا است"
                />

                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      window.dispatchEvent(new CustomEvent("trigger-intro-overlay"))
                    }
                    className="inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-xs font-semibold border transition-colors hover:bg-white/5 cursor-pointer"
                    style={{
                      backgroundColor: controlSurface,
                      borderColor: windowBorder,
                      color: fg,
                    }}
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>اجرای فوری صفحه انگیزشی</span>
                  </button>
                </div>
              </section>

              <section
                className="rounded-lg border p-4 sm:p-5 space-y-4"
                style={{
                  backgroundColor: groupSurface,
                  borderColor: windowBorder,
                }}
              >
                <h3 className="text-sm font-bold" style={{ color: fg }}>
                  تاریخ‌های هدف
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <ShamsiDatePicker
                    label="تاریخ کنکور سراسری"
                    value={konkurDate}
                    onChange={(val) => {
                      setKonkurDate(val);
                      MotivationStore.setKonkurDate(val);
                    }}
                    accentColorClass="indigo"
                  />
                  <ShamsiDatePicker
                    label="تاریخ امتحانات نهایی"
                    value={finalExamsDate}
                    onChange={(val) => {
                      setFinalExamsDate(val);
                      MotivationStore.setFinalExamsDate(val);
                    }}
                    accentColorClass="amber"
                  />
                </div>
              </section>
            </div>
          )}

          {/* 5. Prayer Times & SRS Reminder Category */}
          {activeCategory === "reminders" && (
            <div className="space-y-4">
              <section
                className="rounded-lg border p-4 sm:p-5 space-y-4"
                style={{
                  backgroundColor: groupSurface,
                  borderColor: windowBorder,
                }}
              >
                <h3 className="text-sm font-bold" style={{ color: fg }}>
                  موقعیت و زمان اوقات شرعی
                </h3>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                  <label
                    htmlFor="settings-prayer-province"
                    className="text-[13px] sm:w-44 shrink-0"
                    style={{ color: fg }}
                  >
                    استان:
                  </label>
                  <select
                    id="settings-prayer-province"
                    value={province}
                    onChange={(e) => handleProvinceChange(e.target.value)}
                    className="w-full sm:w-64 rounded-md px-3 py-1.5 text-[13px] border outline-none focus:ring-2 focus:ring-sky-500/60 cursor-pointer"
                    style={{
                      backgroundColor: controlSurface,
                      borderColor: windowBorder,
                      color: fg,
                    }}
                  >
                    {IRAN_PROVINCES.map((p) => (
                      <option
                        key={p}
                        value={p}
                        style={{ backgroundColor: bg, color: fg }}
                      >
                        {p}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                  <label
                    htmlFor="settings-prayer-city"
                    className="text-[13px] sm:w-44 shrink-0"
                    style={{ color: fg }}
                  >
                    شهر:
                  </label>
                  <select
                    id="settings-prayer-city"
                    value={city}
                    onChange={(e) => handleCityChange(e.target.value)}
                    className="w-full sm:w-64 rounded-md px-3 py-1.5 text-[13px] border outline-none focus:ring-2 focus:ring-sky-500/60 cursor-pointer"
                    style={{
                      backgroundColor: controlSurface,
                      borderColor: windowBorder,
                      color: fg,
                    }}
                  >
                    {provinceCities.map((c) => (
                      <option
                        key={c.name}
                        value={c.name}
                        style={{ backgroundColor: bg, color: fg }}
                      >
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                  <span className="text-[13px] sm:w-44 shrink-0" style={{ color: fg }}>
                    تعدیل دستی زمان (دقیقه):
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleOffsetChange(-1)}
                      aria-label="کاهش یک دقیقه"
                      className="h-8 w-8 rounded-md border text-sm font-bold transition-colors hover:bg-white/10 cursor-pointer"
                      style={{
                        backgroundColor: controlSurface,
                        borderColor: windowBorder,
                        color: fg,
                      }}
                    >
                      -
                    </button>
                    <span
                      className="min-w-[3rem] text-center text-sm font-bold tabular-nums"
                      style={{ color: fg }}
                    >
                      {prayerOffset > 0
                        ? `+${toPersianDigits(prayerOffset)}`
                        : toPersianDigits(prayerOffset)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleOffsetChange(1)}
                      aria-label="افزایش یک دقیقه"
                      className="h-8 w-8 rounded-md border text-sm font-bold transition-colors hover:bg-white/10 cursor-pointer"
                      style={{
                        backgroundColor: controlSurface,
                        borderColor: windowBorder,
                        color: fg,
                      }}
                    >
                      +
                    </button>
                  </div>
                </div>
              </section>

              <section
                className="rounded-lg border p-4 sm:p-5 space-y-4"
                style={{
                  backgroundColor: groupSurface,
                  borderColor: windowBorder,
                }}
              >
                <h3 className="text-sm font-bold" style={{ color: fg }}>
                  یادآور مرور فاصله‌دار
                </h3>

                <SettingCheckbox
                  checked={Boolean(srsReminder.enabled)}
                  onChange={handleToggleSrsReminder}
                  label="فعال‌سازی یادآور روزانه مرور فاصله‌دار"
                />

                <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                  <label
                    htmlFor="settings-srs-time"
                    className="text-[13px] sm:w-44 shrink-0"
                    style={{ color: fg }}
                  >
                    ساعت یادآوری:
                  </label>
                  <input
                    id="settings-srs-time"
                    type="time"
                    dir="ltr"
                    value={srsReminder.time || "20:00"}
                    onChange={(e) => handleSrsTimeChange(e.target.value)}
                    className="w-full sm:w-44 rounded-md px-3 py-1.5 text-[13px] border outline-none focus:ring-2 focus:ring-sky-500/60 tabular-nums"
                    style={{
                      backgroundColor: controlSurface,
                      borderColor: windowBorder,
                      color: fg,
                    }}
                  />
                </div>
              </section>

              <section
                className="rounded-lg border p-4 sm:p-5 space-y-4"
                style={{
                  backgroundColor: groupSurface,
                  borderColor: windowBorder,
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold flex items-center gap-2" style={{ color: fg }}>
                      <Volume2 className="h-4 w-4" style={{ color: accentBlue }} />
                      <span>صدای زنگ تماس‌های صوتی</span>
                    </h3>
                    <p className="text-xs mt-1 leading-relaxed" style={{ color: fgMuted }}>
                      انتخاب زنگ پیش‌فرض واقعی گوشی در اندروید، ملودی ملایم شیائومی یا فایل صوتی لوکال سناریوها.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleToggleTestCallRingtone()}
                    className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold border transition-colors hover:bg-white/5 cursor-pointer shrink-0"
                    style={{
                      backgroundColor: controlSurface,
                      borderColor: isTestingCallRingtone ? "#f43f5e" : windowBorder,
                      color: isTestingCallRingtone ? "#fb7185" : fg,
                    }}
                  >
                    {isTestingCallRingtone ? (
                      <>
                        <Square className="h-3.5 w-3.5" />
                        <span>توقف تست</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5" />
                        <span>تست پخش زنگ</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(
                    [
                      { id: "system" as const, label: "زنگ پیش‌فرض گوشی" },
                      { id: "xiaomi" as const, label: "زنگ ملایم شیائومی" },
                      { id: "local" as const, label: "صدای لوکال" },
                    ] as const
                  ).map((opt) => {
                    const active = appSettings.callRingtoneMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleCallRingtoneModeChange(opt.id)}
                        className="flex items-center justify-between gap-2 rounded-md px-3 py-2 text-xs font-semibold border transition-colors cursor-pointer"
                        style={
                          active
                            ? {
                                backgroundColor: activeNavBg,
                                borderColor: activeNavBg,
                                color: "#ffffff",
                              }
                            : {
                                backgroundColor: controlSurface,
                                borderColor: windowBorder,
                                color: fg,
                              }
                        }
                      >
                        <span>{opt.label}</span>
                        {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </section>
            </div>
          )}

          {/* 6. Sync & Backup Category */}
          {activeCategory === "sync" && (
            <div className="space-y-4">
              <section
                className="rounded-lg border p-4 sm:p-5 space-y-4"
                style={{
                  backgroundColor: groupSurface,
                  borderColor: windowBorder,
                }}
              >
                <h3 className="text-sm font-bold" style={{ color: fg }}>
                  آدرس سرور همگام‌سازی اختصاصی
                </h3>

                <div className="space-y-2.5">
                  <label
                    htmlFor="settings-server-url"
                    className="block text-xs"
                    style={{ color: fgMuted }}
                  >
                    در صورت استفاده از سرور دلخواه آدرس را وارد کنید (اختیاری):
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      id="settings-server-url"
                      type="url"
                      dir="ltr"
                      value={serverUrl}
                      onChange={(e) => setServerUrl(e.target.value)}
                      placeholder={DEFAULT_CLOUDFLARE_URL}
                      className="flex-1 rounded-md px-3 py-1.5 text-[13px] border outline-none focus:ring-2 focus:ring-sky-500/60"
                      style={{
                        backgroundColor: controlSurface,
                        borderColor: windowBorder,
                        color: fg,
                      }}
                    />
                    <button
                      type="button"
                      onClick={handleSaveServerUrl}
                      className="rounded-md text-white px-4 py-1.5 text-xs font-bold transition-colors cursor-pointer shrink-0"
                      style={{ backgroundColor: activeNavBg }}
                    >
                      ذخیره آدرس
                    </button>
                    <button
                      type="button"
                      onClick={handleResetServerUrl}
                      className="rounded-md px-3.5 py-1.5 text-xs font-semibold border transition-colors hover:bg-white/5 cursor-pointer shrink-0"
                      style={{
                        backgroundColor: controlSurface,
                        borderColor: windowBorder,
                        color: fgMuted,
                      }}
                    >
                      پیش‌فرض
                    </button>
                  </div>
                  {serverFeedback && (
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-500">
                      <Check className="h-3.5 w-3.5" />
                      <span>{serverFeedback}</span>
                    </div>
                  )}
                </div>
              </section>

              <section
                className="rounded-lg border p-4 sm:p-5 space-y-3"
                style={{
                  backgroundColor: groupSurface,
                  borderColor: windowBorder,
                }}
              >
                <h3 className="text-sm font-bold" style={{ color: fg }}>
                  مدیریت فایل‌های پشتیبان و انتقال بین دستگاه‌ها
                </h3>
                <p className="text-xs leading-relaxed" style={{ color: fgMuted }}>
                  دریافت خروجی کامل، وارد کردن بکاپ دستی و همگام‌سازی وای‌فای با لپ‌تاپ.
                </p>
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={onOpenBackup}
                    className="inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-xs font-semibold border transition-colors hover:bg-white/5 cursor-pointer"
                    style={{
                      backgroundColor: controlSurface,
                      borderColor: windowBorder,
                      color: fg,
                    }}
                  >
                    <Database className="h-3.5 w-3.5 text-amber-500" />
                    <span>باز کردن پشتیبان‌گیری و انتقال اطلاعات...</span>
                  </button>
                </div>

                <div
                  className="mt-4 pt-4 border-t space-y-3"
                  style={{ borderColor: windowBorder }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-[13px] font-bold" style={{ color: fg }}>
                      تاریخچه رکوردهای حذف‌شده (Tombstones)
                    </h4>
                    <span
                      className="text-xs font-medium tabular-nums"
                      style={{ color: deletedStats.count === 0 ? "#10b981" : fgMuted }}
                    >
                      {toPersianDigits(deletedStats.count)} رکورد ·{" "}
                      {formatDeletedBytesPersian(deletedStats.bytes)}
                    </span>
                  </div>

                  <p className="text-xs leading-relaxed" style={{ color: fgMuted }}>
                    این لیست فقط برای جلوگیری از بازگشت موارد حذف‌شده در دستگاه‌های آفلاین است. وقتی لپ‌تاپ و گوشی هر دو همگام شدند، می‌توانید برای سبک شدن فایل بکاپ پاکشان کنید.
                  </p>

                  {deletedStats.count === 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-500">
                        <Check className="h-3.5 w-3.5 shrink-0" />
                        <span>لیست کاملاً خالی و سبک است</span>
                      </span>
                      <button
                        type="button"
                        disabled
                        className="inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-xs font-semibold border opacity-45 cursor-not-allowed"
                        style={{
                          backgroundColor: controlSurface,
                          borderColor: windowBorder,
                          color: fgMuted,
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>پاکسازی تاریخچه حذف‌شده‌ها</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {!confirmClearDeleted ? (
                        <button
                          type="button"
                          onClick={() => setConfirmClearDeleted(true)}
                          className="inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-xs font-semibold border transition-colors hover:bg-rose-500/10 hover:text-rose-400 cursor-pointer"
                          style={{
                            backgroundColor: controlSurface,
                            borderColor: windowBorder,
                            color: fg,
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                          <span>پاکسازی تاریخچه حذف‌شده‌ها</span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleClearDeletedHistory()}
                            disabled={clearingDeleted}
                            className="inline-flex items-center gap-1.5 rounded-md bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer"
                          >
                            {clearingDeleted ? (
                              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                            <span>
                              {clearingDeleted
                                ? "در حال پاکسازی و همگام‌سازی..."
                                : "تایید پاکسازی و همگام‌سازی"}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={clearingDeleted}
                            onClick={() => setConfirmClearDeleted(false)}
                            className="rounded-md px-3 py-2 text-xs font-semibold border transition-colors hover:bg-white/5 disabled:opacity-50 cursor-pointer"
                            style={{
                              backgroundColor: controlSurface,
                              borderColor: windowBorder,
                              color: fg,
                            }}
                          >
                            انصراف
                          </button>
                        </>
                      )}
                    </div>
                  )}

                  {clearDeletedFeedback && (
                    <div
                      className={`flex items-center gap-1.5 text-xs font-semibold ${
                        clearDeletedFeedback.ok ? "text-emerald-500" : "text-amber-500"
                      }`}
                    >
                      {clearDeletedFeedback.ok ? (
                        <Check className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>{clearDeletedFeedback.message}</span>
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
