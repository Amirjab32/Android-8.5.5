import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowLeft,
  Brain,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Edit3,
  Eye,
  FileJson,
  FileSpreadsheet,
  FileText,
  Flame,
  Folder,
  Heart,
  Layers,
  Link2,
  ListChecks,
  Lock,
  Notebook,
  PackagePlus,
  PhoneCall,
  Pin,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { useThemeStyles } from "@/lib/useThemeStyles";
import {
  HabitStore,
  Note,
  NoteStore,
  PERSIAN_WEEKDAY_ITEMS,
  Task,
  formatHabitWeekdaysPersian,
  isDailyHabitSchedule,
  normalizeHabitWeekdays,
} from "@/lib/store";
import {
  MONTH_NAMES,
  getGregorianToday,
  getTodayJalali,
  toPersianDigits,
  toShamsiShort,
  todayShamsiShort,
} from "@/lib/shamsi";
import {
  AI_LAST_ARCHIVED_MONTH_KEY,
  AI_MEMORY_CATEGORY_LABELS,
  AI_MEMORY_UPDATED_EVENT,
  AI_STRICT_MODE_KEY,
  AiMemoryCategory,
  AiMemoryItem,
  AiMemoryStatus,
  AiMemoryUpdateOp,
  ApplyExternalAiPatchResult,
  ExternalAiPatchSelection,
  MAX_AI_MEMORY_ITEMS,
  ParsedExternalPatchResult,
  applyExternalAiPatch,
  buildExternalAiBriefing,
  buildMonthlyAiArchive,
  clampConfidence,
  copyTextSafely,
  extractAllPatchJsonCandidates,
  fetchAiMemory,
  formatMemoryForExternalAi,
  getCachedAiMemory,
  listAvailableArchiveMonths,
  mergeExternalAiPatches,
  parseExternalAiPatch,
  parseExternalAiPatchFromObject,
  saveAiMemory,
} from "@/lib/geminiAssistant";
import { APP_SETTINGS_EVENT, AppSettingsService } from "@/lib/appSettings";

const PRIORITY_META: Record<
  Task["priority"],
  { label: string; color: string; bg: string; border: string }
> = {
  high: {
    label: "فوری",
    color: "#f43f5e",
    bg: "rgba(244, 63, 94, 0.12)",
    border: "rgba(244, 63, 94, 0.3)",
  },
  medium: {
    label: "متوسط",
    color: "#f59e0b",
    bg: "rgba(245, 158, 11, 0.12)",
    border: "rgba(245, 158, 11, 0.3)",
  },
  low: {
    label: "کم",
    color: "#10b981",
    bg: "rgba(16, 185, 129, 0.12)",
    border: "rgba(16, 185, 129, 0.3)",
  },
};

const CATEGORY_OPTIONS: AiMemoryCategory[] = [
  "timing",
  "efficiency",
  "excuse",
  "promise",
  "routine",
  "insight",
];

const STATUS_OPTIONS: Array<{ value: AiMemoryStatus; label: string; dotColor: string }> = [
  { value: "confirmed", label: "تاییدشده", dotColor: "#10b981" },
  { value: "hypothesis", label: "حدس AI", dotColor: "#f59e0b" },
];

interface EditorialSelectOption<T extends string> {
  value: T;
  label: string;
  dotColor?: string;
}

interface EditorialSelectProps<T extends string> {
  value: T;
  options: Array<EditorialSelectOption<T>>;
  onChange: (value: T) => void;
  ariaLabel: string;
  isDark: boolean;
  fg: string;
  fgMuted: string;
  cardBorder: string;
  disabled?: boolean;
}

function EditorialSelect<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  isDark,
  fg,
  fgMuted,
  cardBorder,
  disabled = false,
}: EditorialSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const selectedOption = options.find((opt) => opt.value === value) || options[0];

  return (
    <div ref={containerRef} className={`relative ${open ? "z-40" : ""}`}>
      <button
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="w-full inline-flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-xs font-medium outline-none transition-all duration-150 focus-visible:ring-2 focus-visible:ring-indigo-500/45 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        style={{
          backgroundColor: isDark ? "#17171b" : "#ffffff",
          borderColor: open ? "rgba(99, 102, 241, 0.55)" : cardBorder,
          boxShadow: open ? "0 0 0 3px rgba(99, 102, 241, 0.12)" : "none",
          color: fg,
        }}
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          {selectedOption?.dotColor && (
            <span
              className="h-2 w-2 rounded-full shrink-0"
              style={{ backgroundColor: selectedOption.dotColor }}
            />
          )}
          <span className="truncate">{selectedOption?.label ?? ""}</span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${
            open ? "rotate-180 text-indigo-400" : ""
          }`}
          style={open ? undefined : { color: fgMuted }}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className="absolute right-0 top-[calc(100%+0.375rem)] z-50 w-full min-w-[11rem] rounded-xl border p-1.5 max-h-60 overflow-y-auto space-y-0.5"
          style={{
            backgroundColor: isDark ? "#131317" : "#ffffff",
            borderColor: isDark ? "rgba(255,255,255,0.12)" : "rgba(15,23,42,0.12)",
            boxShadow: isDark
              ? "0 14px 34px -8px rgba(0, 0, 0, 0.78), 0 0 0 1px rgba(255,255,255,0.03)"
              : "0 12px 30px -8px rgba(15, 23, 42, 0.16)",
          }}
        >
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-right text-xs transition-colors duration-150 cursor-pointer ${
                  isSelected
                    ? isDark
                      ? "bg-indigo-500/15 text-indigo-300 font-semibold"
                      : "bg-indigo-50 text-indigo-700 font-semibold"
                    : isDark
                      ? "hover:bg-white/[0.06]"
                      : "hover:bg-slate-100"
                }`}
                style={isSelected ? undefined : { color: fg }}
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  {opt.dotColor && (
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: opt.dotColor }}
                    />
                  )}
                  <span className="truncate">{opt.label}</span>
                </span>
                <span className="flex h-4 w-4 items-center justify-center shrink-0">
                  {isSelected && <Check className="h-3.5 w-3.5 text-indigo-400" />}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function formatDateMoveLabel(isoDate: string): string {
  if (!isoDate) return "بدون تاریخ";
  return `${toShamsiShort(isoDate)} (${isoDate})`;
}

function getMemoryDiffBadge(
  op: AiMemoryUpdateOp,
  oldConfidence?: number
): { label: string; className: string } {
  if (op.op === "remove") {
    return {
      label: "✕ حذف",
      className: "bg-rose-500/15 text-rose-400 border-rose-500/30",
    };
  }
  if (op.op === "merge") {
    return {
      label: "ادغام",
      className: "bg-indigo-500/15 text-indigo-400 border-indigo-500/30",
    };
  }
  if (op.op === "add") {
    if (op.status === "confirmed") {
      return {
        label: "+ تاییدشده جدید",
        className: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
      };
    }
    return {
      label: "+ حدس جدید",
      className: "bg-amber-500/15 text-amber-400 border-amber-500/30",
    };
  }
  if (op.status === "confirmed" && (oldConfidence === undefined || op.confidence >= oldConfidence)) {
    return {
      label: "✓ تاییدشده",
      className: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    };
  }
  if (oldConfidence !== undefined && op.confidence > oldConfidence) {
    return {
      label: "↑ افزایش اطمینان",
      className: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    };
  }
  if (oldConfidence !== undefined && op.confidence < oldConfidence) {
    return {
      label: "↓ کاهش اطمینان",
      className: "bg-amber-500/15 text-amber-400 border-amber-500/30",
    };
  }
  return {
    label: "ویرایش",
    className: "bg-indigo-500/15 text-indigo-400 border-indigo-500/30",
  };
}

interface StagedPatchPart {
  id: string;
  rawObjs: Array<Record<string, any>>;
  summary?: string;
  countsLabel: string;
}

function createDefaultPatchSelection(): Required<ExternalAiPatchSelection> {
  return {
    createTasks: true,
    editTasks: true,
    deleteTasks: false,
    selectedDeleteTaskIds: [],
    rescheduleOverdue: true,
    bulkReschedule: true,
    planner: true,
    plannerPreset: true,
    formatNotes: true,
    createNotes: true,
    manageHabits: true,
    allowHabitDeletes: false,
    selectedDeleteHabitIds: [],
    manageSrs: true,
    allowSrsDeletes: false,
    selectedDeleteTopicIds: [],
    manageCalls: true,
    allowCallDeletes: false,
    selectedDeleteCallIds: [],
    updateMotivation: true,
    allowMotivationMemoryDeletes: false,
    selectedDeleteMemoryIds: [],
    memoryUpdates: true,
  };
}

function buildSelectionForPreview(
  res: ParsedExternalPatchResult
): Required<ExternalAiPatchSelection> {
  const base = createDefaultPatchSelection();
  if (!res.ok) return base;
  const p = res.preview;
  return {
    ...base,
    createTasks: p.createTasks.some((x) => x.valid),
    editTasks: p.editTasks.some((x) => x.valid),
    deleteTasks: false,
    selectedDeleteTaskIds: [],
    rescheduleOverdue: p.rescheduleOverdue.some((x) => x.valid),
    bulkReschedule: p.bulkReschedules.some((x) => x.valid),
    planner: p.plannerDays.some((x) => x.valid),
    plannerPreset: Boolean(p.plannerPreset?.valid),
    formatNotes: p.formatNotes.some((x) => x.valid),
    createNotes: p.createNotes.some((x) => x.valid),
    manageHabits: p.manageHabits.some((x) => x.valid && x.item.op !== "delete"),
    allowHabitDeletes: false,
    selectedDeleteHabitIds: [],
    manageSrs: p.manageSrs.some((x) => x.valid && x.item.op !== "delete"),
    allowSrsDeletes: false,
    selectedDeleteTopicIds: [],
    manageCalls: p.manageCalls.some((x) => x.valid && x.item.op !== "delete"),
    allowCallDeletes: false,
    selectedDeleteCallIds: [],
    updateMotivation: Boolean(
      p.updateMotivation?.valid &&
        (p.updateMotivation.item.konkur_date ||
          p.updateMotivation.item.final_exams_date ||
          (p.updateMotivation.item.add_memories?.length ?? 0) > 0)
    ),
    allowMotivationMemoryDeletes: false,
    selectedDeleteMemoryIds: [],
    memoryUpdates: p.memoryUpdates.some((x) => x.valid),
  };
}

function summarizeRawPatchParts(rawObjs: Array<Record<string, any>>): string {
  const merged = rawObjs.length === 1 ? rawObjs[0] : mergeExternalAiPatches(rawObjs);
  const parts: string[] = [];
  if (Array.isArray(merged.create_tasks) && merged.create_tasks.length > 0) {
    parts.push(`${toPersianDigits(merged.create_tasks.length)} تسک جدید`);
  }
  if (Array.isArray(merged.edit_tasks) && merged.edit_tasks.length > 0) {
    parts.push(`${toPersianDigits(merged.edit_tasks.length)} ویرایش تسک`);
  }
  if (Array.isArray(merged.delete_tasks) && merged.delete_tasks.length > 0) {
    parts.push(`${toPersianDigits(merged.delete_tasks.length)} حذف تسک`);
  }
  if (Array.isArray(merged.update_planner) && merged.update_planner.length > 0) {
    parts.push(`${toPersianDigits(merged.update_planner.length)} روز پلنر`);
  }
  if (merged.update_planner_preset) {
    parts.push("الگوی پلنر");
  }
  if (Array.isArray(merged.create_notes) && merged.create_notes.length > 0) {
    parts.push(`${toPersianDigits(merged.create_notes.length)} نوت جدید`);
  }
  if (Array.isArray(merged.format_notes) && merged.format_notes.length > 0) {
    parts.push(`${toPersianDigits(merged.format_notes.length)} ویرایش نوت`);
  }
  if (Array.isArray(merged.manage_habits) && merged.manage_habits.length > 0) {
    parts.push(`${toPersianDigits(merged.manage_habits.length)} عادت`);
  }
  if (Array.isArray(merged.manage_srs) && merged.manage_srs.length > 0) {
    parts.push(`${toPersianDigits(merged.manage_srs.length)} مرور SRS`);
  }
  if (Array.isArray(merged.manage_calls) && merged.manage_calls.length > 0) {
    parts.push(`${toPersianDigits(merged.manage_calls.length)} تماس اجباری`);
  }
  if (merged.update_motivation) {
    parts.push("انگیزه");
  }
  if (Array.isArray(merged.memory_updates) && merged.memory_updates.length > 0) {
    parts.push(`${toPersianDigits(merged.memory_updates.length)} حافظه`);
  }
  const overdueCount = Array.isArray(merged.reschedule_overdue)
    ? merged.reschedule_overdue.length
    : merged.reschedule_overdue
      ? 1
      : 0;
  const bulkCount = Array.isArray(merged.bulk_reschedule_by_tags)
    ? merged.bulk_reschedule_by_tags.length
    : 0;
  if (overdueCount + bulkCount > 0) {
    parts.push(`${toPersianDigits(overdueCount + bulkCount)} انتقال`);
  }
  return parts.join(" · ") || "بلوک پچ";
}

export default function AiChatView() {
  const { isDark, fg, fgMuted, cardBg, cardBorder, inputBg } = useThemeStyles();

  const surfaceBg = isDark ? "#111114" : cardBg;
  const subSurfaceBg = isDark ? "rgba(255,255,255,0.025)" : "rgba(15,23,42,0.025)";

  // --- Section 1: Briefing state ---
  const [notes, setNotes] = useState<Note[]>(() => NoteStore.list());
  const [selectedNoteIds, setSelectedNoteIds] = useState<string[]>(() =>
    NoteStore.list()
      .filter((n) => n.is_pinned)
      .map((n) => n.id)
  );
  const [strictMode, setStrictMode] = useState<boolean>(() => {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(AI_STRICT_MODE_KEY) === "true";
  });
  const [showBriefingPreview, setShowBriefingPreview] = useState(false);
  const [briefingCopied, setBriefingCopied] = useState(false);
  const [briefingTick, setBriefingTick] = useState(0);
  const [extraColLabel, setExtraColLabel] = useState<string>(
    () => AppSettingsService.get().plannerExtraColumnLabel
  );

  // --- Section 1B: Monthly archive state ---
  const [selectedArchiveKey, setSelectedArchiveKey] = useState<string>("");
  const [archiveMenuOpen, setArchiveMenuOpen] = useState(false);
  const archiveMenuRef = useRef<HTMLDivElement | null>(null);
  const [archiveCopied, setArchiveCopied] = useState(false);
  const [lastArchivedMonth, setLastArchivedMonth] = useState<string>(() => {
    if (typeof localStorage === "undefined") return "";
    return localStorage.getItem(AI_LAST_ARCHIVED_MONTH_KEY) || "";
  });

  useEffect(() => {
    if (!archiveMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (archiveMenuRef.current && !archiveMenuRef.current.contains(event.target as Node)) {
        setArchiveMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setArchiveMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [archiveMenuOpen]);

  // --- Section 2: Patch parser, staging basket & preview state ---
  const [rawPatchText, setRawPatchText] = useState("");
  const [stagedParts, setStagedParts] = useState<StagedPatchPart[]>([]);
  const [parsedResult, setParsedResult] = useState<ParsedExternalPatchResult | null>(null);
  const [selection, setSelection] = useState<Required<ExternalAiPatchSelection>>(() =>
    createDefaultPatchSelection()
  );
  const [expandedFormatNoteDiffs, setExpandedFormatNoteDiffs] = useState<Record<number, boolean>>(
    {}
  );
  const [applyingPatch, setApplyingPatch] = useState(false);
  const [applyFeedback, setApplyFeedback] = useState<ApplyExternalAiPatchResult | null>(null);

  // --- Section 3: Long-term 100-line memory state ---
  const [memoryItems, setMemoryItems] = useState<AiMemoryItem[]>(() => getCachedAiMemory());
  const [loadingMemory, setLoadingMemory] = useState(false);
  const [savingMemory, setSavingMemory] = useState(false);
  const [memoryCopied, setMemoryCopied] = useState(false);

  const [isAddingMemory, setIsAddingMemory] = useState(false);
  const [newMemText, setNewMemText] = useState("");
  const [newMemCategory, setNewMemCategory] = useState<AiMemoryCategory>("insight");
  const [newMemConfidence, setNewMemConfidence] = useState(8);
  const [newMemStatus, setNewMemStatus] = useState<AiMemoryStatus>("confirmed");
  const [newMemSensitive, setNewMemSensitive] = useState(false);

  const [editingMemId, setEditingMemId] = useState<string | null>(null);
  const [editMemText, setEditMemText] = useState("");
  const [editMemCategory, setEditMemCategory] = useState<AiMemoryCategory>("insight");
  const [editMemConfidence, setEditMemConfidence] = useState(5);
  const [editMemStatus, setEditMemStatus] = useState<AiMemoryStatus>("hypothesis");
  const [editMemSensitive, setEditMemSensitive] = useState(false);

  const refreshData = useCallback(() => {
    const latestNotes = NoteStore.list();
    setNotes(latestNotes);
    setSelectedNoteIds((prev) => {
      const existing = new Set(latestNotes.map((n) => n.id));
      return prev.filter((id) => existing.has(id));
    });
    setExtraColLabel(AppSettingsService.get().plannerExtraColumnLabel);
    setBriefingTick((t) => t + 1);
  }, []);

  const loadMemory = useCallback(async () => {
    setLoadingMemory(true);
    try {
      const items = await fetchAiMemory();
      setMemoryItems(items);
    } finally {
      setLoadingMemory(false);
    }
  }, []);

  useEffect(() => {
    void loadMemory();
  }, [loadMemory]);

  useEffect(() => {
    const onMemoryUpdated = (e: Event) => {
      const detail = (e as CustomEvent<AiMemoryItem[]>).detail;
      if (Array.isArray(detail)) {
        setMemoryItems(detail);
      } else {
        setMemoryItems(getCachedAiMemory());
      }
      setBriefingTick((t) => t + 1);
    };
    const onDataChanged = () => refreshData();

    window.addEventListener(AI_MEMORY_UPDATED_EVENT, onMemoryUpdated);
    window.addEventListener(APP_SETTINGS_EVENT, onDataChanged);
    window.addEventListener("focusflow-data-changed", onDataChanged);
    window.addEventListener("focusflow-db-synced", onDataChanged);
    window.addEventListener("tasks-updated", onDataChanged);
    return () => {
      window.removeEventListener(AI_MEMORY_UPDATED_EVENT, onMemoryUpdated);
      window.removeEventListener(APP_SETTINGS_EVENT, onDataChanged);
      window.removeEventListener("focusflow-data-changed", onDataChanged);
      window.removeEventListener("focusflow-db-synced", onDataChanged);
      window.removeEventListener("tasks-updated", onDataChanged);
    };
  }, [refreshData]);

  const handleToggleStrictMode = () => {
    setStrictMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(AI_STRICT_MODE_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const toggleNoteSelection = (noteId: string) => {
    setSelectedNoteIds((prev) =>
      prev.includes(noteId) ? prev.filter((id) => id !== noteId) : [...prev, noteId]
    );
  };

  const selectPinnedNotes = () => {
    setSelectedNoteIds(notes.filter((n) => n.is_pinned).map((n) => n.id));
  };

  const selectAllNotes = () => {
    setSelectedNoteIds(notes.map((n) => n.id));
  };

  const clearSelectedNotes = () => {
    setSelectedNoteIds([]);
  };

  const briefingText = useMemo(() => {
    void briefingTick;
    void memoryItems;
    void notes;
    void extraColLabel;
    return buildExternalAiBriefing({
      selectedNoteIds,
      strictMode,
    });
  }, [selectedNoteIds, strictMode, briefingTick, memoryItems, notes, extraColLabel]);

  const habitsById = useMemo(() => {
    void briefingTick;
    void parsedResult;
    return new Map(HabitStore.list().map((h) => [h.id, h]));
  }, [briefingTick, parsedResult]);

  const briefingSizeKb = useMemo(() => {
    const bytes = new Blob([briefingText]).size;
    return Math.max(1, Math.round((bytes / 1024) * 10) / 10);
  }, [briefingText]);

  const handleCopyBriefing = async () => {
    const ok = await copyTextSafely(briefingText);
    if (ok) {
      setBriefingCopied(true);
      setTimeout(() => setBriefingCopied(false), 2500);
    }
  };

  const handleDownloadBriefing = () => {
    const blob = new Blob([briefingText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `focusflow-ai-briefing-${getGregorianToday()}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // --- Section 1B: Monthly archive memos & handlers ---
  const archiveMonths = useMemo(() => {
    void briefingTick;
    return listAvailableArchiveMonths();
  }, [briefingTick]);

  const { prevMonthKey, curMonthKey } = useMemo(() => {
    void briefingTick;
    const [curJy, curJm] = getTodayJalali();
    const prevJy = curJm === 1 ? curJy - 1 : curJy;
    const prevJm = curJm === 1 ? 12 : curJm - 1;
    return {
      prevMonthKey: `${prevJy}-${String(prevJm).padStart(2, "0")}`,
      curMonthKey: `${curJy}-${String(curJm).padStart(2, "0")}`,
    };
  }, [briefingTick]);

  useEffect(() => {
    if (archiveMonths.length === 0) {
      if (selectedArchiveKey) setSelectedArchiveKey("");
      return;
    }
    if (selectedArchiveKey && archiveMonths.some((m) => m.key === selectedArchiveKey)) {
      return;
    }
    const preferred =
      archiveMonths.find((m) => m.key === prevMonthKey) ||
      archiveMonths.find((m) => m.key === curMonthKey) ||
      archiveMonths[0];
    setSelectedArchiveKey(preferred.key);
  }, [archiveMonths, prevMonthKey, curMonthKey, selectedArchiveKey]);

  const selectedArchiveOption = useMemo(
    () => archiveMonths.find((m) => m.key === selectedArchiveKey) || null,
    [archiveMonths, selectedArchiveKey]
  );

  const monthlyArchiveText = useMemo(() => {
    void briefingTick;
    if (!selectedArchiveOption) return "";
    return buildMonthlyAiArchive(selectedArchiveOption.jy, selectedArchiveOption.jm);
  }, [selectedArchiveOption, briefingTick]);

  const archiveSizeKb = useMemo(() => {
    if (!monthlyArchiveText) return 0;
    const bytes = new Blob([monthlyArchiveText]).size;
    return Math.max(0.1, Math.round((bytes / 1024) * 10) / 10);
  }, [monthlyArchiveText]);

  const prevMonthNeedsArchive = useMemo(
    () =>
      archiveMonths.some((m) => m.key === prevMonthKey) &&
      lastArchivedMonth !== prevMonthKey,
    [archiveMonths, prevMonthKey, lastArchivedMonth]
  );

  const lastArchivedMonthLabel = useMemo(() => {
    if (!lastArchivedMonth) return "";
    const found = archiveMonths.find((m) => m.key === lastArchivedMonth);
    if (found) return found.label;
    const [yStr, mStr] = lastArchivedMonth.split("-");
    const jy = Number(yStr);
    const jm = Number(mStr);
    if (jy && jm >= 1 && jm <= 12) {
      return `${MONTH_NAMES[jm - 1]} ${toPersianDigits(jy)}`;
    }
    return lastArchivedMonth;
  }, [lastArchivedMonth, archiveMonths]);

  const markMonthArchived = (monthKey: string) => {
    setLastArchivedMonth(monthKey);
    try {
      localStorage.setItem(AI_LAST_ARCHIVED_MONTH_KEY, monthKey);
    } catch {
      // ignore storage errors
    }
  };

  const handleCopyMonthlyArchive = async () => {
    if (!monthlyArchiveText || !selectedArchiveOption) return;
    const ok = await copyTextSafely(monthlyArchiveText);
    if (ok) {
      markMonthArchived(selectedArchiveOption.key);
      setArchiveCopied(true);
      setTimeout(() => setArchiveCopied(false), 2500);
    }
  };

  const handleDownloadMonthlyArchive = () => {
    if (!monthlyArchiveText || !selectedArchiveOption) return;
    const blob = new Blob([monthlyArchiveText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `focusflow-archive-${selectedArchiveOption.key}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    markMonthArchived(selectedArchiveOption.key);
  };

  // --- Section 2 handlers ---
  const applyStagedPartsPreview = (parts: StagedPatchPart[]) => {
    if (parts.length === 0) {
      setParsedResult(null);
      setSelection(createDefaultPatchSelection());
      setExpandedFormatNoteDiffs({});
      return;
    }
    const allRawObjs = parts.flatMap((p) => p.rawObjs);
    const mergedObj = allRawObjs.length === 1 ? allRawObjs[0] : mergeExternalAiPatches(allRawObjs);
    const res = parseExternalAiPatchFromObject(mergedObj);
    setParsedResult(res);
    setSelection(buildSelectionForPreview(res));
    setExpandedFormatNoteDiffs({});
  };

  const handleStagePatch = () => {
    setApplyFeedback(null);
    const check = parseExternalAiPatch(rawPatchText);
    if (!check.ok) {
      setParsedResult(check);
      return;
    }
    const candidates = extractAllPatchJsonCandidates(rawPatchText);
    if (candidates.length === 0) {
      setParsedResult(check);
      return;
    }
    const newPart: StagedPatchPart = {
      id: `stage_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      rawObjs: candidates,
      summary: check.patch?.summary,
      countsLabel: summarizeRawPatchParts(candidates),
    };
    const nextParts = [...stagedParts, newPart];
    setStagedParts(nextParts);
    setRawPatchText("");
    applyStagedPartsPreview(nextParts);
  };

  const handleRemoveStagedPart = (partId: string) => {
    const nextParts = stagedParts.filter((p) => p.id !== partId);
    setStagedParts(nextParts);
    applyStagedPartsPreview(nextParts);
  };

  const handleClearStagedParts = () => {
    setStagedParts([]);
    if (rawPatchText.trim()) {
      const res = parseExternalAiPatch(rawPatchText);
      setParsedResult(res);
      setSelection(buildSelectionForPreview(res));
      setExpandedFormatNoteDiffs({});
    } else {
      setParsedResult(null);
      setSelection(createDefaultPatchSelection());
      setExpandedFormatNoteDiffs({});
    }
  };

  const handleParsePatch = () => {
    setApplyFeedback(null);
    if (stagedParts.length > 0) {
      if (rawPatchText.trim()) {
        const check = parseExternalAiPatch(rawPatchText);
        if (!check.ok) {
          setParsedResult(check);
          return;
        }
        const candidates = extractAllPatchJsonCandidates(rawPatchText);
        if (candidates.length > 0) {
          const newPart: StagedPatchPart = {
            id: `stage_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            rawObjs: candidates,
            summary: check.patch?.summary,
            countsLabel: summarizeRawPatchParts(candidates),
          };
          const nextParts = [...stagedParts, newPart];
          setStagedParts(nextParts);
          setRawPatchText("");
          applyStagedPartsPreview(nextParts);
          return;
        }
      }
      applyStagedPartsPreview(stagedParts);
      return;
    }

    const res = parseExternalAiPatch(rawPatchText);
    setParsedResult(res);
    setSelection(buildSelectionForPreview(res));
    setExpandedFormatNoteDiffs({});
  };

  const handleCancelPatch = () => {
    setParsedResult(null);
    setStagedParts([]);
    setRawPatchText("");
    setApplyFeedback(null);
    setSelection(createDefaultPatchSelection());
    setExpandedFormatNoteDiffs({});
  };

  const hasAnySelectedPatchSection = useMemo(() => {
    if (!parsedResult?.ok) return false;
    const p = parsedResult.preview;
    const hasHabitEdit = p.manageHabits.some((x) => x.valid && x.item.op !== "delete");
    const hasHabitDelete =
      selection.allowHabitDeletes &&
      p.manageHabits.some(
        (x) =>
          x.valid &&
          x.item.op === "delete" &&
          !x.isSystemProtected &&
          Boolean(x.item.habitId && selection.selectedDeleteHabitIds.includes(x.item.habitId))
      );
    const hasSrsEdit = p.manageSrs.some((x) => x.valid && x.item.op !== "delete");
    const hasSrsDelete =
      selection.allowSrsDeletes &&
      p.manageSrs.some(
        (x) =>
          x.valid &&
          x.item.op === "delete" &&
          Boolean(x.item.topicId && selection.selectedDeleteTopicIds.includes(x.item.topicId))
      );
    const hasCallEdit = p.manageCalls.some((x) => x.valid && x.item.op !== "delete");
    const hasCallDelete =
      selection.allowCallDeletes &&
      p.manageCalls.some(
        (x) =>
          x.valid &&
          x.item.op === "delete" &&
          Boolean(x.item.callId && selection.selectedDeleteCallIds.includes(x.item.callId))
      );
    const hasMotEdit = Boolean(
      p.updateMotivation?.valid &&
        (p.updateMotivation.item.konkur_date ||
          p.updateMotivation.item.final_exams_date ||
          (p.updateMotivation.item.add_memories?.length ?? 0) > 0)
    );
    const hasMotDelete =
      selection.allowMotivationMemoryDeletes &&
      Boolean(
        p.updateMotivation?.deleteMemoriesInfo.some(
          (m) => m.found && selection.selectedDeleteMemoryIds.includes(m.id)
        )
      );

    return (
      (selection.createTasks && p.createTasks.some((x) => x.valid)) ||
      (selection.editTasks && p.editTasks.some((x) => x.valid)) ||
      (selection.deleteTasks &&
        p.deleteTasks.some(
          (x) => x.valid && selection.selectedDeleteTaskIds.includes(x.item.taskId)
        )) ||
      (selection.rescheduleOverdue && p.rescheduleOverdue.some((x) => x.valid)) ||
      (selection.bulkReschedule && p.bulkReschedules.some((x) => x.valid)) ||
      (selection.planner && p.plannerDays.some((x) => x.valid)) ||
      (selection.plannerPreset && Boolean(p.plannerPreset?.valid)) ||
      (selection.formatNotes && p.formatNotes.some((x) => x.valid)) ||
      (selection.createNotes && p.createNotes.some((x) => x.valid)) ||
      (selection.manageHabits && hasHabitEdit) ||
      hasHabitDelete ||
      (selection.manageSrs && hasSrsEdit) ||
      hasSrsDelete ||
      (selection.manageCalls && hasCallEdit) ||
      hasCallDelete ||
      (selection.updateMotivation && hasMotEdit) ||
      hasMotDelete ||
      (selection.memoryUpdates && p.memoryUpdates.some((x) => x.valid))
    );
  }, [parsedResult, selection]);

  const handleApplyPatch = async () => {
    if (!parsedResult?.ok || !parsedResult.patch || applyingPatch || !hasAnySelectedPatchSection) {
      return;
    }
    setApplyingPatch(true);
    try {
      const result = await applyExternalAiPatch(parsedResult.patch, selection);
      setApplyFeedback(result);
      setParsedResult(null);
      setStagedParts([]);
      setRawPatchText("");
      setSelection(createDefaultPatchSelection());
      setExpandedFormatNoteDiffs({});
      refreshData();
      setMemoryItems(getCachedAiMemory());
    } finally {
      setApplyingPatch(false);
    }
  };

  // --- Section 3 handlers ---
  const handleCopyMemoryForOtherAi = async () => {
    const formatted = formatMemoryForExternalAi(memoryItems);
    const ok = await copyTextSafely(formatted);
    if (ok) {
      setMemoryCopied(true);
      setTimeout(() => setMemoryCopied(false), 2500);
    }
  };

  const handleAddManualMemory = async () => {
    const text = newMemText.trim();
    if (!text || savingMemory) return;
    setSavingMemory(true);
    try {
      const nextItem: AiMemoryItem = {
        id: `mem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        category: newMemCategory,
        date: todayShamsiShort(),
        text,
        confidence: clampConfidence(newMemConfidence, 8),
        status: newMemStatus,
        ...(newMemSensitive ? { sensitive: true } : {}),
        updatedAt: Date.now(),
      };
      const updated = await saveAiMemory([nextItem, ...memoryItems].slice(0, MAX_AI_MEMORY_ITEMS));
      setMemoryItems(updated);
      setNewMemText("");
      setNewMemSensitive(false);
      setIsAddingMemory(false);
    } finally {
      setSavingMemory(false);
    }
  };

  const handleConfirmMemoryItem = async (id: string) => {
    if (savingMemory) return;
    setSavingMemory(true);
    try {
      const next = memoryItems.map((item) =>
        item.id === id
          ? {
              ...item,
              status: "confirmed" as AiMemoryStatus,
              confidence: 10,
              updatedAt: Date.now(),
            }
          : item
      );
      const updated = await saveAiMemory(next);
      setMemoryItems(updated);
    } finally {
      setSavingMemory(false);
    }
  };

  const startEditMemoryItem = (item: AiMemoryItem) => {
    setEditingMemId(item.id);
    setEditMemText(item.text);
    setEditMemCategory(item.category);
    setEditMemConfidence(item.confidence);
    setEditMemStatus(item.status);
    setEditMemSensitive(Boolean(item.sensitive));
  };

  const handleSaveEditedMemory = async () => {
    if (!editingMemId || !editMemText.trim() || savingMemory) return;
    setSavingMemory(true);
    try {
      const next = memoryItems.map((item) => {
        if (item.id !== editingMemId) return item;
        const nextObj: AiMemoryItem = {
          ...item,
          text: editMemText.trim(),
          category: editMemCategory,
          confidence: clampConfidence(editMemConfidence, item.confidence),
          status: editMemStatus,
          updatedAt: Date.now(),
        };
        if (editMemSensitive) {
          nextObj.sensitive = true;
        } else {
          delete nextObj.sensitive;
        }
        return nextObj;
      });
      const updated = await saveAiMemory(next);
      setMemoryItems(updated);
      setEditingMemId(null);
    } finally {
      setSavingMemory(false);
    }
  };

  const handleDeleteMemoryItem = async (id: string) => {
    if (savingMemory) return;
    setSavingMemory(true);
    try {
      const next = memoryItems.filter((item) => item.id !== id);
      const updated = await saveAiMemory(next);
      setMemoryItems(updated);
      if (editingMemId === id) setEditingMemId(null);
    } finally {
      setSavingMemory(false);
    }
  };

  return (
    <div dir="rtl" className="space-y-5 pb-10">
      <h1 className="sr-only">تحلیل و پچ AI Studio</h1>

      {/* ================================================================= */}
      {/* بخش ۱: خروجی تحلیلی سه‌مقیاسه برای Google AI Studio              */}
      {/* ================================================================= */}
      <section
        className="rounded-2xl border p-4 sm:p-5 space-y-4"
        style={{ backgroundColor: surfaceBg, borderColor: cardBorder }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-base font-bold flex items-center gap-2" style={{ color: fg }}>
              <FileSpreadsheet className="h-4.5 w-4.5 text-indigo-400 shrink-0" />
              <span>خروجی تحلیلی برای AI Studio</span>
            </h2>
            <p className="text-xs leading-relaxed" style={{ color: fgMuted }}>
              کارنامه رفتاری ۳۰ روز اخیر، ماتریس ماه جاری عادت‌ها، همه تسک‌های باز و زمان ساب‌تسک‌ها، پلنر ۳ روزه و الگوی فعال، یادداشت‌ها و حافظه ۱۰۰ خطی را با قرارداد پچ نسخه ۲ تولید می‌کند.
            </p>
          </div>

          <div
            className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-mono tabular-nums shrink-0"
            style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder, color: fgMuted }}
          >
            <span>حجم بریف:</span>
            <span className="font-bold" style={{ color: fg }}>
              ~{toPersianDigits(briefingSizeKb)} کیلوبایت
            </span>
          </div>
        </div>

        {/* Strict advisor mode switch */}
        <div
          className="rounded-xl border p-3 flex flex-wrap items-center justify-between gap-3"
          style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
        >
          <div className="space-y-0.5">
            <div className="text-xs font-bold flex items-center gap-1.5" style={{ color: fg }}>
              <ShieldAlert className="h-3.5 w-3.5 text-amber-400 shrink-0" />
              <span>حالت مشاور سخت‌گیر</span>
            </div>
            <p className="text-[11px]" style={{ color: fgMuted }}>
              در حالت سخت‌گیر، هوش مصنوعی به بهانه‌ها، قول‌های عمل‌نشده و تعویق‌ها بدون تعارف استناد می‌کند.
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={strictMode}
            onClick={handleToggleStrictMode}
            className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
              strictMode
                ? "bg-amber-500/15 border-amber-500/45 text-amber-400"
                : "hover:bg-white/5"
            }`}
            style={strictMode ? undefined : { borderColor: cardBorder, color: fgMuted }}
          >
            <span
              className={`h-2 w-2 rounded-full ${strictMode ? "bg-amber-400" : "bg-zinc-500"}`}
            />
            <span>{strictMode ? "فعال" : "خاموش"}</span>
          </button>
        </div>

        {/* Note selection checklist */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold flex items-center gap-1.5" style={{ color: fg }}>
              <Notebook className="h-3.5 w-3.5 text-indigo-400" />
              <span>
                انتخاب یادداشت‌ها برای ارسال ({toPersianDigits(selectedNoteIds.length)} از{" "}
                {toPersianDigits(notes.length)})
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={selectPinnedNotes}
                className="rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors hover:bg-white/5 cursor-pointer"
                style={{ borderColor: cardBorder, color: fgMuted }}
              >
                فقط پین‌شده‌ها
              </button>
              <button
                type="button"
                onClick={selectAllNotes}
                className="rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors hover:bg-white/5 cursor-pointer"
                style={{ borderColor: cardBorder, color: fgMuted }}
              >
                همه
              </button>
              <button
                type="button"
                onClick={clearSelectedNotes}
                className="rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors hover:bg-white/5 cursor-pointer"
                style={{ borderColor: cardBorder, color: fgMuted }}
              >
                هیچکدام
              </button>
            </div>
          </div>

          {notes.length === 0 ? (
            <div
              className="rounded-xl border px-3 py-2.5 text-xs"
              style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder, color: fgMuted }}
            >
              هنوز یادداشتی ثبت نشده است.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-48 overflow-y-auto pr-0.5">
              {notes.map((note) => {
                const checked = selectedNoteIds.includes(note.id);
                const charLen = (note.content || "").length;
                return (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => toggleNoteSelection(note.id)}
                    className={`rounded-xl border p-2.5 text-right transition-colors cursor-pointer flex items-start gap-2 ${
                      checked ? "bg-indigo-500/10 border-indigo-500/45" : "hover:bg-white/5"
                    }`}
                    style={
                      checked
                        ? undefined
                        : { backgroundColor: subSurfaceBg, borderColor: cardBorder }
                    }
                  >
                    <span
                      className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        checked
                          ? "bg-indigo-600 border-indigo-600 text-white"
                          : "border-zinc-500/50"
                      }`}
                    >
                      {checked && <Check className="h-3 w-3 stroke-[3]" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {note.is_pinned && (
                          <Pin className="h-3 w-3 text-amber-400 fill-amber-400 shrink-0" />
                        )}
                        <span className="text-xs font-semibold truncate" style={{ color: fg }}>
                          {note.title || "بدون عنوان"}
                        </span>
                      </div>
                      <div
                        className="text-[10px] font-mono tabular-nums mt-0.5"
                        style={{ color: fgMuted }}
                      >
                        {toPersianDigits(charLen)} کاراکتر
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => void handleCopyBriefing()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs font-bold text-white transition-colors cursor-pointer"
          >
            {briefingCopied ? (
              <Check className="h-3.5 w-3.5" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            <span>{briefingCopied ? "بریف کپی شد" : "کپی کامل بریف"}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadBriefing}
            className="inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors hover:bg-white/5 cursor-pointer"
            style={{ borderColor: cardBorder, color: fg }}
          >
            <Download className="h-3.5 w-3.5 text-indigo-400" />
            <span>دانلود فایل .txt</span>
          </button>

          <button
            type="button"
            onClick={() => setShowBriefingPreview((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition-colors hover:bg-white/5 cursor-pointer mr-auto"
            style={{ borderColor: cardBorder, color: fgMuted }}
          >
            {showBriefingPreview ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
            <span>{showBriefingPreview ? "بستن پیش‌نمایش متن" : "مشاهده متن بریف"}</span>
          </button>
        </div>

        {showBriefingPreview && (
          <pre
            dir="rtl"
            className="rounded-xl border p-3.5 text-[11px] leading-relaxed whitespace-pre-wrap break-words max-h-72 overflow-y-auto font-sans"
            style={{ backgroundColor: inputBg, borderColor: cardBorder, color: fgMuted }}
          >
            {briefingText}
          </pre>
        )}

        {/* Monthly Archive Subsection */}
        <div
          className="rounded-xl border p-3.5 space-y-2.5"
          style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold flex items-center gap-1.5" style={{ color: fg }}>
              <Archive className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
              <span>آرشیو گزارش ماهانه (برای ارسال دستی همراه بریف)</span>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              {prevMonthNeedsArchive && (
                <span className="px-2 py-0.5 rounded-md border border-amber-500/35 bg-amber-500/10 text-amber-400 font-semibold">
                  ماه قبل آرشیو نشده
                </span>
              )}
              {lastArchivedMonthLabel && (
                <span style={{ color: fgMuted }}>
                  آخرین آرشیو: <span style={{ color: fg }}>{lastArchivedMonthLabel}</span>
                </span>
              )}
            </div>
          </div>

          {archiveMonths.length === 0 ? (
            <p className="text-[11px]" style={{ color: fgMuted }}>
              هنوز داده فعالی برای ساخت آرشیو ماهانه ثبت نشده است.
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <div ref={archiveMenuRef} className="relative">
                <button
                  type="button"
                  aria-label="انتخاب ماه شمسی برای آرشیو"
                  aria-haspopup="listbox"
                  aria-expanded={archiveMenuOpen}
                  onClick={() => setArchiveMenuOpen((prev) => !prev)}
                  className="inline-flex items-center justify-between gap-3 min-w-[13.5rem] rounded-xl border px-3 py-1.5 text-xs font-semibold outline-none transition-all duration-150 focus-visible:ring-2 focus-visible:ring-indigo-500/40 cursor-pointer"
                  style={{
                    backgroundColor: isDark ? "#17171b" : "#ffffff",
                    borderColor: archiveMenuOpen ? "rgba(99, 102, 241, 0.55)" : cardBorder,
                    color: fg,
                  }}
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <Calendar className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                    <span className="truncate">
                      {selectedArchiveOption ? selectedArchiveOption.label : "انتخاب ماه..."}
                    </span>
                    {selectedArchiveOption && (
                      <span
                        className="text-[11px] font-mono tabular-nums font-normal shrink-0"
                        style={{ color: fgMuted }}
                      >
                        ({toPersianDigits(selectedArchiveOption.activeDays)} روز فعال)
                      </span>
                    )}
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${
                      archiveMenuOpen ? "rotate-180 text-indigo-400" : ""
                    }`}
                    style={archiveMenuOpen ? undefined : { color: fgMuted }}
                  />
                </button>

                {archiveMenuOpen && (
                  <div
                    role="listbox"
                    aria-label="فهرست ماه‌های شمسی برای آرشیو"
                    className="absolute right-0 top-[calc(100%+0.375rem)] z-40 min-w-full w-64 max-w-[calc(100vw-2.5rem)] rounded-xl border p-1.5 max-h-64 overflow-y-auto space-y-0.5"
                    style={{
                      backgroundColor: isDark ? "#131317" : "#ffffff",
                      borderColor: isDark ? "rgba(255,255,255,0.12)" : "rgba(15,23,42,0.12)",
                      boxShadow: isDark
                        ? "0 14px 34px -8px rgba(0, 0, 0, 0.78), 0 0 0 1px rgba(255,255,255,0.03)"
                        : "0 12px 30px -8px rgba(15, 23, 42, 0.16)",
                    }}
                  >
                    {archiveMonths.map((m) => {
                      const isSelected = m.key === selectedArchiveKey;
                      return (
                        <button
                          key={m.key}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onClick={() => {
                            setSelectedArchiveKey(m.key);
                            setArchiveMenuOpen(false);
                          }}
                          className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-right text-xs transition-colors duration-150 cursor-pointer ${
                            isSelected
                              ? isDark
                                ? "bg-indigo-500/15 text-indigo-300 font-semibold"
                                : "bg-indigo-50 text-indigo-700 font-semibold"
                              : isDark
                                ? "hover:bg-white/[0.06]"
                                : "hover:bg-slate-100"
                          }`}
                          style={isSelected ? undefined : { color: fg }}
                        >
                          <span className="truncate">{m.label}</span>
                          <span className="inline-flex items-center gap-2 shrink-0">
                            <span
                              className="text-[11px] font-mono tabular-nums font-normal"
                              style={{ color: isSelected ? undefined : fgMuted }}
                            >
                              {toPersianDigits(m.activeDays)} روز فعال
                            </span>
                            <span className="flex h-4 w-4 items-center justify-center">
                              {isSelected && <Check className="h-3.5 w-3.5 text-indigo-400" />}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {selectedArchiveOption && (
                <span
                  className="text-[11px] font-mono tabular-nums px-2 py-1 rounded-lg border"
                  style={{ borderColor: cardBorder, color: fgMuted }}
                >
                  {toPersianDigits(selectedArchiveOption.activeDays)} روز فعال · ~
                  {toPersianDigits(archiveSizeKb)} کیلوبایت
                </span>
              )}

              <div className="flex flex-wrap items-center gap-2 mr-auto">
                <button
                  type="button"
                  onClick={handleDownloadMonthlyArchive}
                  disabled={!selectedArchiveOption}
                  className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-white/5 cursor-pointer disabled:opacity-40"
                  style={{ borderColor: cardBorder, color: fg }}
                >
                  <Download className="h-3.5 w-3.5 text-indigo-400" />
                  <span>دانلود آرشیو ماه (.txt)</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleCopyMonthlyArchive()}
                  disabled={!selectedArchiveOption}
                  className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-white/5 cursor-pointer disabled:opacity-40"
                  style={{ borderColor: cardBorder, color: fg }}
                >
                  {archiveCopied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 text-indigo-400" />
                  )}
                  <span>{archiveCopied ? "آرشیو کپی شد" : "کپی آرشیو"}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* ================================================================= */}
      {/* بخش ۲: اعمال پچ خروجی AI Studio (با پیش‌نمایش قبل از تایید)     */}
      {/* ================================================================= */}
      <section
        className="rounded-2xl border p-4 sm:p-5 space-y-4"
        style={{ backgroundColor: surfaceBg, borderColor: cardBorder }}
      >
        <div className="space-y-1">
          <h2 className="text-base font-bold flex items-center gap-2" style={{ color: fg }}>
            <FileJson className="h-4.5 w-4.5 text-emerald-400 shrink-0" />
            <span>اعمال پچ خروجی AI Studio (با پیش‌نمایش قبل از تایید)</span>
          </h2>
          <p className="text-xs leading-relaxed" style={{ color: fgMuted }}>
            خروجی JSON دریافتی (یکجا یا چندبخشی پشت‌سرهم) از Google AI Studio را اینجا پیست کنید یا هر بخش را به سبد پچ اضافه کنید تا قبل از اعمال بررسی شود.
          </p>
        </div>

        {applyFeedback && (
          <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs space-y-1.5">
            <div className="font-bold text-emerald-400 flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>پچ با موفقیت روی برنامه اعمال شد</span>
            </div>
            <div className="text-emerald-300/90 flex flex-wrap gap-x-4 gap-y-1 text-[11px] tabular-nums">
              {applyFeedback.tasksCreated > 0 && (
                <span>تسک جدید: {toPersianDigits(applyFeedback.tasksCreated)}</span>
              )}
              <span>ویرایش تسک: {toPersianDigits(applyFeedback.tasksEdited)}</span>
              {applyFeedback.tasksDeleted > 0 && (
                <span>حذف تسک: {toPersianDigits(applyFeedback.tasksDeleted)}</span>
              )}
              <span>انتقال تسک: {toPersianDigits(applyFeedback.tasksRescheduled)}</span>
              <span>پارت‌های پلنر: {toPersianDigits(applyFeedback.plannerSlotsUpdated)}</span>
              {applyFeedback.plannerPresetUpdated && <span>الگوی پلنر: به‌روزرسانی شد</span>}
              {applyFeedback.notesCreated > 0 && (
                <span>یادداشت جدید: {toPersianDigits(applyFeedback.notesCreated)}</span>
              )}
              <span>مرتب‌سازی یادداشت: {toPersianDigits(applyFeedback.notesFormatted)}</span>
              {applyFeedback.habitsChanged > 0 && (
                <span>تغییر عادت: {toPersianDigits(applyFeedback.habitsChanged)}</span>
              )}
              {applyFeedback.srsChanged > 0 && (
                <span>تغییر SRS: {toPersianDigits(applyFeedback.srsChanged)}</span>
              )}
              {applyFeedback.callsChanged > 0 && (
                <span>تغییر تماس اجباری: {toPersianDigits(applyFeedback.callsChanged)}</span>
              )}
              {applyFeedback.motivationUpdated && <span>انگیزه/روزشمار: به‌روزرسانی شد</span>}
              <span>تغییرات حافظه: {toPersianDigits(applyFeedback.memoryChangesCount)}</span>
            </div>
            {applyFeedback.warnings.length > 0 && (
              <ul className="text-amber-300 text-[11px] list-disc pr-4 pt-1 space-y-0.5">
                {applyFeedback.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <textarea
          dir="ltr"
          value={rawPatchText}
          onChange={(e) => {
            setRawPatchText(e.target.value);
            if (applyFeedback) setApplyFeedback(null);
          }}
          placeholder={`{\n  "format": "focusflow_patch_v2",\n  "summary": "...",\n  "create_tasks": [],\n  "edit_tasks": [],\n  "update_planner": []\n}`}
          rows={6}
          className="w-full rounded-xl border p-3 text-xs font-mono leading-relaxed outline-none focus:ring-2 focus:ring-indigo-500/50 resize-y"
          style={{ backgroundColor: inputBg, borderColor: cardBorder, color: fg }}
        />

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleParsePatch}
            disabled={!rawPatchText.trim() && stagedParts.length === 0}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs font-bold text-white transition-colors disabled:opacity-40 cursor-pointer"
          >
            <ListChecks className="h-3.5 w-3.5" />
            <span>بررسی و نمایش پیش‌نمایش</span>
          </button>

          <button
            type="button"
            onClick={handleStagePatch}
            disabled={!rawPatchText.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors hover:bg-white/5 disabled:opacity-40 cursor-pointer"
            style={{ borderColor: cardBorder, color: fg }}
          >
            <PackagePlus className="h-3.5 w-3.5 text-indigo-400" />
            <span>افزودن به سبد پچ</span>
          </button>

          {(rawPatchText.trim() || parsedResult || stagedParts.length > 0) && (
            <button
              type="button"
              onClick={handleCancelPatch}
              className="inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors hover:bg-white/5 cursor-pointer mr-auto"
              style={{ borderColor: cardBorder, color: fgMuted }}
            >
              <X className="h-3.5 w-3.5" />
              <span>پاک کردن</span>
            </button>
          )}
        </div>

        {/* Staging Queue Basket Bar */}
        {stagedParts.length > 0 && (
          <div
            className="rounded-xl border p-3 space-y-2"
            style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold flex items-center gap-1.5" style={{ color: fg }}>
                <Layers className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                <span>
                  سبد پچ چندبخشی ({toPersianDigits(stagedParts.length)} بخش ادغام‌شده)
                </span>
              </div>
              <button
                type="button"
                onClick={handleClearStagedParts}
                className="text-[11px] font-medium px-2 py-1 rounded-lg border hover:bg-rose-500/10 hover:text-rose-400 transition-colors cursor-pointer"
                style={{ borderColor: cardBorder, color: fgMuted }}
              >
                پاک کردن سبد
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              {stagedParts.map((part, pIdx) => (
                <div
                  key={part.id}
                  className="inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px]"
                  style={{ backgroundColor: surfaceBg, borderColor: cardBorder, color: fg }}
                >
                  <span className="font-bold text-indigo-400 tabular-nums">
                    بخش {toPersianDigits(pIdx + 1)}:
                  </span>
                  <span style={{ color: fgMuted }}>{part.countsLabel}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveStagedPart(part.id)}
                    aria-label={`حذف بخش ${pIdx + 1}`}
                    className="inline-flex items-center justify-center h-4 w-4 rounded hover:bg-rose-500/15 hover:text-rose-400 transition-colors cursor-pointer"
                    style={{ color: fgMuted }}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {parsedResult && !parsedResult.ok && (
          <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-400 flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{parsedResult.error}</span>
          </div>
        )}

        {parsedResult?.ok && parsedResult.warnings.length > 0 && (
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-300 space-y-1">
            <div className="font-bold flex items-center gap-1.5">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>هشدارهای اعتبارسنجی</span>
            </div>
            <ul className="list-disc pr-4 space-y-0.5 text-[11px]">
              {parsedResult.warnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Rich Visual Preview */}
        {parsedResult?.ok && parsedResult.patch && (
          <div className="space-y-4 pt-2 border-t" style={{ borderColor: cardBorder }}>
            {parsedResult.patch.summary && (
              <div
                className="rounded-xl border p-3 text-xs leading-relaxed"
                style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder, color: fg }}
              >
                <span className="font-bold text-indigo-400">خلاصه پچ: </span>
                <span>{parsedResult.patch.summary}</span>
              </div>
            )}

            {/* 2.0. create_tasks (v2) */}
            {parsedResult.preview.createTasks.length > 0 && (
              <div
                className="rounded-xl border p-3.5 space-y-3"
                style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
              >
                <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                  <span className="flex items-center gap-2 text-xs font-bold" style={{ color: fg }}>
                    <input
                      type="checkbox"
                      checked={selection.createTasks}
                      onChange={(e) =>
                        setSelection((s) => ({ ...s, createTasks: e.target.checked }))
                      }
                      className="accent-indigo-600 h-4 w-4 rounded cursor-pointer"
                    />
                    <span>
                      ساخت تسک‌های جدید ({toPersianDigits(parsedResult.preview.createTasks.length)} مورد)
                    </span>
                  </span>
                </label>

                <div className="space-y-2">
                  {parsedResult.preview.createTasks.map((entry, idx) => {
                    const pri = entry.item.priority || "medium";
                    const priMeta = PRIORITY_META[pri];
                    return (
                      <div
                        key={`create-task-${idx}`}
                        className="rounded-xl border p-3 space-y-2"
                        style={{
                          backgroundColor: surfaceBg,
                          borderColor: entry.valid ? cardBorder : "rgba(244, 63, 94, 0.4)",
                        }}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: priMeta.color }}
                            />
                            <span className="text-xs font-bold" style={{ color: fg }}>
                              {entry.item.title || entry.previewLabel}
                            </span>
                            {entry.item.client_ref && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-indigo-500/35 bg-indigo-500/10 text-indigo-400 text-[10px] font-mono">
                                <Link2 className="h-2.5 w-2.5" />
                                <span>@ref:{entry.item.client_ref}</span>
                              </span>
                            )}
                          </div>

                          <span
                            className="px-2 py-0.5 rounded-md border text-[10px] font-bold shrink-0"
                            style={{
                              color: priMeta.color,
                              backgroundColor: priMeta.bg,
                              borderColor: priMeta.border,
                            }}
                          >
                            {priMeta.label}
                          </span>
                        </div>

                        {!entry.valid && entry.warning && (
                          <div className="text-[11px] text-rose-400">{entry.warning}</div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          {entry.item.scheduled_date && (
                            <span
                              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border font-mono tabular-nums"
                              style={{ borderColor: cardBorder, color: fg }}
                            >
                              <Calendar className="h-3 w-3 text-indigo-400" />
                              <span>{formatDateMoveLabel(entry.item.scheduled_date)}</span>
                            </span>
                          )}

                          {entry.resolvedActivityName && (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px]"
                              style={{ borderColor: cardBorder, color: fg }}
                            >
                              <span>فعالیت: {entry.resolvedActivityName}</span>
                            </span>
                          )}

                          {entry.cleanTags.map((tg) => (
                            <span
                              key={tg}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px]"
                              style={{ borderColor: cardBorder, color: fgMuted }}
                            >
                              <Tag className="h-2.5 w-2.5" />
                              <span>#{tg}</span>
                            </span>
                          ))}
                        </div>

                        {entry.parsedSubtasks && entry.parsedSubtasks.length > 0 && (
                          <div
                            className="rounded-lg border p-2 space-y-1 text-[11px]"
                            style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
                          >
                            <div className="font-semibold text-[10px]" style={{ color: fgMuted }}>
                              سابتسک‌ها ({toPersianDigits(entry.parsedSubtasks.length)}):
                            </div>
                            {entry.parsedSubtasks.map((st, sIdx) => (
                              <div key={sIdx} className="flex items-center gap-1.5">
                                <span style={{ color: st.isChecked ? "#10b981" : fgMuted }}>
                                  {st.isChecked ? "☑" : "☐"}
                                </span>
                                <span
                                  className={st.isChecked ? "line-through opacity-60" : ""}
                                  style={{ color: fg }}
                                >
                                  {st.text}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 2A. edit_tasks */}
            {parsedResult.preview.editTasks.length > 0 && (
              <div
                className="rounded-xl border p-3.5 space-y-3"
                style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
              >
                <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                  <span className="flex items-center gap-2 text-xs font-bold" style={{ color: fg }}>
                    <input
                      type="checkbox"
                      checked={selection.editTasks}
                      onChange={(e) =>
                        setSelection((s) => ({ ...s, editTasks: e.target.checked }))
                      }
                      className="accent-indigo-600 h-4 w-4 rounded cursor-pointer"
                    />
                    <span>
                      ویرایش تسک‌ها ({toPersianDigits(parsedResult.preview.editTasks.length)} مورد)
                    </span>
                  </span>
                </label>

                <div className="space-y-2">
                  {parsedResult.preview.editTasks.map((entry, idx) => {
                    const pri = entry.item.priority || entry.existingPriority || "medium";
                    const priMeta = PRIORITY_META[pri];
                    const tags = entry.existingTags || [];
                    const oldDate = entry.existingDate || "";
                    const newDate = entry.item.scheduled_date;
                    return (
                      <div
                        key={`${entry.item.taskId}-${idx}`}
                        className="rounded-xl border p-3 space-y-2"
                        style={{
                          backgroundColor: surfaceBg,
                          borderColor: entry.valid ? cardBorder : "rgba(244, 63, 94, 0.4)",
                        }}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: priMeta.color }}
                            />
                            <span className="text-xs font-bold" style={{ color: fg }}>
                              {entry.item.title || entry.existingTitle || entry.previewLabel}
                            </span>
                            {entry.item.title &&
                              entry.existingTitle &&
                              entry.item.title !== entry.existingTitle && (
                                <span className="text-[11px] line-through opacity-55" style={{ color: fgMuted }}>
                                  ({entry.existingTitle})
                                </span>
                              )}
                          </div>

                          <span
                            className="px-2 py-0.5 rounded-md border text-[10px] font-bold shrink-0"
                            style={{
                              color: priMeta.color,
                              backgroundColor: priMeta.bg,
                              borderColor: priMeta.border,
                            }}
                          >
                            {priMeta.label}
                          </span>
                        </div>

                        {!entry.valid && entry.warning && (
                          <div className="text-[11px] text-rose-400">{entry.warning}</div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          {newDate && (
                            <span
                              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border font-mono tabular-nums"
                              style={{ borderColor: cardBorder, color: fg }}
                            >
                              <Calendar className="h-3 w-3 text-indigo-400" />
                              <span style={{ color: fgMuted }}>{formatDateMoveLabel(oldDate)}</span>
                              <ArrowLeft className="h-3 w-3 text-indigo-400" />
                              <span className="font-bold text-indigo-400">
                                {formatDateMoveLabel(newDate)}
                              </span>
                            </span>
                          )}

                          {tags.map((tg) => (
                            <span
                              key={tg}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px]"
                              style={{ borderColor: cardBorder, color: fgMuted }}
                            >
                              <Tag className="h-2.5 w-2.5" />
                              <span>#{tg}</span>
                            </span>
                          ))}
                        </div>

                        {entry.parsedSubtasks && entry.parsedSubtasks.length > 0 && (
                          <div
                            className="rounded-lg border p-2 space-y-1 text-[11px]"
                            style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
                          >
                            <div className="font-semibold text-[10px]" style={{ color: fgMuted }}>
                              سابتسک‌ها ({toPersianDigits(entry.parsedSubtasks.length)}):
                            </div>
                            {entry.parsedSubtasks.map((st, sIdx) => (
                              <div key={sIdx} className="flex items-center gap-1.5">
                                <span style={{ color: st.isChecked ? "#10b981" : fgMuted }}>
                                  {st.isChecked ? "☑" : "☐"}
                                </span>
                                <span
                                  className={st.isChecked ? "line-through opacity-60" : ""}
                                  style={{ color: fg }}
                                >
                                  {st.text}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 2A-del. delete_tasks (strict opt-in, default false) */}
            {parsedResult.preview.deleteTasks.length > 0 && (() => {
              const validDeleteIds = parsedResult.preview.deleteTasks
                .filter((x) => x.valid)
                .map((x) => x.item.taskId);
              const allChecked =
                selection.deleteTasks &&
                validDeleteIds.length > 0 &&
                validDeleteIds.every((id) => selection.selectedDeleteTaskIds.includes(id));

              return (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 space-y-3">
                  <label className="flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none">
                    <span className="flex items-center gap-2 text-xs font-bold text-rose-400">
                      <input
                        type="checkbox"
                        checked={allChecked}
                        disabled={validDeleteIds.length === 0}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setSelection((s) => ({
                            ...s,
                            deleteTasks: checked,
                            selectedDeleteTaskIds: checked ? [...validDeleteIds] : [],
                          }));
                        }}
                        className="accent-rose-500 h-4 w-4 rounded cursor-pointer"
                      />
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        حذف تسک‌ها ({toPersianDigits(parsedResult.preview.deleteTasks.length)} مورد)
                      </span>
                    </span>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md border border-rose-500/35 text-rose-300">
                      پیش‌فرض غیرفعال — تایید صریح لازم است
                    </span>
                  </label>

                  <div className="space-y-2">
                    {parsedResult.preview.deleteTasks.map((entry, idx) => {
                      const isChecked =
                        entry.valid && selection.selectedDeleteTaskIds.includes(entry.item.taskId);
                      return (
                        <label
                          key={`${entry.item.taskId}-${idx}`}
                          className="block rounded-xl border p-3 space-y-1.5 cursor-pointer"
                          style={{
                            backgroundColor: surfaceBg,
                            borderColor: entry.valid
                              ? isChecked
                                ? "rgba(244, 63, 94, 0.55)"
                                : "rgba(244, 63, 94, 0.25)"
                              : "rgba(244, 63, 94, 0.45)",
                          }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                disabled={!entry.valid}
                                checked={isChecked}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setSelection((s) => {
                                    const nextIds = checked
                                      ? Array.from(
                                          new Set([...s.selectedDeleteTaskIds, entry.item.taskId])
                                        )
                                      : s.selectedDeleteTaskIds.filter(
                                          (id) => id !== entry.item.taskId
                                        );
                                    return {
                                      ...s,
                                      deleteTasks: nextIds.length > 0,
                                      selectedDeleteTaskIds: nextIds,
                                    };
                                  });
                                }}
                                className="accent-rose-500 h-4 w-4 rounded cursor-pointer shrink-0"
                              />
                              <Trash2 className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                              <span className="text-xs font-bold truncate" style={{ color: fg }}>
                                {entry.existingTitle || entry.previewLabel}
                              </span>
                            </div>

                            {entry.existingDate && (
                              <span
                                className="text-[10px] font-mono tabular-nums px-2 py-0.5 rounded-md border shrink-0"
                                style={{ borderColor: cardBorder, color: fgMuted }}
                              >
                                {formatDateMoveLabel(entry.existingDate)}
                              </span>
                            )}
                          </div>

                          {!entry.valid && entry.warning ? (
                            <div className="text-[11px] text-rose-400">{entry.warning}</div>
                          ) : (
                            <div className="text-[11px]" style={{ color: fgMuted }}>
                              <span className="text-rose-400 font-semibold">علت پیشنهادی: </span>
                              <span>{entry.item.reason || "پیشنهاد حذف توسط AI"}</span>
                            </div>
                          )}

                          {entry.existingTags && entry.existingTags.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {entry.existingTags.map((tg) => (
                                <span
                                  key={tg}
                                  className="px-1.5 py-0.5 rounded border text-[10px]"
                                  style={{ borderColor: cardBorder, color: fgMuted }}
                                >
                                  #{tg}
                                </span>
                              ))}
                            </div>
                          )}
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* 2B. reschedule_overdue */}
            {parsedResult.preview.rescheduleOverdue.length > 0 && (
              <div
                className="rounded-xl border p-3.5 space-y-3"
                style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
              >
                <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                  <span className="flex items-center gap-2 text-xs font-bold" style={{ color: fg }}>
                    <input
                      type="checkbox"
                      checked={selection.rescheduleOverdue}
                      onChange={(e) =>
                        setSelection((s) => ({ ...s, rescheduleOverdue: e.target.checked }))
                      }
                      className="accent-indigo-600 h-4 w-4 rounded cursor-pointer"
                    />
                    <span>
                      انتقال تسک‌های معوق ({toPersianDigits(parsedResult.preview.rescheduleOverdue.length)} قانون)
                    </span>
                  </span>
                </label>

                <div className="space-y-2.5">
                  {parsedResult.preview.rescheduleOverdue.map((ruleEntry, rIdx) => (
                    <div key={rIdx} className="space-y-1.5">
                      <div className="text-xs font-semibold flex items-center justify-between gap-2">
                        <span style={{ color: fg }}>{ruleEntry.previewLabel}</span>
                        {ruleEntry.previewDetail && (
                          <span className="text-[11px] font-mono tabular-nums" style={{ color: fgMuted }}>
                            {ruleEntry.previewDetail}
                          </span>
                        )}
                      </div>
                      {ruleEntry.warning && (
                        <div className="text-[11px] text-amber-400">{ruleEntry.warning}</div>
                      )}
                      {ruleEntry.assignments.length > 0 && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                          {ruleEntry.assignments.map((assign) => {
                            const priMeta = PRIORITY_META[assign.priority];
                            return (
                              <div
                                key={assign.taskId}
                                className="rounded-xl border p-2.5 space-y-1.5"
                                style={{ backgroundColor: surfaceBg, borderColor: cardBorder }}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span
                                      className="h-2 w-2 rounded-full shrink-0"
                                      style={{ backgroundColor: priMeta.color }}
                                    />
                                    <span className="text-xs font-semibold truncate" style={{ color: fg }}>
                                      {assign.title}
                                    </span>
                                  </div>
                                  <span
                                    className="text-[10px] font-bold px-1.5 py-0.5 rounded border shrink-0"
                                    style={{
                                      color: priMeta.color,
                                      backgroundColor: priMeta.bg,
                                      borderColor: priMeta.border,
                                    }}
                                  >
                                    {priMeta.label}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono tabular-nums">
                                  <span style={{ color: fgMuted }}>
                                    {formatDateMoveLabel(assign.oldDate)}
                                  </span>
                                  <ArrowLeft className="h-3 w-3 text-indigo-400" />
                                  <span className="font-bold text-indigo-400">
                                    {formatDateMoveLabel(assign.newDate)}
                                  </span>
                                </div>
                                {assign.tags.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {assign.tags.map((tg) => (
                                      <span
                                        key={tg}
                                        className="px-1.5 py-0.5 rounded border text-[10px]"
                                        style={{ borderColor: cardBorder, color: fgMuted }}
                                      >
                                        #{tg}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 2C. bulk_reschedule_by_tags */}
            {parsedResult.preview.bulkReschedules.length > 0 && (
              <div
                className="rounded-xl border p-3.5 space-y-3"
                style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
              >
                <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                  <span className="flex items-center gap-2 text-xs font-bold" style={{ color: fg }}>
                    <input
                      type="checkbox"
                      checked={selection.bulkReschedule}
                      onChange={(e) =>
                        setSelection((s) => ({ ...s, bulkReschedule: e.target.checked }))
                      }
                      className="accent-indigo-600 h-4 w-4 rounded cursor-pointer"
                    />
                    <span>
                      انتقال گروهی با هشتگ ({toPersianDigits(parsedResult.preview.bulkReschedules.length)} قانون)
                    </span>
                  </span>
                </label>

                <div className="space-y-2.5">
                  {parsedResult.preview.bulkReschedules.map((ruleEntry, rIdx) => (
                    <div key={rIdx} className="space-y-1.5">
                      <div className="text-xs font-semibold flex items-center justify-between gap-2">
                        <span style={{ color: fg }}>{ruleEntry.previewLabel}</span>
                        {ruleEntry.previewDetail && (
                          <span className="text-[11px] font-mono tabular-nums" style={{ color: fgMuted }}>
                            {ruleEntry.previewDetail}
                          </span>
                        )}
                      </div>
                      {ruleEntry.warning && (
                        <div className="text-[11px] text-amber-400">{ruleEntry.warning}</div>
                      )}
                      {ruleEntry.assignments.length > 0 && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                          {ruleEntry.assignments.map((assign) => {
                            const priMeta = PRIORITY_META[assign.priority];
                            return (
                              <div
                                key={assign.taskId}
                                className="rounded-xl border p-2.5 space-y-1.5"
                                style={{ backgroundColor: surfaceBg, borderColor: cardBorder }}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span
                                      className="h-2 w-2 rounded-full shrink-0"
                                      style={{ backgroundColor: priMeta.color }}
                                    />
                                    <span className="text-xs font-semibold truncate" style={{ color: fg }}>
                                      {assign.title}
                                    </span>
                                  </div>
                                  <span
                                    className="text-[10px] font-bold px-1.5 py-0.5 rounded border shrink-0"
                                    style={{
                                      color: priMeta.color,
                                      backgroundColor: priMeta.bg,
                                      borderColor: priMeta.border,
                                    }}
                                  >
                                    {priMeta.label}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono tabular-nums">
                                  <span style={{ color: fgMuted }}>
                                    {formatDateMoveLabel(assign.oldDate)}
                                  </span>
                                  <ArrowLeft className="h-3 w-3 text-indigo-400" />
                                  <span className="font-bold text-indigo-400">
                                    {formatDateMoveLabel(assign.newDate)}
                                  </span>
                                </div>
                                {assign.tags.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {assign.tags.map((tg) => (
                                      <span
                                        key={tg}
                                        className="px-1.5 py-0.5 rounded border text-[10px]"
                                        style={{ borderColor: cardBorder, color: fgMuted }}
                                      >
                                        #{tg}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 2D. update_planner */}
            {parsedResult.preview.plannerDays.length > 0 && (
              <div
                className="rounded-xl border p-3.5 space-y-3"
                style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
              >
                <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                  <span className="flex items-center gap-2 text-xs font-bold" style={{ color: fg }}>
                    <input
                      type="checkbox"
                      checked={selection.planner}
                      onChange={(e) =>
                        setSelection((s) => ({ ...s, planner: e.target.checked }))
                      }
                      className="accent-indigo-600 h-4 w-4 rounded cursor-pointer"
                    />
                    <span>
                      به‌روزرسانی پلنر روزانه ({toPersianDigits(parsedResult.preview.plannerDays.length)} روز)
                    </span>
                  </span>
                </label>

                <div className="space-y-3">
                  {parsedResult.preview.plannerDays.map((dayEntry, dIdx) => {
                    const isReplaceDay = dayEntry.mode === "replace_day";
                    const hasExplicitActualOrCheck = dayEntry.item.slots.some(
                      (sl) =>
                        sl.actual_main !== undefined ||
                        sl.actual_extra !== undefined ||
                        sl.actual_rest !== undefined ||
                        typeof sl.is_checked === "boolean"
                    );
                    return (
                      <div
                        key={`${dayEntry.item.date}-${dIdx}`}
                        className="rounded-xl border overflow-hidden"
                        style={{ backgroundColor: surfaceBg, borderColor: cardBorder }}
                      >
                        <div
                          className="px-3 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-xs"
                          style={{ borderColor: cardBorder, backgroundColor: subSurfaceBg }}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold font-mono tabular-nums" style={{ color: fg }}>
                              {dayEntry.shamsiDate} ({dayEntry.item.date})
                            </span>
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-semibold ${
                                isReplaceDay
                                  ? "border-amber-500/35 bg-amber-500/10 text-amber-400"
                                  : "border-indigo-500/35 bg-indigo-500/10 text-indigo-400"
                              }`}
                            >
                              {isReplaceDay
                                ? "جایگزینی کامل روز"
                                : "ویرایش جزئی (حفظ بقیه سطرها)"}
                            </span>
                            {!isReplaceDay && dayEntry.deleteEntryInfos.length > 0 && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-rose-500/35 bg-rose-500/10 text-rose-400 text-[10px] font-semibold tabular-nums">
                                <Trash2 className="h-2.5 w-2.5 shrink-0" />
                                <span>
                                  {toPersianDigits(dayEntry.deleteEntryInfos.length)} سطر حذفی
                                </span>
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] tabular-nums" style={{ color: fgMuted }}>
                            {toPersianDigits(dayEntry.validSlotCount)} پارت زمانی
                            {dayEntry.existingSlotIds.length > 0
                              ? ` (${toPersianDigits(dayEntry.existingSlotIds.length)} سطر موجود)`
                              : ""}
                          </span>
                        </div>

                        {!dayEntry.valid && dayEntry.warning ? (
                          <div className="p-3 text-xs text-rose-400">{dayEntry.warning}</div>
                        ) : (
                          <div>
                            {isReplaceDay && dayEntry.hasExistingActualData && (
                              <div className="px-3 py-2 border-b border-amber-500/30 bg-amber-500/10 text-amber-300 text-[11px] flex items-center gap-2">
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                                <span>
                                  این روز از قبل زمان واقعی یا تیک ثبت‌شده دارد؛ با جایگزینی کامل روز، سطرهای قبلی این تاریخ جایگزین می‌شوند.
                                </span>
                              </div>
                            )}

                            {!isReplaceDay && dayEntry.deleteEntryInfos.length > 0 && (
                              <div className="px-3 py-2 border-b border-rose-500/30 bg-rose-500/10 text-rose-300 text-[11px] space-y-1">
                                <div className="flex items-center gap-1.5 font-semibold text-rose-400">
                                  <Trash2 className="h-3 w-3 shrink-0" />
                                  <span>
                                    سطرهای حذفی در این روز ({toPersianDigits(dayEntry.deleteEntryInfos.length)} مورد):
                                  </span>
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {dayEntry.deleteEntryInfos.map((del) => (
                                    <span
                                      key={del.id}
                                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-rose-500/35 bg-rose-500/10 text-rose-300 text-[10px]"
                                    >
                                      {del.found ? (
                                        <>
                                          <span dir="ltr" className="font-mono tabular-nums">
                                            {del.time_slot || "—"}
                                          </span>
                                          <span>{del.subject || "بدون عنوان"}</span>
                                        </>
                                      ) : (
                                        <span className="font-mono">
                                          {del.id} (یافت نشد)
                                        </span>
                                      )}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}

                            {dayEntry.item.slots.length > 0 && (
                              <div className="overflow-x-auto">
                                <table className="w-full text-right border-collapse text-xs">
                                    <thead>
                                      <tr
                                        className="border-b text-[11px] font-semibold"
                                        style={{ borderColor: cardBorder, color: fgMuted }}
                                      >
                                        <th className="py-2 px-2.5 w-28">بازه زمانی</th>
                                        <th className="py-2 px-2.5 w-24">برنامه · اصلی</th>
                                        <th className="py-2 px-2.5 w-28 text-sky-400">
                                          برنامه · {extraColLabel}
                                        </th>
                                        <th className="py-2 px-2.5 w-24">برنامه · استراحت</th>
                                        {hasExplicitActualOrCheck && (
                                          <th className="py-2 px-2.5 w-40">واقعی / تیک (پچ)</th>
                                        )}
                                        <th className="py-2 px-2.5">موضوع و فعالیت</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {dayEntry.item.slots.map((slot, sIdx) => {
                                        const refRes = dayEntry.slotRefResolutions?.[sIdx];
                                        const linkedHabit =
                                          typeof slot.habit_id === "string" && slot.habit_id
                                            ? habitsById.get(slot.habit_id)
                                            : undefined;
                                        const slotHasExplicitActualOrCheck =
                                          slot.actual_main !== undefined ||
                                          slot.actual_extra !== undefined ||
                                          slot.actual_rest !== undefined ||
                                          typeof slot.is_checked === "boolean";
                                        return (
                                          <tr
                                            key={`${slot.entryId || sIdx}`}
                                            className="border-b last:border-b-0"
                                            style={{ borderColor: cardBorder }}
                                          >
                                            <td
                                              dir="ltr"
                                              className="py-2 px-2.5 font-mono tabular-nums text-[11px] text-right"
                                              style={{ color: slot.time_slot ? fg : fgMuted }}
                                            >
                                              {slot.time_slot || "—"}
                                            </td>
                                            <td
                                              className="py-2 px-2.5 font-mono tabular-nums text-[11px]"
                                              style={{ color: fg }}
                                            >
                                              {slot.plan_main ? `${toPersianDigits(slot.plan_main)} د` : "—"}
                                            </td>
                                            <td className="py-2 px-2.5 font-mono tabular-nums text-[11px] text-sky-400">
                                              {slot.plan_extra ? `${toPersianDigits(slot.plan_extra)} د` : "—"}
                                            </td>
                                            <td
                                              className="py-2 px-2.5 font-mono tabular-nums text-[11px]"
                                              style={{ color: fgMuted }}
                                            >
                                              {slot.plan_rest ? `${toPersianDigits(slot.plan_rest)} د` : "—"}
                                            </td>
                                            {hasExplicitActualOrCheck && (
                                              <td className="py-2 px-2.5 text-[11px]">
                                                {slotHasExplicitActualOrCheck ? (
                                                  <div className="flex flex-wrap items-center gap-1">
                                                    {slot.actual_main !== undefined && (
                                                      <span className="px-1.5 py-0.5 rounded border border-indigo-500/35 bg-indigo-500/10 text-indigo-400 font-mono tabular-nums text-[10px]">
                                                        اصلی: {slot.actual_main ? `${toPersianDigits(slot.actual_main)}د` : "خالی"}
                                                      </span>
                                                    )}
                                                    {slot.actual_extra !== undefined && (
                                                      <span className="px-1.5 py-0.5 rounded border border-sky-500/35 bg-sky-500/10 text-sky-400 font-mono tabular-nums text-[10px]">
                                                        {extraColLabel}: {slot.actual_extra ? `${toPersianDigits(slot.actual_extra)}د` : "خالی"}
                                                      </span>
                                                    )}
                                                    {slot.actual_rest !== undefined && (
                                                      <span className="px-1.5 py-0.5 rounded border border-amber-500/35 bg-amber-500/10 text-amber-400 font-mono tabular-nums text-[10px]">
                                                        استراحت: {slot.actual_rest ? `${toPersianDigits(slot.actual_rest)}د` : "خالی"}
                                                      </span>
                                                    )}
                                                    {typeof slot.is_checked === "boolean" && (
                                                      <span
                                                        className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${
                                                          slot.is_checked
                                                            ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-400"
                                                            : "border-rose-500/35 bg-rose-500/10 text-rose-400"
                                                        }`}
                                                      >
                                                        {slot.is_checked ? "تیک ✓" : "برداشتن تیک"}
                                                      </span>
                                                    )}
                                                  </div>
                                                ) : (
                                                  <span style={{ color: fgMuted }}>—</span>
                                                )}
                                              </td>
                                            )}
                                          <td className="py-2 px-2.5 space-y-1" style={{ color: fg }}>
                                            <div style={{ color: slot.subject !== undefined ? fg : fgMuted }}>
                                              {slot.subject !== undefined
                                                ? slot.subject || "—"
                                                : "(حفظ موضوع فعلی)"}
                                            </div>
                                            {refRes && (
                                              <div
                                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] ${
                                                  refRes.found
                                                    ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-400"
                                                    : "border-amber-500/35 bg-amber-500/10 text-amber-400"
                                                }`}
                                              >
                                                <Link2 className="h-2.5 w-2.5 shrink-0" />
                                                <span className="font-mono">@ref:{refRes.ref}</span>
                                                {refRes.found && refRes.resolvedTitle ? (
                                                  <span>← {refRes.resolvedTitle}</span>
                                                ) : (
                                                  <span>(تسک مرجع یافت نشد)</span>
                                                )}
                                              </div>
                                            )}
                                            {!refRes && slot.task_id && (
                                              <div
                                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono"
                                                style={{ borderColor: cardBorder, color: fgMuted }}
                                              >
                                                <Link2 className="h-2.5 w-2.5 text-indigo-400" />
                                                <span>{slot.task_id}</span>
                                              </div>
                                            )}
                                            {slot.habit_id && (
                                              <div
                                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] mr-1"
                                                style={{ borderColor: cardBorder, color: fgMuted }}
                                              >
                                                <Sparkles className="h-2.5 w-2.5 text-amber-400 shrink-0" />
                                                <span>{linkedHabit ? linkedHabit.name : slot.habit_id}</span>
                                              </div>
                                            )}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 2D-preset. update_planner_preset (v2) */}
            {parsedResult.preview.plannerPreset && (() => {
              const presetPreview = parsedResult.preview.plannerPreset;
              const cmp = presetPreview.currentPresetComparison;
              return (
                <div
                  className="rounded-xl border p-3.5 space-y-3"
                  style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
                >
                  <label className="flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none">
                    <span className="flex items-center gap-2 text-xs font-bold" style={{ color: fg }}>
                      <input
                        type="checkbox"
                        checked={selection.plannerPreset}
                        disabled={!presetPreview.valid}
                        onChange={(e) =>
                          setSelection((s) => ({ ...s, plannerPreset: e.target.checked }))
                        }
                        className="accent-indigo-600 h-4 w-4 rounded cursor-pointer"
                      />
                      <Layers className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                      <span>به‌روزرسانی الگوی پلنر (تمپلیت آینده)</span>
                    </span>
                    {presetPreview.previewDetail && (
                      <span className="text-[11px] font-mono tabular-nums" style={{ color: fgMuted }}>
                        {presetPreview.previewDetail}
                      </span>
                    )}
                  </label>

                  <div
                    className="rounded-xl border overflow-hidden"
                    style={{
                      backgroundColor: surfaceBg,
                      borderColor: presetPreview.valid ? cardBorder : "rgba(244, 63, 94, 0.45)",
                    }}
                  >
                    <div
                      className="px-3 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-xs"
                      style={{ borderColor: cardBorder, backgroundColor: subSurfaceBg }}
                    >
                      <span className="font-bold" style={{ color: fg }}>
                        {presetPreview.previewLabel}
                      </span>
                      {presetPreview.item.activate !== false && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md border border-emerald-500/35 bg-emerald-500/10 text-emerald-400">
                          ستاره‌دار و فعال برای روزهای آینده
                        </span>
                      )}
                    </div>

                    {cmp && (
                      <div
                        className="px-3 py-2 border-b flex flex-wrap items-center gap-2 text-[11px] tabular-nums"
                        style={{ borderColor: cardBorder, color: fgMuted }}
                      >
                        <span>
                          مقایسه با الگوی فعلی («{cmp.name}»): {toPersianDigits(cmp.slotsCount)} پارت ·{" "}
                          {toPersianDigits(cmp.totalPlanMainMinutes)}د مطالعه
                          {(cmp.totalPlanExtraMinutes || 0) > 0
                            ? ` · ${toPersianDigits(cmp.totalPlanExtraMinutes)}د ${extraColLabel}`
                            : ""}
                        </span>
                        <ArrowLeft className="h-3 w-3 text-indigo-400" />
                        <span className="font-bold text-indigo-400">
                          {toPersianDigits(presetPreview.item.slots.length)} پارت ·{" "}
                          {toPersianDigits(presetPreview.totalPlanMainMinutes)}د مطالعه
                          {presetPreview.totalPlanExtraMinutes > 0
                            ? ` · ${toPersianDigits(presetPreview.totalPlanExtraMinutes)}د ${extraColLabel}`
                            : ""}
                        </span>
                      </div>
                    )}

                    {!presetPreview.valid && presetPreview.warning ? (
                      <div className="p-3 text-xs text-rose-400">{presetPreview.warning}</div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-right border-collapse text-xs">
                          <thead>
                            <tr
                              className="border-b text-[11px] font-semibold"
                              style={{ borderColor: cardBorder, color: fgMuted }}
                            >
                              <th className="py-2 px-2.5 w-28">بازه زمانی</th>
                              <th className="py-2 px-2.5 w-24">برنامه · اصلی</th>
                              <th className="py-2 px-2.5 w-28 text-sky-400">
                                برنامه · {extraColLabel}
                              </th>
                              <th className="py-2 px-2.5 w-24">برنامه · استراحت</th>
                              <th className="py-2 px-2.5">موضوع و فعالیت</th>
                            </tr>
                          </thead>
                          <tbody>
                            {presetPreview.item.slots.map((slot, sIdx) => (
                              <tr
                                key={sIdx}
                                className="border-b last:border-b-0"
                                style={{ borderColor: cardBorder }}
                              >
                                <td
                                  dir="ltr"
                                  className="py-2 px-2.5 font-mono tabular-nums text-[11px] text-right"
                                  style={{ color: fg }}
                                >
                                  {slot.time_slot}
                                </td>
                                <td
                                  className="py-2 px-2.5 font-mono tabular-nums text-[11px]"
                                  style={{ color: fg }}
                                >
                                  {slot.plan_main ? `${toPersianDigits(slot.plan_main)} د` : "—"}
                                </td>
                                <td className="py-2 px-2.5 font-mono tabular-nums text-[11px] text-sky-400">
                                  {slot.plan_extra ? `${toPersianDigits(slot.plan_extra)} د` : "—"}
                                </td>
                                <td
                                  className="py-2 px-2.5 font-mono tabular-nums text-[11px]"
                                  style={{ color: fgMuted }}
                                >
                                  {slot.plan_rest ? `${toPersianDigits(slot.plan_rest)} د` : "—"}
                                </td>
                                <td className="py-2 px-2.5" style={{ color: fg }}>
                                  {slot.subject || "—"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* 2E-create. create_notes (v2) */}
            {parsedResult.preview.createNotes.length > 0 && (
              <div
                className="rounded-xl border p-3.5 space-y-3"
                style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
              >
                <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                  <span className="flex items-center gap-2 text-xs font-bold" style={{ color: fg }}>
                    <input
                      type="checkbox"
                      checked={selection.createNotes}
                      onChange={(e) =>
                        setSelection((s) => ({ ...s, createNotes: e.target.checked }))
                      }
                      className="accent-indigo-600 h-4 w-4 rounded cursor-pointer"
                    />
                    <span>
                      ساخت یادداشت‌های جدید ({toPersianDigits(parsedResult.preview.createNotes.length)} نوت)
                    </span>
                  </span>
                </label>

                <div className="space-y-2.5">
                  {parsedResult.preview.createNotes.map((noteEntry, nIdx) => (
                    <div
                      key={`create-note-${nIdx}`}
                      className="rounded-xl border p-3 space-y-2"
                      style={{
                        backgroundColor: surfaceBg,
                        borderColor: noteEntry.valid ? cardBorder : "rgba(244, 63, 94, 0.4)",
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-bold flex items-center gap-1.5" style={{ color: fg }}>
                          <Notebook className="h-3.5 w-3.5 text-indigo-400" />
                          <span>{noteEntry.previewLabel}</span>
                          {noteEntry.item.is_pinned && (
                            <Pin className="h-3 w-3 text-amber-400 fill-amber-400" />
                          )}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                          <span
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border"
                            style={{ borderColor: cardBorder, color: fgMuted }}
                          >
                            <Folder className="h-3 w-3 text-indigo-400" />
                            <span>{noteEntry.folderName || "ریشه (همه یادداشت‌ها)"}</span>
                          </span>
                          {noteEntry.cleanTags.map((tg) => (
                            <span
                              key={tg}
                              className="px-1.5 py-0.5 rounded border"
                              style={{ borderColor: cardBorder, color: fgMuted }}
                            >
                              #{tg}
                            </span>
                          ))}
                        </div>
                      </div>

                      {!noteEntry.valid && noteEntry.warning ? (
                        <div className="text-[11px] text-rose-400">{noteEntry.warning}</div>
                      ) : (
                        <div
                          className="rounded-lg border p-2.5 text-xs leading-relaxed whitespace-pre-wrap max-h-48 overflow-y-auto"
                          style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder, color: fg }}
                        >
                          {noteEntry.item.content}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 2E. format_notes */}
            {parsedResult.preview.formatNotes.length > 0 && (
              <div
                className="rounded-xl border p-3.5 space-y-3"
                style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
              >
                <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                  <span className="flex items-center gap-2 text-xs font-bold" style={{ color: fg }}>
                    <input
                      type="checkbox"
                      checked={selection.formatNotes}
                      onChange={(e) =>
                        setSelection((s) => ({ ...s, formatNotes: e.target.checked }))
                      }
                      className="accent-indigo-600 h-4 w-4 rounded cursor-pointer"
                    />
                    <span>
                      مرتب‌سازی یادداشت‌ها ({toPersianDigits(parsedResult.preview.formatNotes.length)} نوت)
                    </span>
                  </span>
                </label>

                <div className="space-y-2.5">
                  {parsedResult.preview.formatNotes.map((noteEntry, nIdx) => {
                    const showDiff = Boolean(expandedFormatNoteDiffs[nIdx]);
                    return (
                      <div
                        key={`${noteEntry.item.noteId}-${nIdx}`}
                        className="rounded-xl border p-3 space-y-2"
                        style={{
                          backgroundColor: surfaceBg,
                          borderColor: noteEntry.valid ? cardBorder : "rgba(244, 63, 94, 0.4)",
                        }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-bold flex items-center gap-1.5" style={{ color: fg }}>
                            <FileText className="h-3.5 w-3.5 text-amber-400" />
                            <span>{noteEntry.previewLabel}</span>
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            {noteEntry.previewDetail && (
                              <span className="text-[11px] font-mono tabular-nums" style={{ color: fgMuted }}>
                                {noteEntry.previewDetail}
                              </span>
                            )}
                            {noteEntry.valid && noteEntry.existingContent !== undefined && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedFormatNoteDiffs((prev) => ({
                                    ...prev,
                                    [nIdx]: !prev[nIdx],
                                  }))
                                }
                                className="inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] font-medium hover:bg-white/5 cursor-pointer"
                                style={{ borderColor: cardBorder, color: fgMuted }}
                              >
                                <Eye className="h-3 w-3 text-indigo-400" />
                                <span>{showDiff ? "بستن مقایسه" : "مقایسه قبل و بعد"}</span>
                              </button>
                            )}
                          </div>
                        </div>
                        {!noteEntry.valid && noteEntry.warning ? (
                          <div className="text-[11px] text-rose-400">{noteEntry.warning}</div>
                        ) : showDiff ? (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            <div className="space-y-1">
                              <div className="text-[10px] font-semibold text-rose-400">
                                متن فعلی (قبل):
                              </div>
                              <div
                                className="rounded-lg border p-2.5 text-xs leading-relaxed whitespace-pre-wrap max-h-48 overflow-y-auto"
                                style={{
                                  backgroundColor: subSurfaceBg,
                                  borderColor: cardBorder,
                                  color: fgMuted,
                                }}
                              >
                                {noteEntry.existingContent || "—"}
                              </div>
                            </div>
                            <div className="space-y-1">
                              <div className="text-[10px] font-semibold text-emerald-400">
                                متن پیشنهادی (بعد):
                              </div>
                              <div
                                className="rounded-lg border p-2.5 text-xs leading-relaxed whitespace-pre-wrap max-h-48 overflow-y-auto"
                                style={{
                                  backgroundColor: subSurfaceBg,
                                  borderColor: "rgba(16, 185, 129, 0.35)",
                                  color: fg,
                                }}
                              >
                                {noteEntry.item.newContent}
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div
                            className="rounded-lg border p-2.5 text-xs leading-relaxed whitespace-pre-wrap max-h-48 overflow-y-auto"
                            style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder, color: fg }}
                          >
                            {noteEntry.item.newContent}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 2F-habits. manage_habits (v2) */}
            {parsedResult.preview.manageHabits.length > 0 && (() => {
              const nonDeleteHabits = parsedResult.preview.manageHabits.filter(
                (h) => h.item.op !== "delete"
              );
              const deleteHabits = parsedResult.preview.manageHabits.filter(
                (h) => h.item.op === "delete"
              );
              const validDeleteHabitIds = deleteHabits
                .filter((h) => h.valid && !h.isSystemProtected && h.item.habitId)
                .map((h) => h.item.habitId!);

              return (
                <div
                  className="rounded-xl border p-3.5 space-y-3"
                  style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
                >
                  {nonDeleteHabits.length > 0 && (
                    <div className="space-y-2.5">
                      <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                        <span className="flex items-center gap-2 text-xs font-bold" style={{ color: fg }}>
                          <input
                            type="checkbox"
                            checked={selection.manageHabits}
                            onChange={(e) =>
                              setSelection((s) => ({ ...s, manageHabits: e.target.checked }))
                            }
                            className="accent-indigo-600 h-4 w-4 rounded cursor-pointer"
                          />
                          <Flame className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                          <span>
                            مدیریت عادت‌ها ({toPersianDigits(nonDeleteHabits.length)} مورد)
                          </span>
                        </span>
                      </label>

                      <div className="space-y-2">
                        {nonDeleteHabits.map((hEntry, hIdx) => {
                          const hasWeekdays = hEntry.item.target_weekdays !== undefined;
                          const normalizedDays = hasWeekdays
                            ? normalizeHabitWeekdays(hEntry.item.target_weekdays)
                            : [];
                          const daySet = new Set(normalizedDays);
                          const isDaily = hasWeekdays && isDailyHabitSchedule(normalizedDays);
                          const scheduleText =
                            hEntry.scheduleLabel ||
                            (hasWeekdays ? formatHabitWeekdaysPersian(normalizedDays) : "");

                          return (
                            <div
                              key={`habit-${hIdx}`}
                              className="rounded-xl border p-2.5 space-y-2 text-xs"
                              style={{
                                backgroundColor: surfaceBg,
                                borderColor: hEntry.valid ? cardBorder : "rgba(244, 63, 94, 0.4)",
                              }}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                                      hEntry.item.op === "add"
                                        ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-400"
                                        : "border-indigo-500/35 bg-indigo-500/10 text-indigo-400"
                                    }`}
                                  >
                                    {hEntry.item.op === "add" ? "+ عادت جدید" : "ویرایش"}
                                  </span>
                                  {hEntry.item.color && (
                                    <span
                                      className="h-2.5 w-2.5 rounded-full shrink-0"
                                      style={{ backgroundColor: hEntry.item.color }}
                                    />
                                  )}
                                  <span className="font-bold truncate" style={{ color: fg }}>
                                    {hEntry.previewLabel}
                                  </span>
                                  {hEntry.existingName &&
                                    hEntry.item.name &&
                                    hEntry.existingName !== hEntry.item.name && (
                                      <span className="text-[11px] line-through opacity-55" style={{ color: fgMuted }}>
                                        ({hEntry.existingName})
                                      </span>
                                    )}
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 text-[10px]" style={{ color: fgMuted }}>
                                  {hEntry.groupName && (
                                    <span className="px-2 py-0.5 rounded border" style={{ borderColor: cardBorder }}>
                                      گروه: {hEntry.groupName}
                                    </span>
                                  )}
                                  {hasWeekdays && (
                                    <span
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-bold ${
                                        isDaily
                                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                                          : "border-indigo-500/30 bg-indigo-500/10 text-indigo-400"
                                      }`}
                                    >
                                      <Calendar className="h-2.5 w-2.5" />
                                      <span>برنامه: {scheduleText}</span>
                                    </span>
                                  )}
                                  {hEntry.item.allow_bonus_days !== undefined && (
                                    <span
                                      className={`px-2 py-0.5 rounded border ${
                                        hEntry.item.allow_bonus_days
                                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                                          : "border-slate-500/30 bg-slate-500/10"
                                      }`}
                                    >
                                      {hEntry.item.allow_bonus_days
                                        ? "ثبت اضافه روز استراحت: مجاز"
                                        : "ثبت اضافه روز استراحت: قفل"}
                                    </span>
                                  )}
                                  {hEntry.item.reminder_time && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border font-mono tabular-nums" style={{ borderColor: cardBorder }}>
                                      <Clock className="h-2.5 w-2.5" />
                                      <span>{hEntry.item.reminder_time}</span>
                                    </span>
                                  )}
                                  {!hEntry.valid && hEntry.warning && (
                                    <span className="text-rose-400">{hEntry.warning}</span>
                                  )}
                                </div>
                              </div>

                              {hasWeekdays && (
                                <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                  <span className="text-[10px] ml-1" style={{ color: fgMuted }}>
                                    روزهای هدف:
                                  </span>
                                  {PERSIAN_WEEKDAY_ITEMS.map((day) => {
                                    const active = daySet.has(day.index);
                                    return (
                                      <span
                                        key={day.index}
                                        title={day.fullLabel}
                                        className={`inline-flex items-center justify-center min-w-[24px] h-5 px-1.5 rounded text-[10px] font-bold border ${
                                          active
                                            ? "border-indigo-500/45 bg-indigo-500/15 text-indigo-300"
                                            : "border-dashed opacity-45"
                                        }`}
                                        style={
                                          active
                                            ? undefined
                                            : { borderColor: cardBorder, color: fgMuted }
                                        }
                                      >
                                        {day.shortLabel}
                                      </span>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {deleteHabits.length > 0 && (
                    <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 space-y-2.5">
                      <label className="flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none">
                        <span className="flex items-center gap-2 text-xs font-bold text-rose-400">
                          <input
                            type="checkbox"
                            disabled={validDeleteHabitIds.length === 0}
                            checked={
                              selection.allowHabitDeletes &&
                              validDeleteHabitIds.length > 0 &&
                              validDeleteHabitIds.every((id) =>
                                selection.selectedDeleteHabitIds.includes(id)
                              )
                            }
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setSelection((s) => ({
                                ...s,
                                allowHabitDeletes: checked,
                                selectedDeleteHabitIds: checked ? [...validDeleteHabitIds] : [],
                              }));
                            }}
                            className="accent-rose-500 h-4 w-4 rounded cursor-pointer"
                          />
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>حذف عادت‌ها ({toPersianDigits(deleteHabits.length)} مورد)</span>
                        </span>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md border border-rose-500/35 text-rose-300">
                          پیش‌فرض غیرفعال
                        </span>
                      </label>

                      <div className="space-y-1.5">
                        {deleteHabits.map((hEntry, hIdx) => {
                          const habitId = hEntry.item.habitId || "";
                          const locked = Boolean(hEntry.isSystemProtected || !hEntry.valid);
                          const isChecked =
                            !locked && selection.selectedDeleteHabitIds.includes(habitId);
                          return (
                            <label
                              key={`del-habit-${hIdx}`}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 text-xs cursor-pointer"
                              style={{
                                backgroundColor: surfaceBg,
                                borderColor: isChecked
                                  ? "rgba(244, 63, 94, 0.55)"
                                  : "rgba(244, 63, 94, 0.25)",
                              }}
                            >
                              <div className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  disabled={locked}
                                  checked={isChecked}
                                  onChange={(e) => {
                                    if (!habitId || locked) return;
                                    const checked = e.target.checked;
                                    setSelection((s) => {
                                      const nextIds = checked
                                        ? Array.from(new Set([...s.selectedDeleteHabitIds, habitId]))
                                        : s.selectedDeleteHabitIds.filter((id) => id !== habitId);
                                      return {
                                        ...s,
                                        allowHabitDeletes: nextIds.length > 0,
                                        selectedDeleteHabitIds: nextIds,
                                      };
                                    });
                                  }}
                                  className="accent-rose-500 h-4 w-4 rounded cursor-pointer disabled:opacity-40"
                                />
                                {hEntry.isSystemProtected ? (
                                  <Lock className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                                ) : (
                                  <Trash2 className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                                )}
                                <span className="font-bold" style={{ color: fg }}>
                                  {hEntry.existingName || hEntry.previewLabel}
                                </span>
                              </div>
                              {!hEntry.valid && hEntry.warning && (
                                <span className="text-[11px] text-rose-400">{hEntry.warning}</span>
                              )}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* 2G-srs. manage_srs (v2) */}
            {parsedResult.preview.manageSrs.length > 0 && (() => {
              const nonDeleteSrs = parsedResult.preview.manageSrs.filter(
                (s) => s.item.op !== "delete"
              );
              const deleteSrs = parsedResult.preview.manageSrs.filter(
                (s) => s.item.op === "delete"
              );
              const validDeleteTopicIds = deleteSrs
                .filter((s) => s.valid && s.item.topicId)
                .map((s) => s.item.topicId!);

              return (
                <div
                  className="rounded-xl border p-3.5 space-y-3"
                  style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
                >
                  {nonDeleteSrs.length > 0 && (
                    <div className="space-y-2.5">
                      <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                        <span className="flex items-center gap-2 text-xs font-bold" style={{ color: fg }}>
                          <input
                            type="checkbox"
                            checked={selection.manageSrs}
                            onChange={(e) =>
                              setSelection((s) => ({ ...s, manageSrs: e.target.checked }))
                            }
                            className="accent-indigo-600 h-4 w-4 rounded cursor-pointer"
                          />
                          <Brain className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                          <span>
                            مرور فاصله‌دار SRS ({toPersianDigits(nonDeleteSrs.length)} مورد)
                          </span>
                        </span>
                      </label>

                      <div className="space-y-2">
                        {nonDeleteSrs.map((srsEntry, sIdx) => (
                          <div
                            key={`srs-${sIdx}`}
                            className="rounded-xl border p-2.5 space-y-1.5 text-xs"
                            style={{
                              backgroundColor: surfaceBg,
                              borderColor: srsEntry.valid ? cardBorder : "rgba(244, 63, 94, 0.4)",
                            }}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                                    srsEntry.item.op === "add"
                                      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-400"
                                      : "border-indigo-500/35 bg-indigo-500/10 text-indigo-400"
                                  }`}
                                >
                                  {srsEntry.item.op === "add"
                                    ? "+ موضوع جدید"
                                    : srsEntry.item.op === "reschedule"
                                      ? "زمان‌بندی مجدد"
                                      : "ویرایش"}
                                </span>
                                <span className="font-bold truncate" style={{ color: fg }}>
                                  {srsEntry.previewLabel}
                                </span>
                              </div>
                              {srsEntry.existingStageLabel && (
                                <span
                                  className="text-[10px] font-mono tabular-nums px-2 py-0.5 rounded border"
                                  style={{ borderColor: cardBorder, color: fgMuted }}
                                >
                                  مرحله فعلی: {srsEntry.existingStageLabel}
                                </span>
                              )}
                            </div>

                            {!srsEntry.valid && srsEntry.warning ? (
                              <div className="text-[11px] text-rose-400">{srsEntry.warning}</div>
                            ) : (
                              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                {srsEntry.item.next_review_date && (
                                  <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                                    {srsEntry.existingNextReviewDate && (
                                      <>
                                        <span style={{ color: fgMuted }}>
                                          {formatDateMoveLabel(srsEntry.existingNextReviewDate)}
                                        </span>
                                        <ArrowLeft className="h-3 w-3 text-indigo-400" />
                                      </>
                                    )}
                                    <span className="font-bold text-indigo-400">
                                      {formatDateMoveLabel(srsEntry.item.next_review_date)}
                                    </span>
                                  </span>
                                )}
                                {srsEntry.item.reset_stage && (
                                  <span className="px-2 py-0.5 rounded border border-amber-500/35 bg-amber-500/10 text-amber-400 text-[10px]">
                                    ریست مرحله به ۰
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {deleteSrs.length > 0 && (
                    <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 space-y-2.5">
                      <label className="flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none">
                        <span className="flex items-center gap-2 text-xs font-bold text-rose-400">
                          <input
                            type="checkbox"
                            disabled={validDeleteTopicIds.length === 0}
                            checked={
                              selection.allowSrsDeletes &&
                              validDeleteTopicIds.length > 0 &&
                              validDeleteTopicIds.every((id) =>
                                selection.selectedDeleteTopicIds.includes(id)
                              )
                            }
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setSelection((s) => ({
                                ...s,
                                allowSrsDeletes: checked,
                                selectedDeleteTopicIds: checked ? [...validDeleteTopicIds] : [],
                              }));
                            }}
                            className="accent-rose-500 h-4 w-4 rounded cursor-pointer"
                          />
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>حذف موضوعات SRS ({toPersianDigits(deleteSrs.length)} مورد)</span>
                        </span>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md border border-rose-500/35 text-rose-300">
                          پیش‌فرض غیرفعال
                        </span>
                      </label>

                      <div className="space-y-1.5">
                        {deleteSrs.map((srsEntry, sIdx) => {
                          const topicId = srsEntry.item.topicId || "";
                          const isChecked =
                            srsEntry.valid && selection.selectedDeleteTopicIds.includes(topicId);
                          return (
                            <label
                              key={`del-srs-${sIdx}`}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 text-xs cursor-pointer"
                              style={{
                                backgroundColor: surfaceBg,
                                borderColor: isChecked
                                  ? "rgba(244, 63, 94, 0.55)"
                                  : "rgba(244, 63, 94, 0.25)",
                              }}
                            >
                              <div className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  disabled={!srsEntry.valid}
                                  checked={isChecked}
                                  onChange={(e) => {
                                    if (!topicId || !srsEntry.valid) return;
                                    const checked = e.target.checked;
                                    setSelection((s) => {
                                      const nextIds = checked
                                        ? Array.from(
                                            new Set([...s.selectedDeleteTopicIds, topicId])
                                          )
                                        : s.selectedDeleteTopicIds.filter((id) => id !== topicId);
                                      return {
                                        ...s,
                                        allowSrsDeletes: nextIds.length > 0,
                                        selectedDeleteTopicIds: nextIds,
                                      };
                                    });
                                  }}
                                  className="accent-rose-500 h-4 w-4 rounded cursor-pointer disabled:opacity-40"
                                />
                                <Trash2 className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                                <span className="font-bold" style={{ color: fg }}>
                                  {srsEntry.existingTitle || srsEntry.previewLabel}
                                </span>
                              </div>
                              {!srsEntry.valid && srsEntry.warning && (
                                <span className="text-[11px] text-rose-400">{srsEntry.warning}</span>
                              )}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* 2G-calls. manage_calls (v2) */}
            {parsedResult.preview.manageCalls.length > 0 && (() => {
              const nonDeleteCalls = parsedResult.preview.manageCalls.filter(
                (c) => c.item.op !== "delete"
              );
              const deleteCalls = parsedResult.preview.manageCalls.filter(
                (c) => c.item.op === "delete"
              );
              const validDeleteCallIds = deleteCalls
                .filter((c) => c.valid && c.item.callId)
                .map((c) => c.item.callId!);

              return (
                <div
                  className="rounded-xl border p-3.5 space-y-3"
                  style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
                >
                  {nonDeleteCalls.length > 0 && (
                    <div className="space-y-2.5">
                      <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                        <span className="flex items-center gap-2 text-xs font-bold" style={{ color: fg }}>
                          <input
                            type="checkbox"
                            checked={selection.manageCalls}
                            onChange={(e) =>
                              setSelection((s) => ({ ...s, manageCalls: e.target.checked }))
                            }
                            className="accent-indigo-600 h-4 w-4 rounded cursor-pointer"
                          />
                          <PhoneCall className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                          <span>
                            تماس‌های اجباری اندروید ({toPersianDigits(nonDeleteCalls.length)} مورد)
                          </span>
                        </span>
                      </label>

                      <div className="space-y-2">
                        {nonDeleteCalls.map((callEntry, cIdx) => {
                          const steps = callEntry.item.steps || [];
                          return (
                            <div
                              key={`call-${cIdx}`}
                              className="rounded-xl border p-3 space-y-2 text-xs"
                              style={{
                                backgroundColor: surfaceBg,
                                borderColor: callEntry.valid ? cardBorder : "rgba(244, 63, 94, 0.4)",
                              }}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                                      callEntry.item.op === "add"
                                        ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-400"
                                        : "border-indigo-500/35 bg-indigo-500/10 text-indigo-400"
                                    }`}
                                  >
                                    {callEntry.item.op === "add" ? "+ تماس جدید" : "ویرایش تماس"}
                                  </span>
                                  <span className="font-bold truncate" style={{ color: fg }}>
                                    {callEntry.previewLabel}
                                  </span>
                                  {callEntry.existingTitle &&
                                    callEntry.item.title &&
                                    callEntry.existingTitle !== callEntry.item.title && (
                                      <span className="text-[11px] line-through opacity-55" style={{ color: fgMuted }}>
                                        ({callEntry.existingTitle})
                                      </span>
                                    )}
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5 text-[10px]" style={{ color: fgMuted }}>
                                  {callEntry.previewDetail && (
                                    <span className="px-2 py-0.5 rounded border" style={{ borderColor: cardBorder }}>
                                      {callEntry.previewDetail}
                                    </span>
                                  )}
                                  {typeof callEntry.preservedAudioCount === "number" &&
                                    callEntry.preservedAudioCount > 0 && (
                                      <span className="px-2 py-0.5 rounded border border-emerald-500/35 bg-emerald-500/10 text-emerald-400 font-semibold">
                                        {toPersianDigits(callEntry.preservedAudioCount)} صدای محلی حفظ می‌شود
                                      </span>
                                    )}
                                </div>
                              </div>

                              {!callEntry.valid && callEntry.warning ? (
                                <div className="text-[11px] text-rose-400">{callEntry.warning}</div>
                              ) : (
                                steps.length > 0 && (
                                  <div className="space-y-1 pt-1 border-t" style={{ borderColor: cardBorder }}>
                                    {steps.map((st, sIdx) => {
                                      const refInfo = callEntry.stepRefResolutions?.[sIdx];
                                      return (
                                        <div
                                          key={`call-${cIdx}-st-${sIdx}`}
                                          className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
                                        >
                                          <span className="truncate" style={{ color: fg }}>
                                            {toPersianDigits(sIdx + 1)}. {st.text}
                                          </span>
                                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]" style={{ color: fgMuted }}>
                                            <span>
                                              {st.step_type === "timer"
                                                ? `تایمر ${toPersianDigits(st.duration_minutes || 10)}د`
                                                : st.step_type === "guided_views"
                                                  ? "صفحات مجاز"
                                                  : "تایید"}
                                            </span>
                                            {refInfo && (
                                              <span
                                                className={`px-1.5 py-0.5 rounded border ${
                                                  refInfo.found
                                                    ? "border-indigo-500/35 bg-indigo-500/10 text-indigo-300"
                                                    : "border-rose-500/35 bg-rose-500/10 text-rose-400"
                                                }`}
                                              >
                                                {refInfo.found
                                                  ? `لینک: ${refInfo.resolvedTitle}`
                                                  : `مرجع نامعتبر (@ref:${refInfo.ref})`}
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {deleteCalls.length > 0 && (
                    <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 space-y-2.5">
                      <label className="flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none">
                        <span className="flex items-center gap-2 text-xs font-bold text-rose-400">
                          <input
                            type="checkbox"
                            disabled={validDeleteCallIds.length === 0}
                            checked={
                              selection.allowCallDeletes &&
                              validDeleteCallIds.length > 0 &&
                              validDeleteCallIds.every((id) =>
                                selection.selectedDeleteCallIds.includes(id)
                              )
                            }
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setSelection((s) => ({
                                ...s,
                                allowCallDeletes: checked,
                                selectedDeleteCallIds: checked ? [...validDeleteCallIds] : [],
                              }));
                            }}
                            className="accent-rose-500 h-4 w-4 rounded cursor-pointer"
                          />
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            حذف تماس‌های اجباری ({toPersianDigits(deleteCalls.length)} مورد)
                          </span>
                        </span>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md border border-rose-500/35 text-rose-300">
                          پیش‌فرض غیرفعال
                        </span>
                      </label>

                      <div className="space-y-1.5">
                        {deleteCalls.map((callEntry, cIdx) => {
                          const callId = callEntry.item.callId || "";
                          const isChecked =
                            callEntry.valid && selection.selectedDeleteCallIds.includes(callId);
                          return (
                            <label
                              key={`del-call-${cIdx}`}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 text-xs cursor-pointer"
                              style={{
                                backgroundColor: surfaceBg,
                                borderColor: isChecked
                                  ? "rgba(244, 63, 94, 0.55)"
                                  : "rgba(244, 63, 94, 0.25)",
                              }}
                            >
                              <div className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  disabled={!callEntry.valid}
                                  checked={isChecked}
                                  onChange={(e) => {
                                    if (!callId || !callEntry.valid) return;
                                    const checked = e.target.checked;
                                    setSelection((s) => {
                                      const nextIds = checked
                                        ? Array.from(new Set([...s.selectedDeleteCallIds, callId]))
                                        : s.selectedDeleteCallIds.filter((id) => id !== callId);
                                      return {
                                        ...s,
                                        allowCallDeletes: nextIds.length > 0,
                                        selectedDeleteCallIds: nextIds,
                                      };
                                    });
                                  }}
                                  className="accent-rose-500 h-4 w-4 rounded cursor-pointer disabled:opacity-40"
                                />
                                <Trash2 className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                                <span className="font-bold" style={{ color: fg }}>
                                  {callEntry.existingTitle || callEntry.previewLabel}
                                </span>
                              </div>
                              {!callEntry.valid && callEntry.warning && (
                                <span className="text-[11px] text-rose-400">{callEntry.warning}</span>
                              )}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* 2H-motivation. update_motivation (v2) */}
            {parsedResult.preview.updateMotivation && (() => {
              const mot = parsedResult.preview.updateMotivation;
              const hasNonDeleteMot = Boolean(
                mot.item.konkur_date ||
                  mot.item.final_exams_date ||
                  (mot.item.add_memories?.length ?? 0) > 0
              );
              const validDeleteMemIds = mot.deleteMemoriesInfo
                .filter((m) => m.found)
                .map((m) => m.id);

              return (
                <div
                  className="rounded-xl border p-3.5 space-y-3"
                  style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
                >
                  {hasNonDeleteMot && (
                    <div className="space-y-2.5">
                      <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                        <span className="flex items-center gap-2 text-xs font-bold" style={{ color: fg }}>
                          <input
                            type="checkbox"
                            checked={selection.updateMotivation}
                            onChange={(e) =>
                              setSelection((s) => ({ ...s, updateMotivation: e.target.checked }))
                            }
                            className="accent-indigo-600 h-4 w-4 rounded cursor-pointer"
                          />
                          <Heart className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                          <span>به‌روزرسانی بخش انگیزه و روزشمارها</span>
                        </span>
                      </label>

                      <div
                        className="rounded-xl border p-3 space-y-2 text-xs"
                        style={{ backgroundColor: surfaceBg, borderColor: cardBorder }}
                      >
                        {mot.item.konkur_date && (
                          <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums text-[11px]">
                            <span className="font-sans font-semibold" style={{ color: fgMuted }}>
                              تاریخ کنکور:
                            </span>
                            <span style={{ color: fgMuted }}>
                              {formatDateMoveLabel(mot.currentKonkurDate)}
                            </span>
                            <ArrowLeft className="h-3 w-3 text-indigo-400" />
                            <span className="font-bold text-indigo-400">
                              {formatDateMoveLabel(mot.item.konkur_date)}
                            </span>
                          </div>
                        )}

                        {mot.item.final_exams_date && (
                          <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums text-[11px]">
                            <span className="font-sans font-semibold" style={{ color: fgMuted }}>
                              تاریخ امتحانات نهایی:
                            </span>
                            <span style={{ color: fgMuted }}>
                              {formatDateMoveLabel(mot.currentFinalExamsDate)}
                            </span>
                            <ArrowLeft className="h-3 w-3 text-indigo-400" />
                            <span className="font-bold text-indigo-400">
                              {formatDateMoveLabel(mot.item.final_exams_date)}
                            </span>
                          </div>
                        )}

                        {mot.item.add_memories && mot.item.add_memories.length > 0 && (
                          <div className="space-y-1.5 pt-1">
                            <div className="text-[11px] font-semibold" style={{ color: fgMuted }}>
                              ثبت خاطره/نکته انگیزشی جدید ({toPersianDigits(mot.item.add_memories.length)} مورد):
                            </div>
                            {mot.item.add_memories.map((m, mIdx) => (
                              <div
                                key={mIdx}
                                className="rounded-lg border p-2 space-y-0.5"
                                style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
                              >
                                <div className="font-bold text-xs" style={{ color: fg }}>
                                  {m.title}
                                </div>
                                {m.description && (
                                  <div className="text-[11px]" style={{ color: fgMuted }}>
                                    {m.description}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {mot.deleteMemoriesInfo.length > 0 && (
                    <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 space-y-2.5">
                      <label className="flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none">
                        <span className="flex items-center gap-2 text-xs font-bold text-rose-400">
                          <input
                            type="checkbox"
                            disabled={validDeleteMemIds.length === 0}
                            checked={
                              selection.allowMotivationMemoryDeletes &&
                              validDeleteMemIds.length > 0 &&
                              validDeleteMemIds.every((id) =>
                                selection.selectedDeleteMemoryIds.includes(id)
                              )
                            }
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setSelection((s) => ({
                                ...s,
                                allowMotivationMemoryDeletes: checked,
                                selectedDeleteMemoryIds: checked ? [...validDeleteMemIds] : [],
                              }));
                            }}
                            className="accent-rose-500 h-4 w-4 rounded cursor-pointer"
                          />
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            حذف خاطرات انگیزشی ({toPersianDigits(mot.deleteMemoriesInfo.length)} مورد)
                          </span>
                        </span>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md border border-rose-500/35 text-rose-300">
                          پیش‌فرض غیرفعال
                        </span>
                      </label>

                      <div className="space-y-1.5">
                        {mot.deleteMemoriesInfo.map((mInfo, mIdx) => {
                          const isChecked =
                            mInfo.found && selection.selectedDeleteMemoryIds.includes(mInfo.id);
                          return (
                            <label
                              key={`del-mot-${mIdx}`}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 text-xs cursor-pointer"
                              style={{
                                backgroundColor: surfaceBg,
                                borderColor: isChecked
                                  ? "rgba(244, 63, 94, 0.55)"
                                  : "rgba(244, 63, 94, 0.25)",
                              }}
                            >
                              <div className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  disabled={!mInfo.found}
                                  checked={isChecked}
                                  onChange={(e) => {
                                    if (!mInfo.found) return;
                                    const checked = e.target.checked;
                                    setSelection((s) => {
                                      const nextIds = checked
                                        ? Array.from(
                                            new Set([...s.selectedDeleteMemoryIds, mInfo.id])
                                          )
                                        : s.selectedDeleteMemoryIds.filter((id) => id !== mInfo.id);
                                      return {
                                        ...s,
                                        allowMotivationMemoryDeletes: nextIds.length > 0,
                                        selectedDeleteMemoryIds: nextIds,
                                      };
                                    });
                                  }}
                                  className="accent-rose-500 h-4 w-4 rounded cursor-pointer disabled:opacity-40"
                                />
                                <Trash2 className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                                <span className="font-bold" style={{ color: fg }}>
                                  {mInfo.found ? mInfo.title || mInfo.id : mInfo.id}
                                </span>
                              </div>
                              {!mInfo.found && (
                                <span className="text-[11px] text-rose-400">
                                  خاطره با این شناسه یافت نشد
                                </span>
                              )}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* 2F. memory_updates */}
            {parsedResult.preview.memoryUpdates.length > 0 && (
              <div
                className="rounded-xl border p-3.5 space-y-3"
                style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
              >
                <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
                  <span className="flex items-center gap-2 text-xs font-bold" style={{ color: fg }}>
                    <input
                      type="checkbox"
                      checked={selection.memoryUpdates}
                      onChange={(e) =>
                        setSelection((s) => ({ ...s, memoryUpdates: e.target.checked }))
                      }
                      className="accent-indigo-600 h-4 w-4 rounded cursor-pointer"
                    />
                    <span>
                      به‌روزرسانی حافظه مربی ({toPersianDigits(parsedResult.preview.memoryUpdates.length)} تغییر)
                    </span>
                  </span>
                </label>

                <div className="space-y-2">
                  {parsedResult.preview.memoryUpdates.map((memEntry, mIdx) => {
                    const badge = getMemoryDiffBadge(memEntry.item, memEntry.oldConfidence);
                    return (
                      <div
                        key={mIdx}
                        className="rounded-xl border p-2.5 space-y-1.5"
                        style={{
                          backgroundColor: surfaceBg,
                          borderColor: memEntry.valid ? cardBorder : "rgba(244, 63, 94, 0.4)",
                        }}
                      >
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                          <span className={`px-2 py-0.5 rounded-md border font-bold ${badge.className}`}>
                            {badge.label}
                          </span>
                          <span
                            className="px-2 py-0.5 rounded-md border"
                            style={{ borderColor: cardBorder, color: fgMuted }}
                          >
                            {AI_MEMORY_CATEGORY_LABELS[memEntry.item.category]}
                          </span>
                          <span
                            className="px-2 py-0.5 rounded-md border font-mono tabular-nums"
                            style={{ borderColor: cardBorder, color: fg }}
                          >
                            {memEntry.oldConfidence !== undefined &&
                            memEntry.item.op !== "remove" &&
                            memEntry.oldConfidence !== memEntry.item.confidence
                              ? `${toPersianDigits(memEntry.oldConfidence)}/۱۰ ← ${toPersianDigits(memEntry.item.confidence)}/۱۰`
                              : `${toPersianDigits(memEntry.item.confidence)}/۱۰`}
                          </span>
                        </div>

                        {!memEntry.valid && memEntry.warning ? (
                          <div className="text-[11px] text-rose-400">{memEntry.warning}</div>
                        ) : (
                          <>
                            {memEntry.existingText &&
                              (memEntry.item.op === "remove" ||
                                memEntry.existingText !== memEntry.item.text) && (
                                <div className="text-[11px] line-through opacity-55" style={{ color: fgMuted }}>
                                  {memEntry.existingText}
                                </div>
                              )}
                            {memEntry.item.op !== "remove" && (
                              <div className="text-xs leading-relaxed" style={{ color: fg }}>
                                {memEntry.item.text}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Confirm / Cancel */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleApplyPatch()}
                disabled={applyingPatch || !hasAnySelectedPatchSection}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs font-bold text-white transition-colors disabled:opacity-40 cursor-pointer"
              >
                {applyingPatch ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                <span>
                  {applyingPatch ? "در حال اعمال..." : "تایید و اعمال نهایی روی برنامه"}
                </span>
              </button>

              <button
                type="button"
                onClick={handleCancelPatch}
                disabled={applyingPatch}
                className="inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors hover:bg-white/5 cursor-pointer"
                style={{ borderColor: cardBorder, color: fgMuted }}
              >
                <X className="h-3.5 w-3.5" />
                <span>لغو</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* ================================================================= */}
      {/* بخش ۳: مدیریت حافظه بلندمدت مربی (X/۱۰۰)                          */}
      {/* ================================================================= */}
      <section
        className="rounded-2xl border p-4 sm:p-5 space-y-4"
        style={{ backgroundColor: surfaceBg, borderColor: cardBorder }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-base font-bold flex items-center gap-2" style={{ color: fg }}>
              <Sparkles className="h-4.5 w-4.5 text-amber-400 shrink-0" />
              <span>
                مدیریت حافظه بلندمدت مربی ({toPersianDigits(memoryItems.length)}/
                {toPersianDigits(MAX_AI_MEMORY_ITEMS)})
              </span>
            </h2>
            <p className="text-xs leading-relaxed" style={{ color: fgMuted }}>
              الگوهای رفتاری، زمان‌سنجی‌ها، قول‌ها و حدس‌های مربی که بین دستگاه‌ها روی سرور همگام می‌ماند.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopyMemoryForOtherAi()}
              className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-white/5 cursor-pointer"
              style={{ borderColor: cardBorder, color: fg }}
            >
              {memoryCopied ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-indigo-400" />
              )}
              <span>{memoryCopied ? "کپی شد" : "کپی متن حافظه برای AI دیگر"}</span>
            </button>

            <button
              type="button"
              onClick={() => void loadMemory()}
              disabled={loadingMemory}
              title="همگام‌سازی مجدد حافظه از سرور"
              aria-label="همگام‌سازی مجدد حافظه از سرور"
              className="inline-flex items-center justify-center rounded-xl border h-8 w-8 transition-colors hover:bg-white/5 cursor-pointer disabled:opacity-50"
              style={{ borderColor: cardBorder, color: fgMuted }}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingMemory ? "animate-spin" : ""}`} />
            </button>

            <button
              type="button"
              onClick={() => setIsAddingMemory((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-bold text-white transition-colors cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>افزودن نکته</span>
            </button>
          </div>
        </div>

        {/* Manual Add Form */}
        {isAddingMemory && (
          <div
            className="rounded-xl border p-3.5 space-y-3"
            style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
          >
            <textarea
              value={newMemText}
              onChange={(e) => setNewMemText(e.target.value)}
              placeholder="متن نکته یا الگوی رفتاری (مثلاً: تست ریاضی دوشنبه معمولاً ۷۵ دقیقه طول می‌کشد)"
              rows={2}
              className="w-full rounded-xl border p-2.5 text-xs outline-none focus:ring-2 focus:ring-indigo-500/50 resize-y"
              style={{ backgroundColor: inputBg, borderColor: cardBorder, color: fg }}
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold" style={{ color: fgMuted }}>
                  دسته‌بندی
                </label>
                <EditorialSelect
                  value={newMemCategory}
                  onChange={setNewMemCategory}
                  ariaLabel="انتخاب دسته‌بندی نکته جدید"
                  isDark={isDark}
                  fg={fg}
                  fgMuted={fgMuted}
                  cardBorder={cardBorder}
                  options={CATEGORY_OPTIONS.map((cat) => ({
                    value: cat,
                    label: AI_MEMORY_CATEGORY_LABELS[cat],
                  }))}
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold" style={{ color: fgMuted }}>
                  وضعیت
                </label>
                <EditorialSelect
                  value={newMemStatus}
                  onChange={setNewMemStatus}
                  ariaLabel="انتخاب وضعیت نکته جدید"
                  isDark={isDark}
                  fg={fg}
                  fgMuted={fgMuted}
                  cardBorder={cardBorder}
                  options={STATUS_OPTIONS}
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold" style={{ color: fgMuted }}>
                  اطمینان ({toPersianDigits(newMemConfidence)}/۱۰)
                </label>
                <input
                  type="range"
                  min={1}
                  max={10}
                  value={newMemConfidence}
                  onChange={(e) => setNewMemConfidence(Number(e.target.value))}
                  className="w-full accent-indigo-600 cursor-pointer mt-1.5"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs cursor-pointer" style={{ color: fgMuted }}>
                <input
                  type="checkbox"
                  checked={newMemSensitive}
                  onChange={(e) => setNewMemSensitive(e.target.checked)}
                  className="accent-indigo-600 h-3.5 w-3.5 rounded cursor-pointer"
                />
                <span>نکته حساس (اولویت حفظ در فشرده‌سازی)</span>
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsAddingMemory(false)}
                  className="rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer hover:bg-white/5"
                  style={{ borderColor: cardBorder, color: fgMuted }}
                >
                  انصراف
                </button>
                <button
                  type="button"
                  onClick={() => void handleAddManualMemory()}
                  disabled={!newMemText.trim() || savingMemory}
                  className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3.5 py-1.5 text-xs font-bold text-white cursor-pointer disabled:opacity-40"
                >
                  ذخیره در حافظه
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Memory Items List */}
        {memoryItems.length === 0 ? (
          <div
            className="rounded-xl border p-6 text-center text-xs"
            style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder, color: fgMuted }}
          >
            {loadingMemory
              ? "در حال دریافت حافظه از سرور..."
              : "هنوز نکته‌ای در حافظه بلندمدت ثبت نشده است."}
          </div>
        ) : (
          <div className="space-y-2">
            {memoryItems.map((item) => {
              const isEditing = editingMemId === item.id;
              const isConfirmed = item.status === "confirmed";
              const canQuickConfirm = !(isConfirmed && item.confidence === 10);

              if (isEditing) {
                return (
                  <div
                    key={item.id}
                    className="rounded-xl border p-3 space-y-3"
                    style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
                  >
                    <textarea
                      value={editMemText}
                      onChange={(e) => setEditMemText(e.target.value)}
                      rows={2}
                      className="w-full rounded-xl border p-2.5 text-xs outline-none focus:ring-2 focus:ring-indigo-500/50 resize-y"
                      style={{ backgroundColor: inputBg, borderColor: cardBorder, color: fg }}
                    />
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs items-center">
                      <EditorialSelect
                        value={editMemCategory}
                        onChange={setEditMemCategory}
                        ariaLabel="انتخاب دسته‌بندی ویرایش نکته"
                        isDark={isDark}
                        fg={fg}
                        fgMuted={fgMuted}
                        cardBorder={cardBorder}
                        options={CATEGORY_OPTIONS.map((cat) => ({
                          value: cat,
                          label: AI_MEMORY_CATEGORY_LABELS[cat],
                        }))}
                      />

                      <EditorialSelect
                        value={editMemStatus}
                        onChange={setEditMemStatus}
                        ariaLabel="انتخاب وضعیت ویرایش نکته"
                        isDark={isDark}
                        fg={fg}
                        fgMuted={fgMuted}
                        cardBorder={cardBorder}
                        options={STATUS_OPTIONS}
                      />

                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-mono tabular-nums shrink-0" style={{ color: fgMuted }}>
                          {toPersianDigits(editMemConfidence)}/۱۰
                        </span>
                        <input
                          type="range"
                          min={1}
                          max={10}
                          value={editMemConfidence}
                          onChange={(e) => setEditMemConfidence(Number(e.target.value))}
                          className="w-full accent-indigo-600 cursor-pointer"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 text-xs cursor-pointer" style={{ color: fgMuted }}>
                        <input
                          type="checkbox"
                          checked={editMemSensitive}
                          onChange={(e) => setEditMemSensitive(e.target.checked)}
                          className="accent-indigo-600 h-3.5 w-3.5 rounded cursor-pointer"
                        />
                        <span>حساس</span>
                      </label>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingMemId(null)}
                          className="rounded-lg border px-3 py-1 text-xs cursor-pointer hover:bg-white/5"
                          style={{ borderColor: cardBorder, color: fgMuted }}
                        >
                          انصراف
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveEditedMemory()}
                          disabled={!editMemText.trim() || savingMemory}
                          className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1 text-xs font-bold text-white cursor-pointer disabled:opacity-40"
                        >
                          ذخیره
                        </button>
                      </div>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={item.id}
                  className="rounded-xl border p-3 space-y-2 transition-colors"
                  style={{ backgroundColor: subSurfaceBg, borderColor: cardBorder }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span
                        className="px-2 py-0.5 rounded-md border font-semibold"
                        style={{ borderColor: cardBorder, color: fg }}
                      >
                        {AI_MEMORY_CATEGORY_LABELS[item.category]}
                      </span>

                      <span
                        className="px-2 py-0.5 rounded-md border font-mono tabular-nums"
                        style={{ borderColor: cardBorder, color: fgMuted }}
                      >
                        {item.date}
                      </span>

                      <span
                        className={`px-2 py-0.5 rounded-md border font-bold ${
                          isConfirmed
                            ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                            : "bg-amber-500/15 text-amber-400 border-amber-500/30"
                        }`}
                      >
                        {isConfirmed ? "تاییدشده ✓" : "حدس AI"}
                      </span>

                      <span
                        className="px-2 py-0.5 rounded-md border font-mono tabular-nums font-bold"
                        style={{ borderColor: cardBorder, color: fg }}
                      >
                        {toPersianDigits(item.confidence)}/۱۰
                      </span>

                      {item.sensitive && (
                        <span className="px-2 py-0.5 rounded-md border border-rose-500/30 bg-rose-500/10 text-rose-400 font-semibold">
                          حساس
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      {canQuickConfirm && (
                        <button
                          type="button"
                          onClick={() => void handleConfirmMemoryItem(item.id)}
                          disabled={savingMemory}
                          title="تایید قطعی (۱۰/۱۰)"
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 px-2 py-1 text-[10px] font-bold text-emerald-400 transition-colors cursor-pointer disabled:opacity-40"
                        >
                          <Check className="h-3 w-3" />
                          <span>۱۰/۱۰</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => startEditMemoryItem(item)}
                        title="ویرایش نکته"
                        aria-label="ویرایش نکته"
                        className="inline-flex items-center justify-center rounded-lg border h-7 w-7 transition-colors hover:bg-white/5 cursor-pointer"
                        style={{ borderColor: cardBorder, color: fgMuted }}
                      >
                        <Edit3 className="h-3 w-3" />
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDeleteMemoryItem(item.id)}
                        disabled={savingMemory}
                        title="حذف نکته"
                        aria-label="حذف نکته"
                        className="inline-flex items-center justify-center rounded-lg border h-7 w-7 transition-colors hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer disabled:opacity-40"
                        style={{ borderColor: cardBorder, color: fgMuted }}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  <p className="text-xs leading-relaxed" style={{ color: fg }}>
                    {item.text}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
