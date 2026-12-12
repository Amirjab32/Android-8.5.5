import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, Check, FolderInput } from "lucide-react";
import {
  Habit,
  HabitGroup,
  HabitGroupStore,
  HabitStore,
  calculateHabitStreak,
  computeHabitPeriodStats,
  formatHabitWeekdaysPersian,
  isDailyHabitSchedule,
  isHabitScheduledForDate,
} from "@/lib/store";
import {
  getTodayJalali, jalaliToGregorian, toPersianDigits,
  getGregorianToday, daysInJalaliMonth, toShamsiShort,
} from "@/lib/shamsi";
import { useThemeStyles } from "@/lib/useThemeStyles";
import JalaliCalendar from "@/components/shared/JalaliCalendar";

interface Props {
  habit: Habit;
  onClose: () => void;
  onToggleDate?: (habitId: string, date: string) => void;
  isCorrectionMode?: boolean;
}

export default function HabitMonthModal({ habit, onClose, onToggleDate, isCorrectionMode = false }: Props) {
  const { fg, fgMuted, bg, cardBg, cardBorder } = useThemeStyles();
  const todayJalali = getTodayJalali();
  const [jy, setJy] = useState(todayJalali[0]);
  const [jm, setJm] = useState(todayJalali[1]);
  const modalRef = useRef<HTMLDivElement>(null);

  const [groups, setGroups] = useState<HabitGroup[]>([]);
  const [showMoveDropdown, setShowMoveDropdown] = useState(false);

  useEffect(() => {
    setGroups(HabitGroupStore.list());
  }, []);

  const handleMoveToGroup = (groupId: string | null) => {
    HabitStore.update(habit.id, { group_id: groupId });
    setShowMoveDropdown(false);
  };

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (modalRef.current && !modalRef.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [onClose]);

  const isFutureMonth = jy > todayJalali[0] || (jy === todayJalali[0] && jm > todayJalali[1]);
  const canNext = jy < todayJalali[0] || (jy === todayJalali[0] && jm < todayJalali[1]);
  const streak = calculateHabitStreak(habit.completed_dates, habit).streakCount;
  const completedSet = new Set(habit.completed_dates);
  const todayGreg = getGregorianToday();

  const totalDaysInMonth = daysInJalaliMonth(jy, jm);
  const elapsedMonthDates: string[] = [];
  for (let d = 1; d <= totalDaysInMonth; d++) {
    const gregDate = jalaliToGregorian(jy, jm, d);
    if (gregDate <= todayGreg) {
      elapsedMonthDates.push(gregDate);
    }
  }
  const monthStats = computeHabitPeriodStats(habit, elapsedMonthDates);
  const doneCount = monthStats.doneScheduledCount;
  const notDoneCount = monthStats.missedScheduledCount;
  const bonusCount = monthStats.bonusDoneCount;
  const percentage = monthStats.percentage;
  const scheduleLabel = formatHabitWeekdaysPersian(habit.target_weekdays);
  const isDaily = isDailyHabitSchedule(habit.target_weekdays);

  const prevMonth = () => { if (jm === 1) { setJy(jy - 1); setJm(12); } else setJm(jm - 1); };
  const nextMonth = () => {
    if (!canNext) return;
    if (jm === 12) { setJy(jy + 1); setJm(1); } else setJm(jm + 1);
  };

  return (
    <AnimatePresence>
      <motion.div className="fixed inset-0 z-50 flex items-end justify-center p-4 sm:items-center"
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} dir="rtl">
        <motion.div className="absolute inset-0" style={{ backgroundColor: "rgba(0,0,0,0.6)", backdropFilter: "blur(6px)" }} />
        <motion.div ref={modalRef} className="relative z-10 w-full max-w-sm rounded-2xl p-5 shadow-2xl"
          style={{ backgroundColor: bg, border: `1px solid ${cardBorder}` }}
          initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }}
          transition={{ type: "spring", damping: 26, stiffness: 280 }}>
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2 flex-wrap">
              <span className="h-3 w-3 flex-shrink-0 rounded-full" style={{ backgroundColor: habit.color }} />
              <span className="font-semibold truncate" style={{ color: fg }}>{habit.name}</span>
              {!isDaily && (
                <span
                  className="rounded-md border px-1.5 py-0.5 text-[10px] font-medium"
                  style={{ borderColor: cardBorder, color: fgMuted }}
                >
                  {scheduleLabel}
                </span>
              )}
              {streak > 0 && (
                <span className="rounded-full px-2 py-0.5 text-xs" style={{ backgroundColor: "rgba(249,115,22,0.15)", color: "#fb923c" }}>
                  🔥 {toPersianDigits(streak)}
                </span>
              )}
            </div>
            <button onClick={onClose} className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg cursor-pointer" style={{ border: `1px solid ${cardBorder}`, color: fgMuted }}>
              <X className="h-4 w-4" />
            </button>
          </div>
          <JalaliCalendar
            jy={jy} jm={jm} onPrev={prevMonth} onNext={nextMonth} canNext={canNext}
            todayGreg={todayGreg}
            onDayClick={(_day, meta) => {
              if (habit.is_pinned && !isCorrectionMode) return;
              if (meta.isFuture || !onToggleDate) return;
              const scheduled = isHabitScheduledForDate(habit, meta.gregDate);
              if (!scheduled && !habit.allow_bonus_days) return;
              onToggleDate(habit.id, meta.gregDate);
            }}
            renderDay={(_day, meta) => {
              const isDone = completedSet.has(meta.gregDate);
              const isScheduled = isHabitScheduledForDate(habit, meta.gregDate);
              const isTodayCell = jy === todayJalali[0] && jm === todayJalali[1] && _day === todayJalali[2];
              const isLockedRest = !isScheduled && !habit.allow_bonus_days;
              const isPinnedLocked = habit.is_pinned && !isCorrectionMode;
              const allowedClick = !isPinnedLocked && !meta.isFuture && !isLockedRest;
              const isBonusDone = isDone && !isScheduled;

              let cellTitle = toShamsiShort(meta.gregDate);
              if (!isScheduled) {
                cellTitle = isBonusDone
                  ? `انجام اضافه در روز استراحت (${toShamsiShort(meta.gregDate)})`
                  : habit.allow_bonus_days
                    ? `روز استراحت — ثبت اضافه مجاز (${toShamsiShort(meta.gregDate)})`
                    : `روز استراحت برنامه (${toShamsiShort(meta.gregDate)})`;
              }

              return (
                <span
                  title={cellTitle}
                  className={`relative flex h-full w-full items-center justify-center rounded-lg text-xs font-medium ${
                    allowedClick ? "cursor-pointer hover:opacity-80 transition-all" : "cursor-not-allowed"
                  } ${isLockedRest && !isDone ? "opacity-50" : ""}`}
                  style={{
                    backgroundColor: isDone
                      ? habit.color
                      : isLockedRest
                        ? "rgba(128,128,128,0.03)"
                        : cardBg,
                    color: isDone
                      ? "#fff"
                      : meta.isFuture
                        ? `${fgMuted}33`
                        : fgMuted,
                    border:
                      !isScheduled && !isDone
                        ? `1px dashed ${isLockedRest ? "rgba(148,163,184,0.28)" : cardBorder}`
                        : undefined,
                    outline: isTodayCell ? "1px solid rgba(129,140,248,0.6)" : "none",
                  }}
                >
                  {isDone ? (
                    <span className="inline-flex items-center gap-0.5">
                      <Check className="h-3 w-3" />
                      {isBonusDone && <span className="text-[10px] font-bold">+</span>}
                    </span>
                  ) : isLockedRest ? (
                    <span className="text-[11px]">—</span>
                  ) : (
                    toPersianDigits(_day)
                  )}
                </span>
              );
            }}
          />
          <div className="mt-4 grid grid-cols-3 gap-2">
            <div className="rounded-xl p-2 text-center" style={{ backgroundColor: "rgba(16,185,129,0.1)" }}>
              <div className="text-lg font-bold" style={{ color: "#34d399" }}>{toPersianDigits(doneCount)}</div>
              <div className="text-xs" style={{ color: fgMuted }}>انجام شد</div>
              {bonusCount > 0 && (
                <div className="text-[10px] font-semibold text-emerald-300/90 mt-0.5">
                  +{toPersianDigits(bonusCount)} اضافه
                </div>
              )}
            </div>
            <div className="rounded-xl p-2 text-center" style={{ backgroundColor: "rgba(244,63,94,0.1)" }}>
              <div className="text-lg font-bold" style={{ color: "#f87171" }}>{toPersianDigits(isFutureMonth ? 0 : notDoneCount)}</div>
              <div className="text-xs" style={{ color: fgMuted }}>انجام نشد</div>
            </div>
            <div className="rounded-xl p-2 text-center" style={{ backgroundColor: "rgba(99,102,241,0.1)" }}>
              <div className="text-lg font-bold" style={{ color: "#818cf8" }}>{toPersianDigits(percentage)}٪</div>
              <div className="text-xs" style={{ color: fgMuted }}>درصد موظف</div>
            </div>
          </div>

          {/* Section: Move to Group */}
          <div className="mt-4 pt-4 border-t border-dashed" style={{ borderColor: cardBorder }}>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold" style={{ color: fgMuted }}>گروه‌بندی عادت:</span>
              <div className="relative">
                <button
                  onClick={() => setShowMoveDropdown(!showMoveDropdown)}
                  className="flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-all hover:opacity-85 cursor-pointer"
                  style={{ backgroundColor: "rgba(128,128,128,0.08)", border: `1px solid ${cardBorder}`, color: fg }}
                >
                  <FolderInput className="h-3.5 w-3.5 text-indigo-400" />
                  <span>انتقال به گروه</span>
                </button>
                <AnimatePresence>
                  {showMoveDropdown && (
                    <motion.div
                      initial={{ opacity: 0, y: 5 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: 5 }}
                      className="absolute left-0 bottom-full mb-2 z-50 w-48 rounded-xl p-1.5 shadow-xl border overflow-hidden"
                      style={{ backgroundColor: bg, borderColor: cardBorder }}
                    >
                      <div className="max-h-40 overflow-y-auto space-y-0.5">
                        <button
                          onClick={() => handleMoveToGroup(null)}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-right text-xs transition-colors hover:bg-white/5 cursor-pointer"
                          style={{ color: !habit.group_id ? "#818cf8" : fg }}
                        >
                          <span>بدون گروه (خارج از گروه)</span>
                          {!habit.group_id && <Check className="h-3.5 w-3.5" />}
                        </button>
                        {groups.map((g) => (
                          <button
                            key={g.id}
                            onClick={() => handleMoveToGroup(g.id)}
                            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-right text-xs transition-colors hover:bg-white/5 cursor-pointer"
                            style={{ color: habit.group_id === g.id ? g.color : fg }}
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: g.color }} />
                              <span>{g.name}</span>
                            </div>
                            {habit.group_id === g.id && <Check className="h-3.5 w-3.5" style={{ color: g.color }} />}
                          </button>
                        ))}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
