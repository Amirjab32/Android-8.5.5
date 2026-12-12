import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Timer, X, CalendarClock } from "lucide-react";
import {
  MAX_NOTE_TIMER_DAYS,
  calculateTargetMs,
  formatDurationLabel,
  formatShamsiTargetDateTime,
} from "@/lib/noteTimers";
import { toPersianDigits } from "@/lib/shamsi";
import { useThemeStyles } from "@/lib/useThemeStyles";

interface NoteTimerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (params: { days: number; hours: number; minutes: number }) => void;
}

function parseFieldInt(raw: string, max?: number): number {
  if (!raw.trim()) return 0;
  const parsed = Math.floor(Number(raw));
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  if (max !== undefined && parsed > max) return max;
  return parsed;
}

export default function NoteTimerModal({
  isOpen,
  onClose,
  onConfirm,
}: NoteTimerModalProps) {
  const { isDark, fg, fgMuted, cardBorder, inputBg } = useThemeStyles();

  const [daysStr, setDaysStr] = useState("");
  const [hoursStr, setHoursStr] = useState("");
  const [minutesStr, setMinutesStr] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!isOpen) return;
    setDaysStr("");
    setHoursStr("");
    setMinutesStr("");
    setNowMs(Date.now());

    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, [isOpen]);

  const days = parseFieldInt(daysStr, MAX_NOTE_TIMER_DAYS);
  const hours = parseFieldInt(hoursStr);
  const minutes = parseFieldInt(minutesStr);
  const totalMinutes = (days * 24 + hours) * 60 + minutes;
  const isValid = totalMinutes > 0;

  const targetMs = isValid ? calculateTargetMs(days, hours, minutes, nowMs) : nowMs;
  const targetShamsiPreview = isValid ? formatShamsiTargetDateTime(targetMs) : "";
  const durationLabel = isValid ? formatDurationLabel(days, hours, minutes) : "";

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid) return;
    onConfirm({ days, hours, minutes });
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
          dir="rtl"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          onClick={onClose}
        >
          <motion.div
            className="w-full max-w-md rounded-2xl border shadow-2xl overflow-hidden"
            style={{
              backgroundColor: isDark ? "#111114" : "#ffffff",
              borderColor: cardBorder,
            }}
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div
              className="px-5 py-3.5 border-b flex items-center justify-between gap-3"
              style={{ borderColor: cardBorder }}
            >
              <div className="flex items-center gap-2.5">
                <div className="h-8 w-8 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-400 shrink-0">
                  <Timer className="h-4 w-4" strokeWidth={1.75} />
                </div>
                <div>
                  <h3 className="text-sm font-bold" style={{ color: fg }}>
                    تنظیم تایمر یادداشت
                  </h3>
                  <p className="text-[11px]" style={{ color: fgMuted }}>
                    درج شمارش معکوس و یادآور در محل مکان‌نما
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
                style={{ color: fgMuted }}
                title="بستن"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>

            {/* Form */}
            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <div className="grid grid-cols-3 gap-3">
                {/* Days */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="note-timer-days"
                    className="block text-xs font-semibold text-center"
                    style={{ color: fgMuted }}
                  >
                    روز
                  </label>
                  <input
                    id="note-timer-days"
                    type="number"
                    min={0}
                    max={MAX_NOTE_TIMER_DAYS}
                    step={1}
                    inputMode="numeric"
                    dir="ltr"
                    value={daysStr}
                    onChange={(e) => setDaysStr(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-xl border px-3 py-2.5 text-center font-mono tabular-nums text-base font-bold outline-none transition-colors focus:border-indigo-500"
                    style={{
                      backgroundColor: inputBg,
                      borderColor: cardBorder,
                      color: fg,
                    }}
                  />
                </div>

                {/* Hours */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="note-timer-hours"
                    className="block text-xs font-semibold text-center"
                    style={{ color: fgMuted }}
                  >
                    ساعت
                  </label>
                  <input
                    id="note-timer-hours"
                    type="number"
                    min={0}
                    step={1}
                    inputMode="numeric"
                    dir="ltr"
                    value={hoursStr}
                    onChange={(e) => setHoursStr(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-xl border px-3 py-2.5 text-center font-mono tabular-nums text-base font-bold outline-none transition-colors focus:border-indigo-500"
                    style={{
                      backgroundColor: inputBg,
                      borderColor: cardBorder,
                      color: fg,
                    }}
                  />
                </div>

                {/* Minutes */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="note-timer-minutes"
                    className="block text-xs font-semibold text-center"
                    style={{ color: fgMuted }}
                  >
                    دقیقه
                  </label>
                  <input
                    id="note-timer-minutes"
                    type="number"
                    min={0}
                    step={1}
                    inputMode="numeric"
                    dir="ltr"
                    autoFocus
                    value={minutesStr}
                    onChange={(e) => setMinutesStr(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-xl border px-3 py-2.5 text-center font-mono tabular-nums text-base font-bold outline-none transition-colors focus:border-indigo-500"
                    style={{
                      backgroundColor: inputBg,
                      borderColor: cardBorder,
                      color: fg,
                    }}
                  />
                </div>
              </div>

              {/* Live Shamsi Target Date/Time Preview */}
              <div
                className="rounded-xl border px-3.5 py-3 space-y-1"
                style={{
                  borderColor: isValid ? "rgba(99, 102, 241, 0.25)" : cardBorder,
                  backgroundColor: isValid
                    ? "rgba(99, 102, 241, 0.08)"
                    : isDark
                      ? "rgba(255,255,255,0.02)"
                      : "rgba(0,0,0,0.02)",
                }}
              >
                {isValid ? (
                  <>
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-400">
                      <CalendarClock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                      <span>زمان دقیق پایان ({durationLabel})</span>
                    </div>
                    <p
                      className="text-xs font-bold font-mono tabular-nums leading-relaxed"
                      style={{ color: fg }}
                    >
                      {targetShamsiPreview}
                    </p>
                  </>
                ) : (
                  <p className="text-[11px] leading-relaxed" style={{ color: fgMuted }}>
                    حداقل یکی از فیلدهای روز (تا {toPersianDigits(MAX_NOTE_TIMER_DAYS)} روز)، ساعت یا دقیقه را وارد کنید.
                  </p>
                )}
              </div>

              {/* Actions */}
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer hover:bg-white/5"
                  style={{ borderColor: cardBorder, color: fgMuted }}
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  disabled={!isValid}
                  className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
                    isValid
                      ? "bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer shadow-xs"
                      : "bg-indigo-600/30 text-white/50 cursor-not-allowed"
                  }`}
                >
                  <Timer className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>ثبت تایمر</span>
                </button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
