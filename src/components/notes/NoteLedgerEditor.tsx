import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Calendar,
  Check,
  Plus,
  ReceiptText,
  RotateCcw,
  Scale,
  Trash2,
  X,
} from "lucide-react";
import { NoteLedgerItem, confirmAndDelete } from "@/lib/store";
import {
  applyAmountCommaBackspace,
  buildLedgerRowsWithBalance,
  computeDebtSummary,
  computeLedgerSummary,
  countMeaningfulAmountCharsBefore,
  extractLedgerItemTime,
  formatAmountInputLive,
  formatToman,
  formatTomanNumber,
  getAmountCaretIndexForCount,
  normalizeJalaliDatesInTitle,
  parseAmountExpression,
  parseJalaliDateFromTitle,
  parseJalaliDateInput,
  sortLedgerItemsChronologically,
} from "@/lib/noteLedger";
import {
  getGregorianToday,
  toPersianDigits,
  toShamsiShort,
  todayShamsiShort,
} from "@/lib/shamsi";
import ShamsiDatePicker from "@/components/shared/ShamsiDatePicker";

interface NoteLedgerEditorProps {
  noteId: string;
  noteType: "ledger" | "debt";
  draftTitle: string;
  onTitleChange: (title: string) => void;
  onTitleBlur: () => void;
  items: NoteLedgerItem[];
  onItemsChangeImmediate: (nextItems: NoteLedgerItem[]) => void;
  onItemsChangeDraft: (nextItems: NoteLedgerItem[]) => void;
  onFlush: () => void;
  onEditingLockChange?: (locked: boolean) => void;
  isFullscreen: boolean;
  isDark: boolean;
  fg: string;
  fgMuted: string;
  inputBg: string;
  borderHairline: string;
  cardSurface: string;
  hoverBgClass: string;
  panelBg: string;
}

type DebtFilterMode = "all" | "unsettled";

function buildLedgerTimestamp(gregDate?: string): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const timeStr = toPersianDigits(`${pad(now.getHours())}:${pad(now.getMinutes())}`);
  const dateLabel = gregDate ? toShamsiShort(gregDate) : todayShamsiShort();
  return `${dateLabel} · ${timeStr}`;
}

function generateLedgerItemId(): string {
  return `lg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export default function NoteLedgerEditor({
  noteId,
  noteType,
  draftTitle,
  onTitleChange,
  onTitleBlur,
  items,
  onItemsChangeImmediate,
  onItemsChangeDraft,
  onFlush,
  onEditingLockChange,
  isFullscreen,
  isDark,
  fg,
  fgMuted,
  inputBg,
  borderHairline,
  cardSurface,
  hoverBgClass,
  panelBg,
}: NoteLedgerEditorProps) {
  const isDebtMode = noteType === "debt";

  const [filterMode, setFilterMode] = useState<DebtFilterMode>("all");
  const [newDesc, setNewDesc] = useState("");
  const [newAmountRaw, setNewAmountRaw] = useState("");
  const [newDateRaw, setNewDateRaw] = useState("");
  const [newDatePickerOpen, setNewDatePickerOpen] = useState(false);
  const [newKind, setNewKind] = useState<"income" | "expense">("expense");
  const [entryError, setEntryError] = useState<string | null>(null);
  const [dateError, setDateError] = useState<string | null>(null);

  const [editingAmountId, setEditingAmountId] = useState<string | null>(null);
  const [editingAmountText, setEditingAmountText] = useState("");

  const [editingDateId, setEditingDateId] = useState<string | null>(null);
  const [editingDateText, setEditingDateText] = useState("");
  const [editingDateError, setEditingDateError] = useState<string | null>(null);

  const [undoDeleted, setUndoDeleted] = useState<{
    item: NoteLedgerItem;
    index: number;
  } | null>(null);

  const descInputRef = useRef<HTMLInputElement>(null);
  const newAmountInputRef = useRef<HTMLInputElement>(null);
  const inlineAmountInputRef = useRef<HTMLInputElement>(null);
  const inlineDateInputRef = useRef<HTMLInputElement>(null);
  const quickAddDateInputRef = useRef<HTMLInputElement>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setFilterMode("all");
    setNewDesc("");
    setNewAmountRaw("");
    setNewDateRaw("");
    setNewDatePickerOpen(false);
    setEntryError(null);
    setDateError(null);
    setEditingAmountId(null);
    setEditingAmountText("");
    setEditingDateId(null);
    setEditingDateText("");
    setEditingDateError(null);
    setUndoDeleted(null);
  }, [noteId, noteType]);

  useEffect(() => {
    const isInlineActive =
      editingDateId !== null || editingAmountId !== null || newDatePickerOpen;
    onEditingLockChange?.(isInlineActive);
  }, [editingDateId, editingAmountId, newDatePickerOpen, onEditingLockChange]);

  useEffect(() => {
    return () => {
      onEditingLockChange?.(false);
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, [onEditingLockChange]);

  useEffect(() => {
    const handleDirectionShortcut = (e: KeyboardEvent) => {
      if (e.isComposing || e.getModifierState?.("AltGraph")) return;
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.code === "Digit1" || e.code === "Numpad1") {
        e.preventDefault();
        setNewKind("income");
      } else if (e.code === "Digit2" || e.code === "Numpad2") {
        e.preventDefault();
        setNewKind("expense");
      }
    };
    window.addEventListener("keydown", handleDirectionShortcut);
    return () => window.removeEventListener("keydown", handleDirectionShortcut);
  }, []);

  const todayGreg = getGregorianToday();
  const todayShamsiLabel = toShamsiShort(todayGreg);

  const ledgerSummary = useMemo(() => computeLedgerSummary(items), [items]);
  const debtSummary = useMemo(() => computeDebtSummary(items), [items]);

  const evaluatedPreview = useMemo(() => {
    const trimmed = newAmountRaw.trim();
    if (!trimmed) return null;
    const val = parseAmountExpression(trimmed);
    const hasOperator = /[+\-*/×÷]/.test(trimmed);
    if (val !== null && hasOperator) {
      return val;
    }
    return null;
  }, [newAmountRaw]);

  const inlineEvaluatedPreview = useMemo(() => {
    const trimmed = editingAmountText.trim();
    if (!trimmed) return null;
    const val = parseAmountExpression(trimmed);
    const hasOperator = /[+\-*/×÷]/.test(trimmed);
    if (val !== null && hasOperator) {
      return val;
    }
    return null;
  }, [editingAmountText]);

  const quickAddPickerValue = useMemo(() => {
    if (!newDateRaw.trim()) return "";
    const parsed = parseJalaliDateInput(newDateRaw, todayGreg);
    return parsed.gregDate ?? "";
  }, [newDateRaw, todayGreg]);

  const rowsWithMeta = useMemo(() => {
    const chronologicalNewestFirst = buildLedgerRowsWithBalance(items, {
      order: "desc",
    });
    if (!isDebtMode) return chronologicalNewestFirst;
    return chronologicalNewestFirst.filter((entry) =>
      filterMode === "unsettled" ? !entry.item.settled : true
    );
  }, [items, filterMode, isDebtMode]);

  const titleHasDate = useMemo(
    () => Boolean(parseJalaliDateFromTitle(draftTitle)),
    [draftTitle]
  );

  const handleAddTransaction = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const freshToday = getGregorianToday();
    const hadCustomDate = newDateRaw.trim().length > 0;
    const parsedDate = parseJalaliDateInput(newDateRaw, freshToday);
    if (parsedDate.error || !parsedDate.gregDate) {
      const msg = parsedDate.error || "تاریخ شمسی نامعتبر است";
      setDateError(msg);
      setEntryError(msg);
      return;
    }

    const parsedAmount = parseAmountExpression(newAmountRaw);
    if (parsedAmount === null) {
      setEntryError("مبلغ معتبر وارد کنید (مثلاً ۱۵۰,۰۰۰ یا 3*150,000)");
      return;
    }

    const fallbackDesc = isDebtMode
      ? newKind === "income"
        ? "طلب"
        : "بدهی"
      : newKind === "income"
        ? "ورودی"
        : "خروجی";

    const entryDate = parsedDate.gregDate;
    const nextItem: NoteLedgerItem = {
      id: generateLedgerItemId(),
      description: newDesc.trim() || fallbackDesc,
      amount: parsedAmount,
      kind: newKind,
      settled: isDebtMode ? false : true,
      entry_date: entryDate,
      timestamp:
        entryDate === freshToday
          ? buildLedgerTimestamp(entryDate)
          : toShamsiShort(entryDate),
    };

    const nextItems = sortLedgerItemsChronologically([...items, nextItem]);
    onItemsChangeImmediate(nextItems);
    setNewDesc("");
    setNewAmountRaw("");
    if (hadCustomDate) {
      setNewDateRaw(toShamsiShort(entryDate));
    }
    setDateError(null);
    setEntryError(null);
    requestAnimationFrame(() => descInputRef.current?.focus());
  };

  const commitInlineDateGreg = (item: NoteLedgerItem, gregDate: string) => {
    const existingTime = extractLedgerItemTime(item.timestamp);
    const nextStamp = existingTime
      ? `${toShamsiShort(gregDate)} · ${existingTime}`
      : toShamsiShort(gregDate);
    const nextItems = sortLedgerItemsChronologically(
      items.map((it) =>
        it.id === item.id
          ? { ...it, entry_date: gregDate, timestamp: nextStamp }
          : it
      )
    );
    onItemsChangeImmediate(nextItems);
    setEditingDateId(null);
    setEditingDateText("");
    setEditingDateError(null);
  };

  const commitInlineDateText = (item: NoteLedgerItem) => {
    const parsed = parseJalaliDateInput(editingDateText);
    if (parsed.error || !parsed.gregDate) {
      setEditingDateError(parsed.error || "تاریخ نامعتبر است");
      return;
    }
    commitInlineDateGreg(item, parsed.gregDate);
  };

  const handleToggleSettled = (itemId: string) => {
    if (!isDebtMode) return;
    const nowStamp = buildLedgerTimestamp();
    const nextItems = items.map((it) => {
      if (it.id !== itemId) return it;
      const nextSettled = !it.settled;
      if (nextSettled) {
        return { ...it, settled: true, settled_at: nowStamp };
      }
      const { settled_at: _removed, ...rest } = it;
      return { ...rest, settled: false };
    });
    onItemsChangeImmediate(nextItems);
  };

  const handleDescriptionChange = (itemId: string, value: string) => {
    const nextItems = items.map((it) =>
      it.id === itemId ? { ...it, description: value } : it
    );
    onItemsChangeDraft(nextItems);
  };

  const commitInlineAmount = (item: NoteLedgerItem) => {
    if (editingAmountId !== item.id) return;
    const parsed = parseAmountExpression(editingAmountText);
    setEditingAmountId(null);
    setEditingAmountText("");
    if (parsed !== null && parsed !== item.amount) {
      const nextItems = items.map((it) =>
        it.id === item.id ? { ...it, amount: parsed } : it
      );
      onItemsChangeImmediate(nextItems);
    }
  };

  const handleNewAmountChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const rawCaret = e.target.selectionStart ?? raw.length;
    const meaningfulCount = countMeaningfulAmountCharsBefore(raw, rawCaret);
    const formatted = formatAmountInputLive(raw);
    const nextCaret = getAmountCaretIndexForCount(formatted, meaningfulCount);

    setNewAmountRaw(formatted);
    if (entryError) setEntryError(null);

    requestAnimationFrame(() => {
      const input = newAmountInputRef.current;
      if (input && document.activeElement === input) {
        input.setSelectionRange(nextCaret, nextCaret);
      }
    });
  };

  const handleQuickAddEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (
      !e.nativeEvent.isComposing &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !e.shiftKey &&
      (e.code === "Enter" || e.code === "NumpadEnter")
    ) {
      e.preventDefault();
      if (newDatePickerOpen) {
        setNewDatePickerOpen(false);
      }
      handleAddTransaction();
    }
  };

  const handleNewAmountKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (
      !e.nativeEvent.isComposing &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !e.shiftKey &&
      (e.code === "Enter" || e.code === "NumpadEnter")
    ) {
      e.preventDefault();
      handleAddTransaction();
      return;
    }
    if (e.key !== "Backspace") return;
    const input = e.currentTarget;
    const selStart = input.selectionStart ?? 0;
    const selEnd = input.selectionEnd ?? selStart;
    const handled = applyAmountCommaBackspace(newAmountRaw, selStart, selEnd);
    if (!handled) return;

    e.preventDefault();
    setNewAmountRaw(handled.nextValue);
    if (entryError) setEntryError(null);
    requestAnimationFrame(() => {
      const target = newAmountInputRef.current;
      if (target && document.activeElement === target) {
        target.setSelectionRange(handled.nextCaret, handled.nextCaret);
      }
    });
  };

  const handleInlineAmountChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const rawCaret = e.target.selectionStart ?? raw.length;
    const meaningfulCount = countMeaningfulAmountCharsBefore(raw, rawCaret);
    const formatted = formatAmountInputLive(raw);
    const nextCaret = getAmountCaretIndexForCount(formatted, meaningfulCount);

    setEditingAmountText(formatted);

    requestAnimationFrame(() => {
      const input = inlineAmountInputRef.current;
      if (input && document.activeElement === input) {
        input.setSelectionRange(nextCaret, nextCaret);
      }
    });
  };

  const handleInlineAmountKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    item: NoteLedgerItem
  ) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commitInlineAmount(item);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setEditingAmountId(null);
      setEditingAmountText("");
      return;
    }
    if (e.key === "Backspace") {
      const input = e.currentTarget;
      const selStart = input.selectionStart ?? 0;
      const selEnd = input.selectionEnd ?? selStart;
      const handled = applyAmountCommaBackspace(editingAmountText, selStart, selEnd);
      if (handled) {
        e.preventDefault();
        setEditingAmountText(handled.nextValue);
        requestAnimationFrame(() => {
          const target = inlineAmountInputRef.current;
          if (target && document.activeElement === target) {
            target.setSelectionRange(handled.nextCaret, handled.nextCaret);
          }
        });
      }
    }
  };

  const handleDeleteRow = (item: NoteLedgerItem, index: number) => {
    const label = `${isDebtMode ? "ردیف طلب/بدهی" : "ردیف دخل و خرج"}: ${item.description || "بدون شرح"} (${formatToman(item.amount)})`;
    confirmAndDelete(label, () => {
      const nextItems = items.filter((it) => it.id !== item.id);
      onItemsChangeImmediate(nextItems);
      setUndoDeleted({ item, index });
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
      undoTimerRef.current = setTimeout(() => {
        setUndoDeleted(null);
      }, 5000);
    });
  };

  const handleUndoDelete = () => {
    if (!undoDeleted) return;
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    const nextItems = [...items];
    const insertAt = Math.max(0, Math.min(undoDeleted.index, nextItems.length));
    nextItems.splice(insertAt, 0, undoDeleted.item);
    onItemsChangeImmediate(sortLedgerItemsChronologically(nextItems));
    setUndoDeleted(null);
  };

  const activeNetColor = isDebtMode
    ? debtSummary.openNetBalance >= 0
      ? "#10b981"
      : "#f43f5e"
    : ledgerSummary.netBalance >= 0
      ? "#10b981"
      : "#f43f5e";

  const defaultUntitledTitles = new Set([
    "دفتر حساب جدید",
    "دفتر دخل و خرج جدید",
    "دفتر طلب و بدهی جدید",
    "یادداشت جدید",
  ]);

  const renderRowDateEditor = (item: NoteLedgerItem, resolvedDate: string) => {
    const rowJalali = toShamsiShort(resolvedDate);
    const timePart = extractLedgerItemTime(item.timestamp);
    const isEditingThisDate = editingDateId === item.id;

    return (
      <ShamsiDatePicker
        value={resolvedDate}
        open={isEditingThisDate}
        onOpenChange={(nextOpen) => {
          if (nextOpen) {
            setEditingDateId(item.id);
            setEditingDateText(rowJalali);
            setEditingDateError(null);
            requestAnimationFrame(() => {
              inlineDateInputRef.current?.focus();
              inlineDateInputRef.current?.select();
            });
          } else {
            setEditingDateId(null);
            setEditingDateText("");
            setEditingDateError(null);
          }
        }}
        onChange={(gregDate) => commitInlineDateGreg(item, gregDate)}
        accentColorClass={isDebtMode ? "amber" : "indigo"}
        popoverAlign="left"
        buttonTitle="کلیک برای ویرایش تاریخ"
        triggerClassName="inline-flex items-center gap-1 rounded-md px-1 -mx-1 py-0.5 text-[11px] font-mono tabular-nums hover:underline cursor-pointer transition-colors"
        triggerContent={
          <span
            className="inline-flex items-center gap-1"
            style={{ color: fg }}
          >
            <span>{rowJalali}</span>
            {timePart && (
              <span className="text-[10px] opacity-55" style={{ color: fgMuted }}>
                · {timePart}
              </span>
            )}
          </span>
        }
        headerContent={
          <div className="space-y-1.5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-1 text-[10px] font-semibold" style={{ color: fgMuted }}>
              <span>ویرایش تاریخ ردیف</span>
              <span>خالی = امروز ({todayShamsiLabel})</span>
            </div>
            <div className="flex items-center gap-1">
              <div
                className={`flex-1 flex items-center gap-1 rounded-lg px-2 py-1.5 border min-w-0 ${
                  editingDateError ? "border-rose-500/70" : ""
                }`}
                style={{
                  backgroundColor: inputBg,
                  borderColor: editingDateError ? undefined : borderHairline,
                }}
              >
                <input
                  ref={inlineDateInputRef}
                  type="text"
                  inputMode="text"
                  dir={editingDateText ? "ltr" : "rtl"}
                  value={editingDateText}
                  onChange={(e) => {
                    const input = e.currentTarget;
                    const selStart = input.selectionStart;
                    const selEnd = input.selectionEnd;
                    const normalized = toPersianDigits(input.value);
                    setEditingDateText(normalized);
                    if (editingDateError) setEditingDateError(null);
                    if (normalized !== input.value && selStart !== null && selEnd !== null) {
                      requestAnimationFrame(() => {
                        const target = inlineDateInputRef.current ?? input;
                        if (document.activeElement === target) {
                          target.setSelectionRange(selStart, selEnd);
                        }
                      });
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitInlineDateText(item);
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      setEditingDateId(null);
                      setEditingDateText("");
                      setEditingDateError(null);
                    }
                  }}
                  placeholder={`امروز (${todayShamsiLabel})`}
                  className={`w-full min-w-0 bg-transparent outline-none text-xs font-mono tabular-nums ${
                    editingDateText ? "text-left" : "text-right"
                  }`}
                  style={{ color: fg }}
                />
                {editingDateText.trim() !== "" && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingDateText("");
                      setEditingDateError(null);
                      inlineDateInputRef.current?.focus();
                    }}
                    className="p-0.5 rounded hover:bg-rose-500/15 text-zinc-400 hover:text-rose-400 transition-colors cursor-pointer shrink-0"
                    title="پاک کردن به تاریخ امروز"
                    aria-label="پاک کردن تاریخ"
                  >
                    <X className="h-3 w-3" strokeWidth={1.75} />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => commitInlineDateText(item)}
                className="p-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white transition-colors cursor-pointer shrink-0"
                title="ثبت تاریخ"
                aria-label="ثبت تاریخ"
              >
                <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
            </div>
            {editingDateError && (
              <p className="text-[10px] text-rose-400 font-medium">{editingDateError}</p>
            )}
          </div>
        }
      />
    );
  };

  return (
    <div
      className={
        isFullscreen
          ? "max-w-4xl mx-auto w-full flex flex-col space-y-4 pb-16"
          : "max-w-4xl mx-auto w-full flex flex-col space-y-4 pb-10"
      }
    >
      {/* Title Row with explicit type indicator */}
      <div
        className="flex items-center gap-2 border-b pb-2.5"
        style={{ borderColor: borderHairline }}
      >
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-semibold shrink-0 select-none cursor-default ${
            isDebtMode
              ? isDark
                ? "border-amber-500/30 bg-amber-500/10 text-amber-400"
                : "border-amber-300 bg-amber-50 text-amber-700"
              : isDark
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                : "border-emerald-300 bg-emerald-50 text-emerald-700"
          }`}
        >
          {isDebtMode ? (
            <Scale className="h-3 w-3 shrink-0" strokeWidth={1.75} />
          ) : (
            <ReceiptText className="h-3 w-3 shrink-0" strokeWidth={1.75} />
          )}
          <span>{isDebtMode ? "طلب و بدهی" : "دخل و خرج"}</span>
        </span>

        <input
          type="text"
          value={draftTitle}
          onChange={(e) => {
            const input = e.currentTarget;
            const selStart = input.selectionStart;
            const selEnd = input.selectionEnd;
            const normalized = normalizeJalaliDatesInTitle(input.value);
            onTitleChange(normalized);
            if (normalized !== input.value && selStart !== null && selEnd !== null) {
              requestAnimationFrame(() => {
                if (document.activeElement === input) {
                  input.setSelectionRange(selStart, selEnd);
                }
              });
            }
          }}
          onBlur={onTitleBlur}
          placeholder={
            isDebtMode
              ? "عنوان دفتر طلب و بدهی (مثلاً حساب‌های شخصی)..."
              : "عنوان دفتر دخل و خرج (مثلاً ۱۴۰۵/۰۹/۱۸)..."
          }
          className={`flex-1 min-w-0 bg-transparent font-bold outline-none tracking-tight ${
            isFullscreen ? "text-xl" : "text-lg"
          }`}
          style={{ color: fg }}
        />

        {!titleHasDate && (
          <button
            type="button"
            onClick={() => {
              const today = todayShamsiShort();
              const trimmed = draftTitle.trim();
              const nextTitle =
                trimmed && !defaultUntitledTitles.has(trimmed)
                  ? `${today} - ${trimmed}`
                  : today;
              onTitleChange(nextTitle);
              requestAnimationFrame(() => onFlush());
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium shrink-0 cursor-pointer transition-colors ${hoverBgClass}`}
            style={{ borderColor: borderHairline, color: fgMuted }}
            title="درج تاریخ شمسی امروز در عنوان برای مرتب‌سازی خودکار"
          >
            <Calendar className="h-3 w-3 text-indigo-400" strokeWidth={1.75} />
            <span>تاریخ امروز</span>
          </button>
        )}
      </div>

      {/* Top 3-Metric Summary Strip */}
      {!isDebtMode ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div
            className="rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2"
            style={{ borderColor: borderHairline, backgroundColor: cardSurface }}
          >
            <span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: fgMuted }}>
              <ArrowDownLeft className="h-3.5 w-3.5 text-emerald-500" strokeWidth={1.75} />
              <span>جمع ورودی (+)</span>
            </span>
            <span dir="ltr" className="text-sm font-bold font-mono tabular-nums text-emerald-500">
              +{formatTomanNumber(ledgerSummary.totalIncome)}{" "}
              <span className="text-[11px] font-sans font-medium opacity-80">تومان</span>
            </span>
          </div>

          <div
            className="rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2"
            style={{ borderColor: borderHairline, backgroundColor: cardSurface }}
          >
            <span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: fgMuted }}>
              <ArrowUpRight className="h-3.5 w-3.5 text-rose-500" strokeWidth={1.75} />
              <span>جمع خروجی (–)</span>
            </span>
            <span dir="ltr" className="text-sm font-bold font-mono tabular-nums text-rose-500">
              −{formatTomanNumber(ledgerSummary.totalExpense)}{" "}
              <span className="text-[11px] font-sans font-medium opacity-80">تومان</span>
            </span>
          </div>

          <div
            className="rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2"
            style={{ borderColor: borderHairline, backgroundColor: cardSurface }}
          >
            <span className="text-xs font-semibold" style={{ color: fgMuted }}>
              تراز دخل و خرج
            </span>
            <span
              dir="ltr"
              className="text-sm font-extrabold font-mono tabular-nums"
              style={{ color: activeNetColor }}
            >
              {formatToman(ledgerSummary.netBalance, { signed: true, includeUnit: false })}{" "}
              <span className="text-[11px] font-sans font-medium opacity-80">تومان</span>
            </span>
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div
              className="rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2"
              style={{ borderColor: borderHairline, backgroundColor: cardSurface }}
            >
              <span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: fgMuted }}>
                <ArrowDownLeft className="h-3.5 w-3.5 text-emerald-500" strokeWidth={1.75} />
                <span>طلب باز (بستانکار)</span>
              </span>
              <span dir="ltr" className="text-sm font-bold font-mono tabular-nums text-emerald-500">
                +{formatTomanNumber(debtSummary.openCredit)}{" "}
                <span className="text-[11px] font-sans font-medium opacity-80">تومان</span>
              </span>
            </div>

            <div
              className="rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2"
              style={{ borderColor: borderHairline, backgroundColor: cardSurface }}
            >
              <span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: fgMuted }}>
                <ArrowUpRight className="h-3.5 w-3.5 text-rose-500" strokeWidth={1.75} />
                <span>بدهی باز (بدهکار)</span>
              </span>
              <span dir="ltr" className="text-sm font-bold font-mono tabular-nums text-rose-500">
                −{formatTomanNumber(debtSummary.openDebt)}{" "}
                <span className="text-[11px] font-sans font-medium opacity-80">تومان</span>
              </span>
            </div>

            <div
              className="rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2"
              style={{ borderColor: borderHairline, backgroundColor: cardSurface }}
            >
              <span className="text-xs font-semibold" style={{ color: fgMuted }}>
                تراز خالص باز (طلب − بدهی)
              </span>
              <span
                dir="ltr"
                className="text-sm font-extrabold font-mono tabular-nums"
                style={{ color: activeNetColor }}
              >
                {formatToman(debtSummary.openNetBalance, { signed: true, includeUnit: false })}{" "}
                <span className="text-[11px] font-sans font-medium opacity-80">تومان</span>
              </span>
            </div>
          </div>

          {/* Debt Filter Strip & Subtle Settled Note */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              className="inline-flex items-center p-0.5 rounded-xl border"
              style={{ borderColor: borderHairline, backgroundColor: inputBg }}
              role="group"
              aria-label="فیلتر ردیف‌های طلب و بدهی"
            >
              <button
                type="button"
                onClick={() => setFilterMode("all")}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  filterMode === "all"
                    ? isDark
                      ? "bg-indigo-500/20 text-indigo-300"
                      : "bg-indigo-100 text-indigo-700"
                    : hoverBgClass
                }`}
                style={filterMode === "all" ? undefined : { color: fgMuted }}
              >
                همه ({toPersianDigits(items.length)})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode("unsettled")}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  filterMode === "unsettled"
                    ? isDark
                      ? "bg-amber-500/20 text-amber-300"
                      : "bg-amber-100 text-amber-700"
                    : hoverBgClass
                }`}
                style={filterMode === "unsettled" ? undefined : { color: fgMuted }}
              >
                تسویه‌نشده‌ها ({toPersianDigits(debtSummary.openCount)})
              </button>
            </div>

            {debtSummary.settledCount > 0 && (
              <div
                className="text-[11px] flex items-center gap-1.5 opacity-80"
                style={{ color: fgMuted }}
              >
                <span className="text-emerald-500 font-semibold">
                  تسویه‌شده: {toPersianDigits(debtSummary.settledCount)} مورد
                </span>
                <span className="opacity-45">·</span>
                <span className="font-mono tabular-nums">
                  {formatToman(debtSummary.settledTotal)}
                </span>
              </div>
            )}
          </div>
        </>
      )}

      {/* Quick-Add Entry Bar (ONLY place where direction `kind` is chosen) */}
      <form
        onSubmit={handleAddTransaction}
        className="@container rounded-xl border p-2.5 space-y-2"
        style={{ borderColor: borderHairline, backgroundColor: panelBg }}
      >
        <div className="grid grid-cols-1 @[480px]:grid-cols-12 @[820px]:grid-cols-[auto_minmax(145px,1fr)_172px_minmax(225px,245px)] items-center gap-2">
          {/* Direction Segmented Toggle */}
          <div
            className="col-span-1 @[480px]:col-span-6 @[640px]:col-span-4 @[820px]:col-span-1 grid grid-cols-2 @[820px]:inline-flex items-center p-0.5 rounded-xl border h-9 w-full @[820px]:w-auto shrink-0"
            style={{ borderColor: borderHairline, backgroundColor: inputBg }}
          >
            <button
              type="button"
              onClick={() => setNewKind("income")}
              title={isDebtMode ? "طلب (Alt + 1)" : "ورودی (Alt + 1)"}
              className={`h-full flex items-center justify-center px-2.5 rounded-[10px] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                newKind === "income"
                  ? "bg-emerald-500/20 text-emerald-500"
                  : hoverBgClass
              }`}
              style={newKind === "income" ? undefined : { color: fgMuted }}
            >
              {isDebtMode ? "بستانکارم (طلب)" : "[+] ورودی"}
            </button>
            <button
              type="button"
              onClick={() => setNewKind("expense")}
              title={isDebtMode ? "بدهی (Alt + 2)" : "خروجی (Alt + 2)"}
              className={`h-full flex items-center justify-center px-2.5 rounded-[10px] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                newKind === "expense"
                  ? "bg-rose-500/20 text-rose-500"
                  : hoverBgClass
              }`}
              style={newKind === "expense" ? undefined : { color: fgMuted }}
            >
              {isDebtMode ? "بدهکارم (بدهی)" : "[−] خروجی"}
            </button>
          </div>

          {/* Description Input */}
          <input
            ref={descInputRef}
            type="text"
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            onKeyDown={handleQuickAddEnter}
            placeholder={
              isDebtMode ? "نام طرف حساب یا شرح طلب/بدهی..." : "شرح تراکنش..."
            }
            className="col-span-1 @[480px]:col-span-6 @[640px]:col-span-8 @[820px]:col-span-1 w-full min-w-0 h-9 rounded-xl px-3 text-xs outline-none border"
            style={{ backgroundColor: inputBg, borderColor: borderHairline, color: fg }}
          />

          {/* Compact Date Input (Empty = Today) + ShamsiDatePicker */}
          <div
            className={`col-span-1 @[480px]:col-span-5 @[820px]:col-span-1 flex items-center gap-1 rounded-xl px-2.5 h-9 border w-full min-w-0 ${
              dateError ? "border-rose-500/70" : ""
            }`}
            style={{
              backgroundColor: inputBg,
              borderColor: dateError ? undefined : borderHairline,
            }}
          >
            <input
              ref={quickAddDateInputRef}
              type="text"
              inputMode="text"
              dir={newDateRaw ? "ltr" : "rtl"}
              value={newDateRaw}
              onChange={(e) => {
                const input = e.currentTarget;
                const selStart = input.selectionStart;
                const selEnd = input.selectionEnd;
                const normalized = toPersianDigits(input.value);
                setNewDateRaw(normalized);
                if (dateError) setDateError(null);
                if (entryError) setEntryError(null);
                if (normalized !== input.value && selStart !== null && selEnd !== null) {
                  requestAnimationFrame(() => {
                    const target = quickAddDateInputRef.current ?? input;
                    if (document.activeElement === target) {
                      target.setSelectionRange(selStart, selEnd);
                    }
                  });
                }
              }}
              onKeyDown={handleQuickAddEnter}
              placeholder={`امروز (${todayShamsiLabel})`}
              aria-label="تاریخ"
              title="تاریخ شمسی (مثال: ۱۴۰۵/۰۹/۱۵، ۹/۱۵ یا ۱۵ — خالی = امروز)"
              className={`w-full min-w-0 h-full bg-transparent outline-none text-xs font-mono tabular-nums ${
                newDateRaw ? "text-left" : "text-right"
              }`}
              style={{ color: fg }}
            />
            {newDateRaw.trim() !== "" && (
              <button
                type="button"
                onClick={() => {
                  setNewDateRaw("");
                  setDateError(null);
                  setEntryError(null);
                }}
                className="h-6 w-6 flex items-center justify-center rounded-lg hover:bg-rose-500/15 text-zinc-400 hover:text-rose-400 transition-colors cursor-pointer shrink-0"
                title="پاک کردن تاریخ (پیش‌فرض امروز)"
                aria-label="بازگشت به تاریخ امروز"
              >
                <X className="h-3 w-3" strokeWidth={1.75} />
              </button>
            )}
            <ShamsiDatePicker
              variant="icon"
              value={quickAddPickerValue}
              open={newDatePickerOpen}
              onOpenChange={setNewDatePickerOpen}
              onChange={(gregDate) => {
                setNewDateRaw(toShamsiShort(gregDate));
                setDateError(null);
                setEntryError(null);
              }}
              accentColorClass={isDebtMode ? "amber" : "indigo"}
              popoverAlign="left"
              triggerClassName="h-6 w-6 flex items-center justify-center rounded-lg transition-colors cursor-pointer hover:bg-indigo-500/15 text-indigo-400 shrink-0"
              buttonTitle="انتخاب تاریخ از تقویم شمسی"
            />
          </div>

          {/* Amount Input (supports Persian/English digits & simple math like 3*150000) */}
          <div className="col-span-1 @[480px]:col-span-7 @[820px]:col-span-1 flex items-center gap-1.5 w-full min-w-0">
            <div
              className="flex-1 flex items-center gap-1.5 rounded-xl px-3 h-9 border min-w-0"
              style={{ backgroundColor: inputBg, borderColor: borderHairline }}
            >
              <input
                ref={newAmountInputRef}
                type="text"
                inputMode="text"
                dir="ltr"
                value={newAmountRaw}
                onChange={handleNewAmountChange}
                onKeyDown={handleNewAmountKeyDown}
                onBlur={() => {
                  if (evaluatedPreview !== null) {
                    setNewAmountRaw(formatAmountInputLive(String(evaluatedPreview)));
                  }
                }}
                placeholder="مبلغ (یا 3*150,000)"
                className="w-full min-w-0 h-full bg-transparent outline-none text-xs font-mono tabular-nums text-left"
                style={{ color: fg }}
              />
              <span className="text-[10px] shrink-0 opacity-65" style={{ color: fgMuted }}>
                تومان
              </span>
            </div>

            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1 px-3.5 h-9 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-[0.99] text-white text-xs font-semibold transition-all cursor-pointer shrink-0"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>ثبت</span>
            </button>
          </div>
        </div>

        {(evaluatedPreview !== null || entryError) && (
          <div className="flex items-center justify-between px-1 text-[11px]">
            {entryError ? (
              <span className="text-rose-400 font-medium">{entryError}</span>
            ) : (
              <span
                className="font-mono tabular-nums opacity-85"
                style={{ color: fgMuted }}
              >
                = {formatToman(evaluatedPreview!)}
              </span>
            )}
          </div>
        )}
      </form>

      {/* Undo Delete Banner */}
      {undoDeleted && (
        <div
          className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl border text-xs"
          style={{
            borderColor: borderHairline,
            backgroundColor: cardSurface,
            color: fg,
          }}
        >
          <span className="truncate">
            ردیف «{undoDeleted.item.description}» حذف شد.
          </span>
          <button
            type="button"
            onClick={handleUndoDelete}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold cursor-pointer shrink-0"
          >
            <RotateCcw className="h-3 w-3" strokeWidth={1.75} />
            <span>بازگردانی</span>
          </button>
        </div>
      )}

      {/* Table (overflow-visible so inline ShamsiDatePicker popovers never clip) */}
      <div
        className="rounded-xl border overflow-visible"
        style={{ borderColor: borderHairline, backgroundColor: isDark ? "#0d0d0d" : "#ffffff" }}
      >
        {/* Table Header (Desktop) */}
        {!isDebtMode ? (
          <div
            className="hidden sm:grid sm:grid-cols-12 items-center gap-2 px-3.5 py-2 border-b rounded-t-xl text-[11px] font-semibold"
            style={{ borderColor: borderHairline, backgroundColor: panelBg, color: fgMuted }}
          >
            <div className="col-span-5">شرح</div>
            <div className="col-span-2 text-left">مبلغ (تومان)</div>
            <div className="col-span-2 text-left">مانده لحظه‌ای</div>
            <div className="col-span-2 text-left">تاریخ / زمان</div>
            <div className="col-span-1 text-left">حذف</div>
          </div>
        ) : (
          <div
            className="hidden sm:grid sm:grid-cols-12 items-center gap-2 px-3.5 py-2 border-b rounded-t-xl text-[11px] font-semibold"
            style={{ borderColor: borderHairline, backgroundColor: panelBg, color: fgMuted }}
          >
            <div className="col-span-1 text-center">تسویه</div>
            <div className="col-span-4">شرح</div>
            <div className="col-span-3 text-left">نوع و مبلغ (تومان)</div>
            <div className="col-span-3 text-left">تاریخ / وضعیت تسویه</div>
            <div className="col-span-1 text-left">حذف</div>
          </div>
        )}

        {rowsWithMeta.length === 0 ? (
          <div className="py-10 px-4 text-center space-y-1.5">
            <p className="text-xs font-semibold" style={{ color: fg }}>
              {isDebtMode && filterMode === "unsettled"
                ? "همه موارد طلب و بدهی تسویه شده‌اند"
                : isDebtMode
                  ? "هنوز موردی در دفتر طلب و بدهی ثبت نشده است"
                  : "هنوز تراکنشی در دفتر دخل و خرج ثبت نشده است"}
            </p>
            <p className="text-[11px] opacity-70" style={{ color: fgMuted }}>
              {isDebtMode && filterMode === "unsettled"
                ? "برای مشاهده تمام موارد (شامل تسویه‌شده‌ها)، فیلتر را روی «همه» بگذارید."
                : "از نوار بالای جدول، جهت و شرح و مبلغ را وارد کرده و ثبت کنید."}
            </p>
          </div>
        ) : (
          <div className="divide-y" style={{ borderColor: borderHairline }}>
            {rowsWithMeta.map(({ item, originalIndex, resolvedDate, runningBalance }) => {
              const isIncome = item.kind === "income";
              const isEditingAmt = editingAmountId === item.id;
              const balColor = runningBalance >= 0 ? "#10b981" : "#f43f5e";

              if (!isDebtMode) {
                /* LEDGER (دخل و خرج) ROW — NO settle checkbox, direction locked */
                return (
                  <div
                    key={item.id}
                    className={`group grid grid-cols-12 items-center gap-2 px-3.5 py-2.5 text-xs transition-colors ${hoverBgClass}`}
                    style={{ borderColor: borderHairline }}
                  >
                    {/* Description (with static locked kind badge) */}
                    <div className="col-span-10 sm:col-span-5 flex items-center gap-1.5 min-w-0">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold shrink-0 cursor-default select-none ${
                          isIncome
                            ? "bg-emerald-500/12 text-emerald-500"
                            : "bg-rose-500/12 text-rose-500"
                        }`}
                        title={isIncome ? "ورودی (ثابت)" : "خروجی (ثابت)"}
                      >
                        {isIncome ? "+" : "−"}
                      </span>
                      <input
                        type="text"
                        value={item.description}
                        onChange={(e) => handleDescriptionChange(item.id, e.target.value)}
                        onBlur={onFlush}
                        placeholder="شرح..."
                        className="flex-1 min-w-0 bg-transparent outline-none text-xs truncate focus:overflow-visible"
                        style={{ color: fg }}
                      />
                    </div>

                    {/* Mobile Delete Button */}
                    <div className="col-span-2 flex sm:hidden items-center justify-end">
                      <button
                        type="button"
                        onClick={() => handleDeleteRow(item, originalIndex)}
                        className="p-1.5 rounded-lg hover:bg-rose-500/15 text-rose-400 cursor-pointer"
                        title="حذف ردیف"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                      </button>
                    </div>

                    {/* Amount (inline editable) */}
                    <div className="col-span-4 sm:col-span-2 flex flex-col items-start sm:items-end">
                      {isEditingAmt ? (
                        <>
                          <input
                            ref={inlineAmountInputRef}
                            type="text"
                            inputMode="text"
                            dir="ltr"
                            autoFocus
                            value={editingAmountText}
                            onChange={handleInlineAmountChange}
                            onBlur={() => commitInlineAmount(item)}
                            onKeyDown={(e) => handleInlineAmountKeyDown(e, item)}
                            className="w-32 max-w-full px-2 py-0.5 rounded-lg border border-indigo-500/50 bg-transparent outline-none text-xs font-mono tabular-nums text-left"
                            style={{ color: fg }}
                          />
                          {inlineEvaluatedPreview !== null && (
                            <span
                              className="mt-0.5 text-[10px] font-mono tabular-nums opacity-80"
                              style={{ color: fgMuted }}
                            >
                              = {formatToman(inlineEvaluatedPreview)}
                            </span>
                          )}
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAmountId(item.id);
                            setEditingAmountText(formatAmountInputLive(String(item.amount)));
                          }}
                          dir="ltr"
                          className={`text-xs font-mono tabular-nums font-bold cursor-text hover:underline ${
                            isIncome ? "text-emerald-500" : "text-rose-500"
                          }`}
                          title="کلیک برای ویرایش مبلغ"
                        >
                          {isIncome ? "+" : "−"}
                          {formatTomanNumber(item.amount)}{" "}
                          <span className="text-[10px] font-sans font-normal opacity-75">تومان</span>
                        </button>
                      )}
                    </div>

                    {/* Running Balance */}
                    <div className="col-span-4 sm:col-span-2 flex items-center justify-start sm:justify-end">
                      <span
                        dir="ltr"
                        className="text-xs font-mono tabular-nums font-semibold"
                        style={{ color: balColor }}
                        title="مانده لحظه‌ای"
                      >
                        {formatToman(runningBalance, { signed: true, includeUnit: false })}{" "}
                        <span className="text-[10px] font-sans font-normal opacity-75">تومان</span>
                      </span>
                    </div>

                    {/* Jalali Date (inline editable) + Optional Time */}
                    <div className="col-span-4 sm:col-span-2 flex items-center justify-end">
                      {renderRowDateEditor(item, resolvedDate)}
                    </div>

                    {/* Desktop Delete Button */}
                    <div className="hidden sm:flex sm:col-span-1 items-center justify-end">
                      <button
                        type="button"
                        onClick={() => handleDeleteRow(item, originalIndex)}
                        className="p-1.5 rounded-lg hover:bg-rose-500/15 text-rose-400 opacity-75 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
                        title="حذف ردیف"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                      </button>
                    </div>
                  </div>
                );
              }

              /* DEBT (طلب و بدهی) ROW — interactive settle checkbox, direction locked */
              return (
                <div
                  key={item.id}
                  className={`group grid grid-cols-12 items-center gap-2 px-3.5 py-2.5 text-xs transition-colors ${hoverBgClass} ${
                    item.settled ? "opacity-75" : ""
                  }`}
                  style={{ borderColor: borderHairline }}
                >
                  {/* Settle Checkbox */}
                  <div className="col-span-2 sm:col-span-1 flex items-center justify-center">
                    <button
                      type="button"
                      onClick={() => handleToggleSettled(item.id)}
                      className={`flex h-4 w-4 items-center justify-center rounded border transition-colors cursor-pointer ${
                        item.settled
                          ? "bg-emerald-500 border-emerald-500 text-white"
                          : "border-gray-400/50 hover:border-indigo-400"
                      }`}
                      title={
                        item.settled
                          ? "تسویه‌شده (کلیک برای بازگردانی به حالت باز)"
                          : "علامت‌گذاری به عنوان تسویه‌شده"
                      }
                      aria-label={item.settled ? "لغو تسویه" : "تسویه شد"}
                    >
                      {item.settled && <Check className="h-3 w-3 stroke-[3]" />}
                    </button>
                  </div>

                  {/* Description (inline editable) */}
                  <div className="col-span-8 sm:col-span-4 flex items-center gap-1.5 min-w-0">
                    <input
                      type="text"
                      value={item.description}
                      onChange={(e) => handleDescriptionChange(item.id, e.target.value)}
                      onBlur={onFlush}
                      placeholder="شرح طلب/بدهی..."
                      className={`flex-1 min-w-0 bg-transparent outline-none text-xs truncate focus:overflow-visible ${
                        item.settled ? "opacity-55 line-through" : ""
                      }`}
                      style={{ color: fg }}
                    />
                  </div>

                  {/* Mobile Delete Button */}
                  <div className="col-span-2 flex sm:hidden items-center justify-end">
                    <button
                      type="button"
                      onClick={() => handleDeleteRow(item, originalIndex)}
                      className="p-1.5 rounded-lg hover:bg-rose-500/15 text-rose-400 cursor-pointer"
                      title="حذف ردیف"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                  </div>

                  {/* Static Kind Badge (طلب / بدهی) + Inline Editable Amount */}
                  <div className="col-span-6 sm:col-span-3 flex items-center justify-start sm:justify-end gap-1.5">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 cursor-default select-none ${
                        isIncome
                          ? "bg-emerald-500/12 text-emerald-500"
                          : "bg-rose-500/12 text-rose-500"
                      }`}
                      title={isIncome ? "طلب (ثابت)" : "بدهی (ثابت)"}
                    >
                      {isIncome ? "طلب" : "بدهی"}
                    </span>

                    {isEditingAmt ? (
                      <div className="flex flex-col items-start sm:items-end min-w-0">
                        <input
                          ref={inlineAmountInputRef}
                          type="text"
                          inputMode="text"
                          dir="ltr"
                          autoFocus
                          value={editingAmountText}
                          onChange={handleInlineAmountChange}
                          onBlur={() => commitInlineAmount(item)}
                          onKeyDown={(e) => handleInlineAmountKeyDown(e, item)}
                          className="w-32 max-w-full px-2 py-0.5 rounded-lg border border-indigo-500/50 bg-transparent outline-none text-xs font-mono tabular-nums text-left"
                          style={{ color: fg }}
                        />
                        {inlineEvaluatedPreview !== null && (
                          <span
                            className="mt-0.5 text-[10px] font-mono tabular-nums opacity-80"
                            style={{ color: fgMuted }}
                          >
                            = {formatToman(inlineEvaluatedPreview)}
                          </span>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingAmountId(item.id);
                          setEditingAmountText(formatAmountInputLive(String(item.amount)));
                        }}
                        dir="ltr"
                        className={`text-xs font-mono tabular-nums font-bold cursor-text hover:underline ${
                          isIncome ? "text-emerald-500" : "text-rose-500"
                        } ${item.settled ? "opacity-60 line-through" : ""}`}
                        title="کلیک برای ویرایش مبلغ"
                      >
                        {formatTomanNumber(item.amount)}{" "}
                        <span className="text-[10px] font-sans font-normal opacity-75">تومان</span>
                      </button>
                    )}
                  </div>

                  {/* Jalali Date (inline editable) & Settled At */}
                  <div
                    className="col-span-6 sm:col-span-3 text-[10px] font-mono tabular-nums text-left space-y-0.5 flex flex-col items-end"
                    style={{ color: fgMuted }}
                  >
                    <div>{renderRowDateEditor(item, resolvedDate)}</div>
                    {item.settled && (
                      <div className="text-emerald-500 font-sans font-medium truncate max-w-full">
                        {item.settled_at ? `تسویه: ${item.settled_at}` : "تسویه‌شده"}
                      </div>
                    )}
                  </div>

                  {/* Desktop Delete Button */}
                  <div className="hidden sm:flex sm:col-span-1 items-center justify-end">
                    <button
                      type="button"
                      onClick={() => handleDeleteRow(item, originalIndex)}
                      className="p-1.5 rounded-lg hover:bg-rose-500/15 text-rose-400 opacity-75 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
                      title="حذف ردیف"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

