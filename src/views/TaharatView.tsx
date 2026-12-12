import { useEffect, useMemo, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { Clock, Droplets, History, Lock, ShieldAlert, Unlock } from "lucide-react";
import { toPersianDigits } from "@/lib/shamsi";
import {
  TAHARAT_CHANGED_EVENT,
  TaharatState,
  TaharatStatus,
  TaharatStore,
  computeTaharatStats,
  formatDurationPersian,
  formatLiveClock,
  formatShamsiDateTime,
} from "@/lib/taharat";
import { useThemeStyles } from "@/lib/useThemeStyles";
import TaharatRockerSwitch from "@/components/taharat/TaharatRockerSwitch";
import TaharatConfirmModal from "@/components/taharat/TaharatConfirmModal";

export default function TaharatView() {
  const { isDark, fg, fgMuted, cardBg, cardBorder } = useThemeStyles();
  const [state, setState] = useState<TaharatState>(() => TaharatStore.getState());
  const [now, setNow] = useState<number>(() => Date.now());
  const [pendingTarget, setPendingTarget] = useState<TaharatStatus | null>(null);
  const [safeMode, setSafeMode] = useState<boolean>(() => {
    return localStorage.getItem("focusflow_safe_mode") !== "false";
  });

  useEffect(() => {
    const syncState = () => setState(TaharatStore.getState());
    const syncSafeMode = () => setSafeMode(localStorage.getItem("focusflow_safe_mode") !== "false");
    const syncAll = () => {
      syncState();
      syncSafeMode();
    };

    window.addEventListener(TAHARAT_CHANGED_EVENT, syncState);
    window.addEventListener("focusflow-data-changed", syncState);
    window.addEventListener("focusflow-db-synced", syncAll);
    window.addEventListener("safe-mode-changed", syncSafeMode);

    return () => {
      window.removeEventListener(TAHARAT_CHANGED_EVENT, syncState);
      window.removeEventListener("focusflow-data-changed", syncState);
      window.removeEventListener("focusflow-db-synced", syncAll);
      window.removeEventListener("safe-mode-changed", syncSafeMode);
    };
  }, []);

  useEffect(() => {
    const ticker = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(ticker);
  }, []);

  const handleRequestSwitch = (targetStatus: TaharatStatus) => {
    if (targetStatus === state.currentStatus) return;

    const isSafeModeEnabled = localStorage.getItem("focusflow_safe_mode") !== "false";
    if (isSafeModeEnabled) {
      setPendingTarget(targetStatus);
      return;
    }

    const res = TaharatStore.switchStatus(targetStatus);
    if (res.changed) {
      setState(res.state);
      setNow(Date.now());
    }
  };

  const handleConfirmSwitch = () => {
    if (!pendingTarget) return;
    const res = TaharatStore.switchStatus(pendingTarget);
    setPendingTarget(null);
    if (res.changed) {
      setState(res.state);
      setNow(Date.now());
    }
  };

  const isPak = state.currentStatus === "pak";
  const currentElapsedMs = Math.max(0, now - state.currentStartedAt);
  const currentStartFormatted = useMemo(
    () => formatShamsiDateTime(state.currentStartedAt),
    [state.currentStartedAt]
  );
  const stats = useMemo(() => computeTaharatStats(state, now), [state, now]);

  const pakTextColor = isDark ? "#34d399" : "#059669";
  const janabatTextColor = isDark ? "#fb7185" : "#e11d48";
  const activeAccentColor = isPak ? pakTextColor : janabatTextColor;
  const dividerColor = isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.09)";

  return (
    <div dir="rtl" className="space-y-6 pb-8">
      {/* Page Header */}
      <header className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight" style={{ color: fg }}>
            وضعیت طهارت
          </h1>
          <p className="mt-1 text-xs sm:text-sm" style={{ color: fgMuted }}>
            کلید دوحالته ثبت وضعیت پاک و جنابت همراه با تاریخچه دقیق و یادآور محیطی در کل برنامه
          </p>
        </div>
        <div
          className="inline-flex items-center gap-1.5 text-xs font-medium self-start sm:self-auto"
          style={{ color: fgMuted }}
        >
          {safeMode ? (
            <>
              <Lock className="h-3.5 w-3.5 text-amber-500" />
              <span>حالت امنیت فعال (تایید ۲ ثانیه‌ای هنگام تغییر)</span>
            </>
          ) : (
            <>
              <Unlock className="h-3.5 w-3.5 text-indigo-400" />
              <span>تغییر آنی فعال (حالت امنیت غیرفعال)</span>
            </>
          )}
        </div>
      </header>

      {/* 1. Big Mechanical Rocker Switch */}
      <section aria-label="کلید تغییر وضعیت طهارت" className="pt-1">
        <TaharatRockerSwitch status={state.currentStatus} onRequestSwitch={handleRequestSwitch} />
      </section>

      {/* 2. Current Live Status Card */}
      <section
        aria-label="وضعیت فعلی"
        className="rounded-2xl p-5 transition-colors"
        style={{
          backgroundColor: cardBg,
          border: `1px solid ${isPak ? "rgba(16, 185, 129, 0.28)" : "rgba(244, 63, 94, 0.35)"}`,
        }}
      >
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
              style={{
                backgroundColor: isPak ? "rgba(16, 185, 129, 0.12)" : "rgba(244, 63, 94, 0.14)",
                color: activeAccentColor,
              }}
            >
              {isPak ? <Droplets className="h-5 w-5" /> : <ShieldAlert className="h-5 w-5" />}
            </div>
            <div className="space-y-1">
              <div className="text-base sm:text-lg font-extrabold" style={{ color: fg }}>
                {isPak ? "در حال حاضر پاک هستید" : "در حال حاضر جنب هستید"}
              </div>
              <div className="text-xs sm:text-sm leading-relaxed" style={{ color: fgMuted }}>
                <span>از </span>
                <span className="font-semibold tabular-nums" style={{ color: fg }}>
                  {currentStartFormatted.dateText}
                </span>
                <span> · ساعت </span>
                <span className="font-mono font-semibold tabular-nums" style={{ color: fg }}>
                  {currentStartFormatted.timeWithSecondsText}
                </span>
                <span> تا الان</span>
              </div>
              {!isPak && (
                <p className="text-xs font-medium pt-0.5" style={{ color: janabatTextColor }}>
                  هاله قرمز یادآور در تمام بخش‌های برنامه فعال است تا انجام غسل فراموش نشود.
                </p>
              )}
            </div>
          </div>

          <div
            className="flex flex-col items-start md:items-end justify-center gap-1 pt-3 md:pt-0 border-t md:border-t-0"
            style={{ borderColor: dividerColor }}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: fgMuted }}>
              <Clock className="h-3.5 w-3.5" />
              <span>مدت‌زمان سپری‌شده</span>
            </div>
            <div
              className="text-2xl sm:text-3xl font-bold font-mono tabular-nums tracking-tight"
              style={{ color: activeAccentColor }}
            >
              {formatLiveClock(currentElapsedMs)}
            </div>
            <div className="text-xs font-medium tabular-nums" style={{ color: fgMuted }}>
              {formatDurationPersian(currentElapsedMs, true)}
            </div>
          </div>
        </div>
      </section>

      {/* 3. Chronological History List (Newest to Oldest) */}
      <section aria-label="تاریخچه بازه‌های زمانی" className="space-y-3">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4" style={{ color: fgMuted }} />
            <h2 className="text-base font-bold" style={{ color: fg }}>
              تاریخچه بازه‌های زمانی
            </h2>
          </div>
          <span className="text-xs font-medium tabular-nums" style={{ color: fgMuted }}>
            {toPersianDigits(state.history.length)} بازه ثبت‌شده · جدیدترین به قدیمی‌ترین
          </span>
        </div>

        <div
          className="rounded-2xl overflow-hidden"
          style={{ backgroundColor: cardBg, border: `1px solid ${cardBorder}` }}
        >
          {state.history.length === 0 ? (
            <div className="px-5 py-10 text-center space-y-1.5">
              <p className="text-sm font-semibold" style={{ color: fg }}>
                هنوز بازه تکمیل‌شده‌ای در تاریخچه ثبت نشده است
              </p>
              <p className="text-xs" style={{ color: fgMuted }}>
                پس از تغییر وضعیت با کلید بالا، تاریخ و ساعت دقیق شروع و پایان هر بازه در این فهرست ذخیره می‌شود.
              </p>
            </div>
          ) : (
            <div className="divide-y" style={{ borderColor: dividerColor }}>
              {state.history.map((item) => {
                const itemIsPak = item.status === "pak";
                const itemAccent = itemIsPak ? pakTextColor : janabatTextColor;
                const startFmt = formatShamsiDateTime(item.startedAt);
                const endFmt = formatShamsiDateTime(item.endedAt);
                const durationMs = Math.max(0, item.endedAt - item.startedAt);

                return (
                  <div
                    key={item.id}
                    className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 px-4 sm:px-5 py-3.5"
                    style={{ borderColor: dividerColor }}
                  >
                    <div className="flex items-start sm:items-center gap-3 min-w-0">
                      <span
                        className="mt-1.5 sm:mt-0 h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{
                          backgroundColor: itemIsPak ? "#10b981" : "#f43f5e",
                          boxShadow: itemIsPak
                            ? "0 0 8px rgba(16, 185, 129, 0.5)"
                            : "0 0 8px rgba(244, 63, 94, 0.5)",
                        }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-sm font-bold" style={{ color: itemAccent }}>
                            {itemIsPak ? "پاک" : "جنابت"}
                          </span>
                          <span aria-hidden="true" style={{ color: fgMuted }}>
                            ·
                          </span>
                          <span className="text-xs tabular-nums" style={{ color: fg }}>
                            از {startFmt.shortDateText} ({startFmt.timeWithSecondsText})
                          </span>
                          <span className="text-xs tabular-nums" style={{ color: fgMuted }}>
                            تا {endFmt.shortDateText} ({endFmt.timeWithSecondsText})
                          </span>
                        </div>
                        <div className="text-[11px]" style={{ color: fgMuted }}>
                          {startFmt.dateText}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pr-5 sm:pr-0">
                      <span className="text-xs font-mono font-semibold tabular-nums" style={{ color: fg }}>
                        {formatDurationPersian(durationMs, true)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* 4. Minimal Summary Statistics (Strictly Below History) */}
      <section aria-label="خلاصه آماری وضعیت طهارت" className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm font-bold" style={{ color: fg }}>
            خلاصه آماری
          </h2>
          <span className="text-xs tabular-nums" style={{ color: fgMuted }}>
            تعداد کل تغییر وضعیت‌ها: {toPersianDigits(stats.totalTransitions)}
          </span>
        </div>

        <div
          className="rounded-2xl overflow-hidden grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse"
          style={{
            backgroundColor: cardBg,
            border: `1px solid ${cardBorder}`,
            borderColor: cardBorder,
          }}
        >
          {/* Pak Summary */}
          <div className="p-4 sm:p-5 space-y-3" style={{ borderColor: dividerColor }}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-extrabold" style={{ color: pakTextColor }}>
                وضعیت پاک
              </span>
              <span className="text-xs font-medium tabular-nums" style={{ color: fgMuted }}>
                {toPersianDigits(stats.pak.count)} دوره
              </span>
            </div>
            <div className="grid grid-cols-3 gap-3 text-xs">
              <div>
                <div className="text-[11px]" style={{ color: fgMuted }}>
                  مجموع زمان
                </div>
                <div className="mt-1 font-semibold tabular-nums" style={{ color: fg }}>
                  {formatDurationPersian(stats.pak.totalMs, false)}
                </div>
              </div>
              <div>
                <div className="text-[11px]" style={{ color: fgMuted }}>
                  میانگین
                </div>
                <div className="mt-1 font-semibold tabular-nums" style={{ color: fg }}>
                  {stats.pak.count > 0 ? formatDurationPersian(stats.pak.avgMs, false) : "—"}
                </div>
              </div>
              <div>
                <div className="text-[11px]" style={{ color: fgMuted }}>
                  طولانی‌ترین
                </div>
                <div className="mt-1 font-semibold tabular-nums" style={{ color: fg }}>
                  {stats.pak.count > 0 ? formatDurationPersian(stats.pak.maxMs, false) : "—"}
                </div>
              </div>
            </div>
          </div>

          {/* Janabat Summary */}
          <div className="p-4 sm:p-5 space-y-3" style={{ borderColor: dividerColor }}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-extrabold" style={{ color: janabatTextColor }}>
                وضعیت جنابت
              </span>
              <span className="text-xs font-medium tabular-nums" style={{ color: fgMuted }}>
                {toPersianDigits(stats.janabat.count)} دوره
              </span>
            </div>
            <div className="grid grid-cols-3 gap-3 text-xs">
              <div>
                <div className="text-[11px]" style={{ color: fgMuted }}>
                  مجموع زمان
                </div>
                <div className="mt-1 font-semibold tabular-nums" style={{ color: fg }}>
                  {stats.janabat.count > 0 ? formatDurationPersian(stats.janabat.totalMs, false) : "—"}
                </div>
              </div>
              <div>
                <div className="text-[11px]" style={{ color: fgMuted }}>
                  میانگین
                </div>
                <div className="mt-1 font-semibold tabular-nums" style={{ color: fg }}>
                  {stats.janabat.count > 0 ? formatDurationPersian(stats.janabat.avgMs, false) : "—"}
                </div>
              </div>
              <div>
                <div className="text-[11px]" style={{ color: fgMuted }}>
                  طولانی‌ترین
                </div>
                <div className="mt-1 font-semibold tabular-nums" style={{ color: fg }}>
                  {stats.janabat.count > 0 ? formatDurationPersian(stats.janabat.maxMs, false) : "—"}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Safe Mode 2-Second Confirmation Modal */}
      <AnimatePresence>
        {pendingTarget && (
          <TaharatConfirmModal
            targetStatus={pendingTarget}
            onConfirm={handleConfirmSwitch}
            onCancel={() => setPendingTarget(null)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
