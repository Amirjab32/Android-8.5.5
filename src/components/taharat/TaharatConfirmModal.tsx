import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Droplets, ShieldAlert, ShieldCheck, X } from "lucide-react";
import { toPersianDigits } from "@/lib/shamsi";
import { TaharatStatus } from "@/lib/taharat";
import { useThemeStyles } from "@/lib/useThemeStyles";

interface Props {
  targetStatus: TaharatStatus;
  onConfirm: () => void;
  onCancel: () => void;
}

const COUNTDOWN_MS = 2000;

export default function TaharatConfirmModal({ targetStatus, onConfirm, onCancel }: Props) {
  const { isDark, bg, fg, fgMuted, cardBg, cardBorder } = useThemeStyles();
  const [remainingMs, setRemainingMs] = useState(COUNTDOWN_MS);

  useEffect(() => {
    const startedAt = Date.now();
    setRemainingMs(COUNTDOWN_MS);

    const interval = setInterval(() => {
      const elapsed = Date.now() - startedAt;
      const next = Math.max(0, COUNTDOWN_MS - elapsed);
      setRemainingMs(next);
      if (next <= 0) {
        clearInterval(interval);
      }
    }, 50);

    return () => clearInterval(interval);
  }, [targetStatus]);

  const secondsLeft = Math.ceil(remainingMs / 1000);
  const progressPct = Math.min(100, Math.max(0, ((COUNTDOWN_MS - remainingMs) / COUNTDOWN_MS) * 100));
  const isReady = remainingMs <= 0;

  const isToPak = targetStatus === "pak";
  const accentColor = isToPak ? "#10b981" : "#f43f5e";
  const accentSoftBg = isToPak ? "rgba(16, 185, 129, 0.12)" : "rgba(244, 63, 94, 0.12)";
  const accentTextColor = isToPak ? (isDark ? "#34d399" : "#059669") : isDark ? "#fb7185" : "#e11d48";
  const targetLabel = isToPak ? "پاک" : "جنابت";

  return (
    <motion.div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      dir="rtl"
    >
      {/* Backdrop */}
      <div
        className="absolute inset-0"
        style={{ backgroundColor: "rgba(0,0,0,0.65)", backdropFilter: "blur(6px)" }}
        onClick={onCancel}
      />

      {/* Modal Card */}
      <motion.div
        className="relative z-10 w-full max-w-md rounded-2xl p-6 shadow-2xl"
        style={{ backgroundColor: bg, border: `1px solid ${cardBorder}` }}
        initial={{ scale: 0.92, y: 18, opacity: 0 }}
        animate={{ scale: 1, y: 0, opacity: 1 }}
        exit={{ scale: 0.92, y: 18, opacity: 0 }}
        transition={{ type: "spring", damping: 25, stiffness: 300 }}
      >
        {/* Header */}
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2 text-amber-500">
            <ShieldCheck className="h-5 w-5" />
            <span className="font-bold text-sm">تایید امنیتی تغییر وضعیت</span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="بستن پنجره تایید"
            className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-white/10 cursor-pointer"
            style={{ border: `1px solid ${cardBorder}`, color: fgMuted }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="text-center py-2">
          <div
            className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full"
            style={{ backgroundColor: accentSoftBg, color: accentTextColor }}
          >
            {isToPak ? <Droplets className="h-6 w-6" /> : <ShieldAlert className="h-6 w-6" />}
          </div>
          <h3 className="text-base font-extrabold leading-snug" style={{ color: fg }}>
            آیا مطمئن هستید می‌خواهید این تغییر را اعمال کنید؟
          </h3>
          <div
            className="mt-3 rounded-xl px-4 py-2.5 text-xs font-bold"
            style={{
              backgroundColor: cardBg,
              border: `1px solid ${cardBorder}`,
              color: accentTextColor,
            }}
          >
            {isToPak ? "تغییر وضعیت از جنابت به پاک" : "تغییر وضعیت از پاک به جنابت"}
          </div>
          <p className="mt-3 text-xs leading-relaxed" style={{ color: fgMuted }}>
            {isToPak
              ? "زمان پایان بازه جنابت و شروع وضعیت پاک در تاریخچه ثبت خواهد شد."
              : "زمان پایان وضعیت پاک و شروع بازه جنابت در تاریخچه و ریزتم سراسری ثبت خواهد شد."}
          </p>
        </div>

        {/* 2-Second Countdown */}
        <div className="mt-4 flex flex-col items-center">
          {!isReady ? (
            <div className="flex flex-col items-center gap-1.5">
              <span className="text-xs font-medium" style={{ color: fgMuted }}>
                جهت اطمینان از عدم لمس تصادفی صبر کنید...
              </span>
              <div className="flex items-center justify-center h-10 w-10 rounded-full bg-amber-500/10 text-amber-500 font-mono tabular-nums font-bold text-lg">
                {toPersianDigits(secondsLeft)}
              </div>
            </div>
          ) : (
            <div className="text-xs font-bold flex items-center gap-1.5" style={{ color: accentTextColor }}>
              <span>✓ دکمه تایید اکنون فعال است</span>
            </div>
          )}

          {/* Progress Bar */}
          <div
            className="mt-3 w-full h-1.5 rounded-full overflow-hidden"
            style={{ backgroundColor: isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.08)" }}
          >
            <div
              className="h-full transition-all duration-75"
              style={{
                width: `${progressPct}%`,
                backgroundColor: isReady ? accentColor : "#6366f1",
              }}
            />
          </div>
        </div>

        {/* Actions */}
        <div className="mt-5 flex gap-3">
          <button
            type="button"
            data-testid="taharat-confirm-submit"
            onClick={() => {
              if (isReady) onConfirm();
            }}
            disabled={!isReady}
            className="flex-1 flex items-center justify-center gap-2 rounded-xl py-3 text-xs font-bold transition-all disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
            style={{
              backgroundColor: isReady ? accentColor : "rgba(128, 128, 128, 0.16)",
              color: isReady ? "#ffffff" : fgMuted,
              boxShadow: isReady ? `0 6px 16px -4px ${accentColor}66` : "none",
            }}
          >
            {isToPak ? <Droplets className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}
            <span>
              {isReady
                ? `تایید تغییر به ${targetLabel}`
                : `تایید تغییر (${toPersianDigits(secondsLeft)})`}
            </span>
          </button>

          <button
            type="button"
            data-testid="taharat-confirm-cancel"
            onClick={onCancel}
            className="flex-1 rounded-xl py-3 text-xs font-bold transition-colors hover:bg-white/10 cursor-pointer"
            style={{ border: `1px solid ${cardBorder}`, color: fg }}
          >
            انصراف
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
