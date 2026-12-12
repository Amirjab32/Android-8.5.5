import { useState, useEffect, useRef } from "react";
import { motion } from "framer-motion";
import { X, CalendarDays, Lock } from "lucide-react";
import {
  Habit,
  WeekdayIndex,
  formatHabitWeekdaysPersian,
  normalizeHabitWeekdays,
  sanitizeScheduleHistory,
} from "@/lib/store";
import { toShamsiShort } from "@/lib/shamsi";
import { useThemeStyles } from "@/lib/useThemeStyles";
import HabitSchedulePicker from "./HabitSchedulePicker";

interface Props {
  habit: Habit;
  colors: string[];
  onClose: () => void;
  onSave: (updated: Partial<Habit>) => void;
}

export default function HabitEditModal({ habit, colors, onClose, onSave }: Props) {
  const { fg, fgMuted, bg, cardBg, cardBorder } = useThemeStyles();
  const isSystemHabit = habit.id === "system-habit-stay-in-study";

  const [name, setName] = useState(habit.name);
  const [color, setColor] = useState(habit.color || colors[0]);
  const [weekdays, setWeekdays] = useState<WeekdayIndex[]>(
    normalizeHabitWeekdays(habit.target_weekdays)
  );
  const [allowBonusDays, setAllowBonusDays] = useState<boolean>(
    Boolean(habit.allow_bonus_days)
  );
  const modalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (modalRef.current && !modalRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [onClose]);

  const history = sanitizeScheduleHistory(habit.schedule_history);

  const handleSubmit = () => {
    const payload: Partial<Habit> = {
      color,
      target_weekdays: weekdays,
      allow_bonus_days: allowBonusDays,
    };
    if (!isSystemHabit && name.trim()) {
      payload.name = name.trim();
    }
    onSave(payload);
    onClose();
  };

  return (
    <motion.div
      className="fixed inset-0 z-50 flex items-end justify-center p-4 sm:items-center"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      dir="rtl"
    >
      <div
        className="fixed inset-0"
        style={{ backgroundColor: "rgba(0,0,0,0.65)", backdropFilter: "blur(6px)" }}
      />
      <motion.div
        ref={modalRef}
        initial={{ y: 30, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 30, opacity: 0 }}
        transition={{ duration: 0.16 }}
        className="relative z-10 w-full max-w-md rounded-2xl p-5 shadow-2xl space-y-4"
        style={{ backgroundColor: bg, border: `1px solid ${cardBorder}` }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-4.5 w-4.5 text-indigo-400" />
            <h3 className="text-sm font-bold" style={{ color: fg }}>
              ویرایش برنامه و مشخصات عادت
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-lg cursor-pointer"
            style={{ border: `1px solid ${cardBorder}`, color: fgMuted }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-semibold" style={{ color: fgMuted }}>
                نام عادت:
              </label>
              {isSystemHabit && (
                <span className="inline-flex items-center gap-1 text-[10px] text-amber-400">
                  <Lock className="h-3 w-3" />
                  عنوان عادت سیستم ثابت است
                </span>
              )}
            </div>
            <input
              type="text"
              value={name}
              disabled={isSystemHabit}
              onChange={(e) => setName(e.target.value)}
              className={`w-full rounded-xl px-3.5 py-2 text-xs outline-none ${
                isSystemHabit ? "opacity-60 cursor-not-allowed" : ""
              }`}
              style={{ border: `1px solid ${cardBorder}`, backgroundColor: cardBg, color: fg }}
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-[11px] font-semibold" style={{ color: fgMuted }}>
              رنگ شاخص:
            </span>
            <div className="flex gap-2">
              {colors.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className="h-6 w-6 rounded-full transition-transform hover:scale-110 cursor-pointer"
                  style={{
                    backgroundColor: c,
                    transform: color === c ? "scale(1.2)" : "scale(1)",
                    outline: color === c ? "2px solid rgba(255,255,255,0.45)" : "none",
                    outlineOffset: "2px",
                  }}
                />
              ))}
            </div>
          </div>

          <div
            className="rounded-xl p-3 border"
            style={{ borderColor: cardBorder, backgroundColor: cardBg }}
          >
            <HabitSchedulePicker
              weekdays={weekdays}
              onChangeWeekdays={setWeekdays}
              allowBonusDays={allowBonusDays}
              onChangeAllowBonusDays={setAllowBonusDays}
            />
          </div>

          {history.length > 0 && (
            <div
              className="rounded-xl border px-3 py-2 space-y-1 text-[10px]"
              style={{ borderColor: cardBorder, color: fgMuted }}
            >
              <div className="font-semibold" style={{ color: fg }}>
                تاریخچه برنامه ثبت‌شده (محاسبه دقیق درصد ماهانه):
              </div>
              <div className="space-y-0.5 max-h-20 overflow-y-auto">
                {history.map((entry) => (
                  <div key={entry.effective_from} className="flex items-center justify-between gap-2">
                    <span>
                      {entry.effective_from === "1970-01-01"
                        ? "برنامه پایه اولیه"
                        : `از ${toShamsiShort(entry.effective_from)}`}
                    </span>
                    <span className="font-semibold" style={{ color: fg }}>
                      {formatHabitWeekdaysPersian(entry.weekdays)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-xs font-medium cursor-pointer"
            style={{ border: `1px solid ${cardBorder}`, color: fgMuted }}
          >
            انصراف
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!isSystemHabit && !name.trim()}
            className="rounded-xl bg-indigo-500 px-5 py-2 text-xs font-bold text-white hover:bg-indigo-600 disabled:opacity-40 cursor-pointer"
          >
            ذخیره تغییرات
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
