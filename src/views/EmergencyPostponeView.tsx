import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  History,
  Layers,
  Lock,
  Plus,
  ShieldAlert,
  Tag,
  Trash2,
} from "lucide-react";
import { RecurringActivity, Task, PostponeStore } from "@/lib/store";
import { useThemeStyles } from "@/lib/useThemeStyles";
import ShamsiDatePicker from "@/components/shared/ShamsiDatePicker";
import {
  MONTH_NAMES,
  addDays,
  getGregorianToday,
  getJalaliMonthKey,
  getTodayJalali,
  toPersianDigits,
  toShamsi,
  toShamsiShort,
} from "@/lib/shamsi";
import {
  MONTHLY_QUOTA_MAX,
  POSTPONE_COSTS,
  PostponeChainSelection,
  PostponeState,
  ShiftDays,
  executeChainPostponement,
  formatDateRangeLabel,
  getActivityDisplayName,
  getAvailableShiftOptions,
  getAvailableTagsForActivity,
  getChainMatchingTasks,
  getConsecutivePostponeStreakDays,
  getDefaultChainStartDate,
  getHistoryForMonth,
  getQuotaRestrictionMessage,
  getTodayPostponementEntry,
  isDailyLimitReached,
  isReasonValid,
  resolveQueuedTasks,
} from "@/lib/postpone";
import { syncManager } from "@/lib/sync";

interface Props {
  tasks: Task[];
  activities: RecurringActivity[];
  onTasksUpdated: () => void;
}

export default function EmergencyPostponeView({ tasks, activities, onTasksUpdated }: Props) {
  const { fg, fgMuted, cardBg, cardBorder, inputBg } = useThemeStyles();

  const todayGreg = getGregorianToday();
  const [jy, jm] = getTodayJalali();
  const currentMonthKey = getJalaliMonthKey(todayGreg);
  const currentMonthLabel = `${MONTH_NAMES[jm - 1]} ${toPersianDigits(jy)}`;

  const [postponeState, setPostponeState] = useState<PostponeState>(() =>
    PostponeStore.get(currentMonthKey)
  );

  // Sync state when DB sync or storage updates occur
  useEffect(() => {
    const refreshState = () => {
      setPostponeState(PostponeStore.get(getJalaliMonthKey()));
    };
    window.addEventListener("focusflow-postpone-updated", refreshState);
    window.addEventListener("focusflow-db-synced", refreshState);
    window.addEventListener("focusflow-data-changed", refreshState);
    return () => {
      window.removeEventListener("focusflow-postpone-updated", refreshState);
      window.removeEventListener("focusflow-db-synced", refreshState);
      window.removeEventListener("focusflow-data-changed", refreshState);
    };
  }, []);

  // Stage 1: Builder state
  const [selectedActivityId, setSelectedActivityId] = useState<string | null>(null);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [startDate, setStartDate] = useState<string>(todayGreg);
  const [manualStartDateSet, setManualStartDateSet] = useState(false);

  // Stage 2: Combined batch queue + confirmation state
  const [queuedChains, setQueuedChains] = useState<PostponeChainSelection[]>([]);
  const [shiftDays, setShiftDays] = useState<ShiftDays>(1);
  const [reason, setReason] = useState("");
  const [consecutiveConfirmed, setConsecutiveConfirmed] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const dailyLocked = isDailyLimitReached(postponeState, todayGreg);
  const todayEntry = getTodayPostponementEntry(postponeState, todayGreg);
  const consecutiveStreak = getConsecutivePostponeStreakDays(postponeState, todayGreg);
  const needsConsecutiveConfirm = consecutiveStreak >= 1;

  // Open tags available for the currently chosen activity
  const availableTags = useMemo(
    () => getAvailableTagsForActivity(tasks, selectedActivityId),
    [tasks, selectedActivityId]
  );

  // Auto-snap start date to the oldest open task of the current chain unless user manually picked a date
  const suggestedStartDate = useMemo(() => {
    if (selectedTags.length === 0) return todayGreg;
    return getDefaultChainStartDate(tasks, selectedActivityId, selectedTags, todayGreg);
  }, [tasks, selectedActivityId, selectedTags, todayGreg]);

  useEffect(() => {
    if (!manualStartDateSet) {
      setStartDate(suggestedStartDate);
    }
  }, [suggestedStartDate, manualStartDateSet]);

  // Matched tasks for current Stage 1 selection
  const currentSelectionMatches = useMemo(
    () => getChainMatchingTasks(tasks, selectedActivityId, selectedTags, startDate, todayGreg),
    [tasks, selectedActivityId, selectedTags, startDate, todayGreg]
  );

  const currentSelectionDateRange = useMemo(() => {
    if (currentSelectionMatches.length === 0) return null;
    const first = currentSelectionMatches[0].scheduled_date || todayGreg;
    const last = currentSelectionMatches[currentSelectionMatches.length - 1].scheduled_date || todayGreg;
    return { first, last };
  }, [currentSelectionMatches, todayGreg]);

  // Combined deduplicated queue across all added chains
  const resolvedQueue = useMemo(
    () => resolveQueuedTasks(tasks, queuedChains, todayGreg),
    [tasks, queuedChains, todayGreg]
  );

  const shiftOptions = useMemo(
    () => getAvailableShiftOptions(postponeState.remainingTokens),
    [postponeState.remainingTokens]
  );

  // Ensure selected shiftDays stays on an enabled option when tokens are limited
  useEffect(() => {
    const activeOption = shiftOptions.find((o) => o.days === shiftDays);
    if (!activeOption || !activeOption.enabled) {
      const firstEnabled = shiftOptions.find((o) => o.enabled);
      if (firstEnabled) {
        setShiftDays(firstEnabled.days);
      }
    }
  }, [shiftOptions, shiftDays]);

  const quotaRestrictionMsg = getQuotaRestrictionMessage(postponeState.remainingTokens);
  const monthlyHistory = useMemo(
    () => getHistoryForMonth(postponeState, currentMonthKey),
    [postponeState, currentMonthKey]
  );

  const handleSelectActivity = (actId: string | null) => {
    setSelectedActivityId(actId);
    setSelectedTags([]);
    setManualStartDateSet(false);
    setErrorMsg(null);
  };

  const toggleTag = (tag: string) => {
    setErrorMsg(null);
    setManualStartDateSet(false);
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleAddChainToQueue = () => {
    setErrorMsg(null);
    setSuccessMsg(null);

    if (selectedTags.length === 0) {
      setErrorMsg("انتخاب حداقل یک هشتگ برای مشخص کردن زنجیره الزامی است.");
      return;
    }
    if (currentSelectionMatches.length === 0) {
      setErrorMsg("با این فیلتر و تاریخ شروع، هیچ تسک بازی پیدا نشد.");
      return;
    }

    const activityName = getActivityDisplayName(activities, selectedActivityId);
    const newChain: PostponeChainSelection = {
      id: `chain_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      activityId: selectedActivityId,
      activityName,
      tags: [...selectedTags],
      startDate,
    };

    setQueuedChains((prev) => [...prev, newChain]);
    setSelectedTags([]);
    setManualStartDateSet(false);
  };

  const handleRemoveChain = (chainId: string) => {
    setQueuedChains((prev) => prev.filter((c) => c.id !== chainId));
    setErrorMsg(null);
  };

  const selectedCost = POSTPONE_COSTS[shiftDays];
  const canAffordSelectedShift = postponeState.remainingTokens >= selectedCost;
  const reasonValid = isReasonValid(reason);
  const hasQueuedTasks = resolvedQueue.tasks.length > 0;
  const hasAnyTaskPostponedToday = resolvedQueue.tasks.some(
    (item) => item.task.last_postponed_on === todayGreg
  );

  const canSubmit =
    !dailyLocked &&
    hasQueuedTasks &&
    !hasAnyTaskPostponedToday &&
    canAffordSelectedShift &&
    reasonValid &&
    (!needsConsecutiveConfirm || consecutiveConfirmed);

  const handleConfirmPostpone = () => {
    setErrorMsg(null);
    setSuccessMsg(null);

    const result = executeChainPostponement(tasks, postponeState, {
      chains: queuedChains,
      shiftDays,
      reason,
      consecutiveConfirmed,
      todayDate: todayGreg,
    });

    if (!result.ok) {
      setErrorMsg(result.error);
      return;
    }

    PostponeStore.applyAtomicPostpone(result.nextTasks, result.nextState);
    setPostponeState(result.nextState);
    setQueuedChains([]);
    setReason("");
    setConsecutiveConfirmed(false);
    setSelectedTags([]);
    setManualStartDateSet(false);
    onTasksUpdated();
    syncManager.triggerImmediatePush();

    setSuccessMsg(
      `${toPersianDigits(result.entry.taskCount)} تسک باز با موفقیت +${toPersianDigits(
        result.entry.shiftDays
      )} روز جابه‌جا شدند (${toPersianDigits(result.entry.quotaCost)} سهمیه مصرف شد).`
    );
  };

  const openTasksTotal = useMemo(
    () => tasks.filter((t) => t.status === "todo" || t.status === "in_progress").length,
    [tasks]
  );

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-8">
      {/* Header & Monthly Quota Summary */}
      <section
        className="rounded-2xl border p-5 sm:p-6 space-y-4"
        style={{ backgroundColor: cardBg, borderColor: cardBorder }}
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
                <CalendarClock className="h-5 w-5" strokeWidth={1.75} />
              </div>
              <h1 className="text-lg sm:text-xl font-bold" style={{ color: fg }}>
                تعویق اضطراری زنجیره‌ای
              </h1>
            </div>
            <p className="text-xs sm:text-sm leading-relaxed" style={{ color: fgMuted }}>
              جابه‌جایی دومینویی تسک‌های باز (در انتظار و در حال انجام) بدون تغییر تسک‌های تکمیل‌شده، تایم‌لاین یا سوابق زمان.
            </p>
          </div>

          <div className="flex flex-col items-start sm:items-end gap-1.5 shrink-0">
            <div className="flex items-baseline gap-2 tabular-nums">
              <span className="text-2xl font-bold text-indigo-400">
                {toPersianDigits(postponeState.remainingTokens)}
              </span>
              <span className="text-xs font-medium" style={{ color: fgMuted }}>
                از {toPersianDigits(MONTHLY_QUOTA_MAX)} سهمیه ماهانه
              </span>
            </div>
            <div className="text-xs" style={{ color: fgMuted }}>
              {currentMonthLabel} · {toPersianDigits(openTasksTotal)} تسک باز در برنامه
            </div>
          </div>
        </div>

        {/* 5-segment Quota Meter */}
        <div className="space-y-2 pt-1">
          <div className="grid grid-cols-5 gap-2" aria-label="سهمیه ماهانه باقی‌مانده">
            {Array.from({ length: MONTHLY_QUOTA_MAX }).map((_, idx) => {
              const active = idx < postponeState.remainingTokens;
              return (
                <div
                  key={idx}
                  className={`h-2 rounded-full transition-colors ${
                    active ? "bg-indigo-500" : "bg-white/10"
                  }`}
                />
              );
            })}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs" style={{ color: fgMuted }}>
            <span>بازنشانی خودکار در یکم هر ماه شمسی به ۵ سهمیه</span>
            <span className="tabular-nums">
              تعرفه: +۱ روز (۱) · +۲ روز (۳) · +۳ روز (۴)
            </span>
          </div>
        </div>

        {/* Daily Hard Lock Banner */}
        {dailyLocked && (
          <div className="flex items-start gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs leading-relaxed text-rose-300">
            <Lock className="h-4 w-4 shrink-0 mt-0.5 text-rose-400" strokeWidth={1.75} />
            <div className="space-y-1">
              <div className="font-bold text-rose-200">
                سهم تعویق امروز مصرف شده است (محدودیت ۱ بار در روز)
              </div>
              <p>
                هر روز تقویمی حداکثر ۱ بار امکان انجام عملیات تعویق وجود دارد و تا فردا این بخش قفل است.
                {todayEntry
                  ? ` تعویق امروز: ${toPersianDigits(todayEntry.taskCount)} تسک به اندازه +${toPersianDigits(
                      todayEntry.shiftDays
                    )} روز («${todayEntry.reason}»).`
                  : ""}
              </p>
            </div>
          </div>
        )}

        {/* Quota Warning Banner */}
        {!dailyLocked && quotaRestrictionMsg && (
          <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs leading-relaxed text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" strokeWidth={1.75} />
            <span>{quotaRestrictionMsg}</span>
          </div>
        )}
      </section>

      {/* Feedback Alerts */}
      {errorMsg && (
        <motion.div
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs font-semibold text-rose-300"
        >
          <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </motion.div>
      )}
      {successMsg && (
        <motion.div
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs font-semibold text-emerald-300"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{successMsg}</span>
        </motion.div>
      )}

      {/* Stage 1: Chain Filter & Queue Builder */}
      <section
        className={`rounded-2xl border p-5 sm:p-6 space-y-5 ${
          dailyLocked ? "opacity-60 pointer-events-none select-none" : ""
        }`}
        style={{ backgroundColor: cardBg, borderColor: cardBorder }}
      >
        <div className="flex items-center justify-between gap-2 border-b pb-3" style={{ borderColor: cardBorder }}>
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-indigo-400" strokeWidth={1.75} />
            <h2 className="text-sm sm:text-base font-bold" style={{ color: fg }}>
              ۱. انتخاب زنجیره و افزودن به لیست تعویق
            </h2>
          </div>
          <span className="text-xs" style={{ color: fgMuted }}>
            امکان افزودن چند زنجیره مختلف
          </span>
        </div>

        {/* 1A: Activity Selector */}
        <div className="space-y-2">
          <label className="block text-xs font-semibold" style={{ color: fgMuted }}>
            فیلتر اکتیویتی همیشگی
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => handleSelectActivity(null)}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap border ${
                selectedActivityId === null
                  ? "bg-indigo-600 text-white border-indigo-500"
                  : "hover:bg-white/5"
              }`}
              style={
                selectedActivityId === null
                  ? undefined
                  : { backgroundColor: inputBg, borderColor: cardBorder, color: fg }
              }
            >
              همه اکتیویتی‌ها
            </button>
            {activities.map((act) => {
              const active = selectedActivityId === act.id;
              return (
                <button
                  key={act.id}
                  type="button"
                  onClick={() => handleSelectActivity(act.id)}
                  className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap flex items-center gap-2 border ${
                    active ? "bg-indigo-600 text-white border-indigo-500" : "hover:bg-white/5"
                  }`}
                  style={
                    active
                      ? undefined
                      : { backgroundColor: inputBg, borderColor: cardBorder, color: fg }
                  }
                >
                  <span
                    className="h-2.5 w-2.5 rounded-sm shrink-0"
                    style={{ backgroundColor: act.color || "#6366f1" }}
                  />
                  <span>{act.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 1B: Mandatory Hashtag Selector (just like filtered tasks backup) */}
        <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: cardBorder }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: fgMuted }}>
              <Tag className="h-3.5 w-3.5 text-indigo-400" />
              <span>انتخاب هشتگ زنجیره (حداقل ۱ هشتگ الزامی است):</span>
            </div>
            <div className="flex items-center gap-3 text-xs">
              {selectedTags.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTags([]);
                    setManualStartDateSet(false);
                  }}
                  className="text-indigo-400 hover:text-indigo-300 font-medium cursor-pointer"
                >
                  پاک کردن هشتگ‌ها
                </button>
              )}
              <span className="font-bold text-indigo-400 tabular-nums">
                {selectedTags.length === 0
                  ? "هشتگی انتخاب نشده"
                  : `${toPersianDigits(currentSelectionMatches.length)} تسک باز منطبق`}
              </span>
            </div>
          </div>

          {availableTags.length === 0 ? (
            <div
              className="rounded-xl border p-4 text-xs text-center"
              style={{ backgroundColor: inputBg, borderColor: cardBorder, color: fgMuted }}
            >
              برای این اکتیویتی هیچ تسک بازِ دارای هشتگی وجود ندارد.
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {availableTags.map(({ tag, count }) => {
                const isSelected = selectedTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(tag)}
                    className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap border ${
                      isSelected
                        ? "bg-indigo-600 text-white border-indigo-500"
                        : "hover:bg-white/5"
                    }`}
                    style={
                      isSelected
                        ? undefined
                        : { backgroundColor: inputBg, borderColor: cardBorder, color: fg }
                    }
                  >
                    <span>#{tag}</span>
                    <span className="text-[11px] opacity-80 tabular-nums">
                      ({toPersianDigits(count)})
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 1C: Start Date + Preview + Add Button */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t items-end" style={{ borderColor: cardBorder }}>
          <div className="space-y-1.5">
            <ShamsiDatePicker
              label="شروع زنجیره از تاریخ (پیش‌فرض: قدیمی‌ترین تسک باز)"
              value={startDate}
              onChange={(nextDate) => {
                setStartDate(nextDate);
                setManualStartDateSet(true);
              }}
              accentColorClass="indigo"
            />
            {manualStartDateSet && selectedTags.length > 0 && startDate !== suggestedStartDate && (
              <button
                type="button"
                onClick={() => {
                  setManualStartDateSet(false);
                  setStartDate(suggestedStartDate);
                }}
                className="text-[11px] text-indigo-400 hover:text-indigo-300 cursor-pointer"
              >
                بازگشت به قدیمی‌ترین تسک باز ({toShamsiShort(suggestedStartDate)})
              </button>
            )}
          </div>

          <div className="flex flex-col justify-end gap-2">
            {selectedTags.length > 0 && (
              <div className="text-xs leading-relaxed" style={{ color: fgMuted }}>
                {currentSelectionMatches.length > 0 && currentSelectionDateRange ? (
                  <span>
                    پیش‌نمایش:{" "}
                    <strong className="tabular-nums" style={{ color: fg }}>
                      {toPersianDigits(currentSelectionMatches.length)} تسک باز
                    </strong>{" "}
                    ({selectedTags.map((t) => `#${t}`).join("، ")}) در بازه{" "}
                    {formatDateRangeLabel(currentSelectionDateRange.first, currentSelectionDateRange.last)}
                  </span>
                ) : (
                  <span className="text-amber-400">
                    از این تاریخ به بعد تسک بازی برای هشتگ‌های انتخابی یافت نشد.
                  </span>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={handleAddChainToQueue}
              disabled={selectedTags.length === 0 || currentSelectionMatches.length === 0 || dailyLocked}
              className={`min-h-[42px] w-full flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs sm:text-sm font-bold transition-all ${
                selectedTags.length === 0 || currentSelectionMatches.length === 0 || dailyLocked
                  ? "bg-white/10 text-zinc-500 cursor-not-allowed"
                  : "bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer"
              }`}
            >
              <Plus className="h-4 w-4" />
              <span>
                افزودن به لیست تعویق
                {selectedTags.length > 0 && currentSelectionMatches.length > 0
                  ? ` (${toPersianDigits(currentSelectionMatches.length)} تسک)`
                  : ""}
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* Stage 2: Combined Queue Review, Shift Duration, Friction & Confirm */}
      <section
        className="rounded-2xl border p-5 sm:p-6 space-y-5"
        style={{ backgroundColor: cardBg, borderColor: cardBorder }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: cardBorder }}>
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-indigo-400" strokeWidth={1.75} />
            <h2 className="text-sm sm:text-base font-bold" style={{ color: fg }}>
              ۲. بررسی لیست نهایی، انتخاب مدت تعویق و تایید
            </h2>
          </div>
          {hasQueuedTasks && (
            <span className="text-xs font-bold text-indigo-400 tabular-nums">
              مجموع: {toPersianDigits(resolvedQueue.tasks.length)} تسک باز یکتا
            </span>
          )}
        </div>

        {queuedChains.length === 0 ? (
          <div
            className="rounded-xl border border-dashed p-6 text-center text-xs leading-relaxed"
            style={{ borderColor: cardBorder, color: fgMuted }}
          >
            هنوز زنجیره‌ای به لیست اضافه نشده است. در بخش بالا اکتیویتی و هشتگ مورد نظر را انتخاب کرده و روی «افزودن به لیست تعویق» بزنید.
          </div>
        ) : (
          <div className="space-y-5">
            {/* Queued Chains List */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold" style={{ color: fgMuted }}>
                <span>زنجیره‌های انتخاب‌شده ({toPersianDigits(queuedChains.length)})</span>
                <button
                  type="button"
                  onClick={() => setQueuedChains([])}
                  className="text-rose-400 hover:text-rose-300 cursor-pointer"
                >
                  پاک کردن کل لیست
                </button>
              </div>
              <div className="divide-y rounded-xl border overflow-hidden" style={{ borderColor: cardBorder, backgroundColor: inputBg }}>
                {queuedChains.map((chain) => {
                  const count = resolvedQueue.chainCounts[chain.id] || 0;
                  return (
                    <div
                      key={chain.id}
                      className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                      style={{ borderColor: cardBorder }}
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-semibold flex flex-wrap items-center gap-1.5" style={{ color: fg }}>
                          <span>{chain.activityName}</span>
                          <span style={{ color: fgMuted }}>·</span>
                          <span className="text-indigo-400">
                            {chain.tags.map((t) => `#${t}`).join("، ")}
                          </span>
                        </div>
                        <div className="text-[11px] tabular-nums" style={{ color: fgMuted }}>
                          {toPersianDigits(count)} تسک باز · شروع از {toShamsi(chain.startDate)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveChain(chain.id)}
                        aria-label="حذف زنجیره از لیست"
                        className="p-2 rounded-lg text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer shrink-0"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Transparent Preview Summary + Task List */}
            <div className="space-y-2">
              <div className="text-xs font-semibold leading-relaxed" style={{ color: fg }}>
                پیش‌نمایش شفاف:{" "}
                <span className="text-indigo-400 tabular-nums">
                  {toPersianDigits(resolvedQueue.tasks.length)} تسک باز
                </span>{" "}
                ({formatDateRangeLabel(resolvedQueue.dateRangeFrom, resolvedQueue.dateRangeTo)}) به اندازه{" "}
                <span className="text-indigo-400 tabular-nums">+{toPersianDigits(shiftDays)} روز</span> جلو می‌روند و در مجموع فقط{" "}
                <span className="text-indigo-400 tabular-nums">{toPersianDigits(selectedCost)} سهمیه</span> مصرف می‌شود.
              </div>

              {hasAnyTaskPostponedToday && (
                <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
                  <Lock className="h-4 w-4 shrink-0 text-rose-400" />
                  <span>
                    برخی تسک‌های این لیست دارای برچسب تعویق امروز هستند و امکان جابه‌جایی مجدد آن‌ها امروز وجود ندارد.
                  </span>
                </div>
              )}

              <div
                className="max-h-64 overflow-y-auto divide-y rounded-xl border"
                style={{ borderColor: cardBorder, backgroundColor: inputBg }}
              >
                {resolvedQueue.tasks.map(({ task, effectiveDate, matchedTags }) => {
                  const newDate = addDays(effectiveDate, shiftDays);
                  const act = activities.find((a) => a.id === task.activity_id);
                  return (
                    <div
                      key={task.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 px-3.5 py-2.5 text-xs"
                      style={{ borderColor: cardBorder }}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-medium truncate" style={{ color: fg }}>
                          {task.title}
                        </div>
                        <div className="text-[11px] flex flex-wrap items-center gap-1.5" style={{ color: fgMuted }}>
                          {act && <span>{act.name}</span>}
                          {act && <span>·</span>}
                          <span className="text-indigo-400">
                            {(task.tags && task.tags.length > 0 ? task.tags : matchedTags)
                              .map((t) => `#${t}`)
                              .join(" ")}
                          </span>
                          <span>·</span>
                          <span>{task.status === "in_progress" ? "در حال انجام" : "در انتظار"}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 text-[11px] shrink-0 tabular-nums">
                        <span style={{ color: fgMuted }}>{toShamsiShort(effectiveDate)}</span>
                        <span style={{ color: fgMuted }}>←</span>
                        <span className="font-bold text-indigo-400">{toShamsiShort(newDate)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Shift Days & Exponential Cost */}
            <div className={`space-y-2.5 pt-2 border-t ${dailyLocked ? "opacity-60 pointer-events-none" : ""}`} style={{ borderColor: cardBorder }}>
              <label className="block text-xs font-semibold" style={{ color: fgMuted }}>
                مدت جابه‌جایی (هزینه تصاعدی برای کل عملیات فقط یک‌بار محاسبه می‌شود)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {shiftOptions.map((opt) => {
                  const active = shiftDays === opt.days && opt.enabled;
                  return (
                    <button
                      key={opt.days}
                      type="button"
                      disabled={!opt.enabled || dailyLocked}
                      onClick={() => setShiftDays(opt.days)}
                      className={`min-h-[48px] px-4 py-2.5 rounded-xl border text-xs font-bold transition-all flex items-center justify-between gap-2 ${
                        !opt.enabled || dailyLocked
                          ? "opacity-45 cursor-not-allowed"
                          : active
                          ? "bg-indigo-600 text-white border-indigo-500 cursor-pointer"
                          : "hover:bg-white/5 cursor-pointer"
                      }`}
                      style={
                        active
                          ? undefined
                          : { backgroundColor: inputBg, borderColor: cardBorder, color: fg }
                      }
                    >
                      <span className="tabular-nums">+{toPersianDigits(opt.days)} روز شیفت</span>
                      <span className="text-[11px] opacity-90 tabular-nums">
                        {opt.enabled
                          ? `هزینه: ${toPersianDigits(opt.cost)} سهمیه`
                          : `نیازمند ${toPersianDigits(opt.cost)} سهمیه`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Consecutive-Day Soft Warning */}
            {needsConsecutiveConfirm && !dailyLocked && (
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 space-y-3">
                <div className="flex items-start gap-2.5 text-xs leading-relaxed text-amber-200">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
                  <span>
                    ⚠️ در روزهای متوالی گذشته ({toPersianDigits(consecutiveStreak)} روز متوالی اخیر) هم از تعویق استفاده کرده‌اید؛ فقط در صورت شرایط اضطراری واقعی تایید کنید.
                  </span>
                </div>
                <label className="flex items-center gap-2.5 text-xs font-semibold text-amber-100 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={consecutiveConfirmed}
                    onChange={(e) => setConsecutiveConfirmed(e.target.checked)}
                    className="h-4 w-4 rounded accent-amber-500 cursor-pointer"
                  />
                  <span>تایید می‌کنم که استفاده متوالی امروز به دلیل شرایط اضطراری واقعی است.</span>
                </label>
              </div>
            )}

            {/* Mandatory Reason */}
            <div className={`space-y-2 ${dailyLocked ? "opacity-60 pointer-events-none" : ""}`}>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="postpone-reason" className="text-xs font-semibold" style={{ color: fgMuted }}>
                  علت تعویق چیست؟ (الزامی)
                </label>
                <span
                  className={`text-[11px] ${reasonValid ? "text-emerald-400" : ""}`}
                  style={reasonValid ? undefined : { color: fgMuted }}
                >
                  {reasonValid ? "تایید شده" : "حداقل ۲ کلمه و ۵ کاراکتر"}
                </span>
              </div>
              <textarea
                id="postpone-reason"
                rows={2}
                value={reason}
                disabled={dailyLocked}
                onChange={(e) => {
                  setReason(e.target.value);
                  setErrorMsg(null);
                }}
                placeholder="مثال: بیماری ناگهانی یا قطعی طولانی برق و اختلال برنامه امروز..."
                className="w-full rounded-xl border px-3.5 py-2.5 text-xs sm:text-sm outline-none focus:ring-2 focus:ring-indigo-500"
                style={{ backgroundColor: inputBg, borderColor: cardBorder, color: fg }}
              />
            </div>

            {/* Final Submit CTA */}
            <button
              type="button"
              disabled={!canSubmit}
              onClick={handleConfirmPostpone}
              className={`min-h-[46px] w-full flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-xs sm:text-sm font-bold transition-all ${
                canSubmit
                  ? "bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer"
                  : "bg-white/10 text-zinc-500 cursor-not-allowed"
              }`}
            >
              <CalendarClock className="h-4 w-4" />
              <span>
                {dailyLocked
                  ? "سهم تعویق امروز مصرف شده است"
                  : `تایید و اعمال تعویق ${toPersianDigits(resolvedQueue.tasks.length)} تسک (+${toPersianDigits(
                      shiftDays
                    )} روز · ${toPersianDigits(selectedCost)} سهمیه)`}
              </span>
            </button>
          </div>
        )}
      </section>

      {/* Current Shamsi Month History Log */}
      <section
        className="rounded-2xl border p-5 sm:p-6 space-y-4"
        style={{ backgroundColor: cardBg, borderColor: cardBorder }}
      >
        <div className="flex items-center justify-between gap-2 border-b pb-3" style={{ borderColor: cardBorder }}>
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-indigo-400" strokeWidth={1.75} />
            <h2 className="text-sm sm:text-base font-bold" style={{ color: fg }}>
              تاریخچه تعویق‌های {currentMonthLabel}
            </h2>
          </div>
          <span className="text-xs tabular-nums" style={{ color: fgMuted }}>
            {toPersianDigits(monthlyHistory.length)} مورد ثبت‌شده
          </span>
        </div>

        {monthlyHistory.length === 0 ? (
          <p className="text-xs text-center py-4" style={{ color: fgMuted }}>
            در ماه {currentMonthLabel} هنوز هیچ تعویق اضطراری ثبت نشده است.
          </p>
        ) : (
          <div className="divide-y rounded-xl border overflow-hidden" style={{ borderColor: cardBorder, backgroundColor: inputBg }}>
            {monthlyHistory.map((entry) => (
              <div key={entry.id} className="p-4 space-y-2 text-xs" style={{ borderColor: cardBorder }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold" style={{ color: fg }}>
                    {entry.shamsiDate}
                  </span>
                  <div className="flex flex-wrap items-center gap-2 tabular-nums" style={{ color: fgMuted }}>
                    <span className="text-indigo-400 font-semibold">
                      +{toPersianDigits(entry.shiftDays)} روز شیفت
                    </span>
                    <span>·</span>
                    <span>{toPersianDigits(entry.taskCount)} تسک</span>
                    <span>·</span>
                    <span>هزینه: {toPersianDigits(entry.quotaCost)} سهمیه</span>
                  </div>
                </div>

                <div className="text-[11px] flex flex-wrap gap-x-3 gap-y-1" style={{ color: fgMuted }}>
                  {entry.chains.map((c, idx) => (
                    <span key={idx}>
                      {c.activityName} ({c.tags.map((t) => `#${t}`).join("، ")}) ·{" "}
                      {toPersianDigits(c.taskCount)} تسک
                    </span>
                  ))}
                </div>

                <div className="text-xs leading-relaxed pt-1" style={{ color: fg }}>
                  <span style={{ color: fgMuted }}>علت: </span>
                  {entry.reason}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
