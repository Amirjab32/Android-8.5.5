import { motion } from "framer-motion";
import { Droplets, ShieldAlert } from "lucide-react";
import { TaharatStatus, triggerTaharatHaptic } from "@/lib/taharat";
import { useThemeStyles } from "@/lib/useThemeStyles";

interface Props {
  status: TaharatStatus;
  onRequestSwitch: (targetStatus: TaharatStatus) => void;
}

export default function TaharatRockerSwitch({ status, onRequestSwitch }: Props) {
  const { isDark, fg, fgMuted, cardBorder } = useThemeStyles();

  const isPakActive = status === "pak";
  const isJanabatActive = status === "janabat";

  const handlePress = (target: TaharatStatus) => {
    if (target === status) {
      triggerTaharatHaptic(target);
      return;
    }
    triggerTaharatHaptic(target);
    onRequestSwitch(target);
  };

  const housingBg = isDark ? "#121215" : "#f1f5f9";
  const wellBg = isDark ? "#08080a" : "#e2e8f0";
  const inactiveSurface = isDark
    ? "linear-gradient(180deg, #1d1d22 0%, #16161a 100%)"
    : "linear-gradient(180deg, #ffffff 0%, #f1f5f9 100%)";

  return (
    <div className="w-full max-w-xl mx-auto">
      {/* Outer Switch Faceplate / Housing */}
      <div
        className="rounded-3xl p-2.5 sm:p-3 transition-colors"
        style={{
          backgroundColor: housingBg,
          border: `1px solid ${cardBorder}`,
          boxShadow: isDark
            ? "0 18px 40px -20px rgba(0, 0, 0, 0.85), inset 0 1px 0 rgba(255, 255, 255, 0.05)"
            : "0 14px 32px -18px rgba(15, 23, 42, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.9)",
        }}
      >
        {/* Recessed Switch Well with 3D Perspective (dir="ltr" locks Left=جنابت, Right=پاک) */}
        <div
          dir="ltr"
          role="radiogroup"
          aria-label="کلید دوحالته وضعیت طهارت"
          className="rounded-2xl p-1.5"
          style={{
            backgroundColor: wellBg,
            perspective: "1100px",
            boxShadow: isDark
              ? "inset 0 3px 10px rgba(0, 0, 0, 0.85)"
              : "inset 0 3px 8px rgba(15, 23, 42, 0.16)",
          }}
        >
          <motion.div
            className="relative grid grid-cols-2 rounded-xl overflow-hidden"
            style={{ transformStyle: "preserve-3d" }}
            animate={{ rotateY: isPakActive ? 4.5 : -4.5 }}
            transition={{ type: "spring", stiffness: 320, damping: 24, mass: 0.75 }}
          >
            {/* LEFT PADDLE: جنابت */}
            <motion.button
              type="button"
              role="radio"
              aria-checked={isJanabatActive}
              data-testid="taharat-switch-janabat"
              onClick={() => handlePress("janabat")}
              whileTap={{ scale: 0.985 }}
              dir="rtl"
              className="relative flex flex-col items-center justify-center gap-2.5 min-h-[142px] sm:min-h-[164px] px-4 py-5 cursor-pointer select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 transition-all duration-200"
              style={
                isJanabatActive
                  ? {
                      background: isDark
                        ? "linear-gradient(180deg, rgba(244, 63, 94, 0.22) 0%, rgba(190, 18, 60, 0.28) 100%)"
                        : "linear-gradient(180deg, rgba(254, 226, 226, 0.95) 0%, rgba(254, 205, 211, 0.9) 100%)",
                      boxShadow: isDark
                        ? "inset 0 6px 18px rgba(0, 0, 0, 0.65), inset 0 0 0 1.5px rgba(244, 63, 94, 0.55)"
                        : "inset 0 5px 14px rgba(159, 18, 57, 0.22), inset 0 0 0 1.5px rgba(225, 29, 72, 0.55)",
                      transform: "translateY(1px)",
                    }
                  : {
                      background: inactiveSurface,
                      boxShadow: isDark
                        ? "0 6px 14px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.06)"
                        : "0 4px 10px rgba(15, 23, 42, 0.1), inset 0 1px 0 rgba(255, 255, 255, 1)",
                    }
              }
            >
              {/* Top Rocker LED Slot */}
              <span
                aria-hidden="true"
                className="h-1.5 w-12 rounded-full transition-all duration-200"
                style={{
                  backgroundColor: isJanabatActive
                    ? "#f43f5e"
                    : isDark
                    ? "rgba(255,255,255,0.08)"
                    : "rgba(15,23,42,0.1)",
                  boxShadow: isJanabatActive ? "0 0 14px rgba(244, 63, 94, 0.85)" : "none",
                }}
              />

              <div
                className="flex h-11 w-11 items-center justify-center rounded-xl transition-colors"
                style={{
                  backgroundColor: isJanabatActive
                    ? "rgba(244, 63, 94, 0.18)"
                    : isDark
                    ? "rgba(255,255,255,0.04)"
                    : "rgba(15,23,42,0.05)",
                  color: isJanabatActive ? (isDark ? "#fb7185" : "#e11d48") : fgMuted,
                }}
              >
                <ShieldAlert className="h-6 w-6" />
              </div>

              <div className="text-center space-y-1">
                <div
                  className="text-xl sm:text-2xl font-extrabold tracking-tight"
                  style={{
                    color: isJanabatActive ? (isDark ? "#fda4af" : "#be123c") : fg,
                  }}
                >
                  جنابت
                </div>
                <div
                  className="text-[11px] font-medium"
                  style={{
                    color: isJanabatActive
                      ? isDark
                        ? "rgba(253, 164, 175, 0.85)"
                        : "#be123c"
                      : fgMuted,
                  }}
                >
                  {isJanabatActive ? "وضعیت فعال" : "تغییر به جنابت"}
                </div>
              </div>
            </motion.button>

            {/* Center Mechanical Pivot Seam */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 w-[3px] z-10"
              style={{
                background: isDark
                  ? "linear-gradient(180deg, rgba(0,0,0,0.9) 0%, rgba(255,255,255,0.08) 50%, rgba(0,0,0,0.9) 100%)"
                  : "linear-gradient(180deg, rgba(15,23,42,0.25) 0%, rgba(255,255,255,0.85) 50%, rgba(15,23,42,0.25) 100%)",
              }}
            />

            {/* RIGHT PADDLE: پاک */}
            <motion.button
              type="button"
              role="radio"
              aria-checked={isPakActive}
              data-testid="taharat-switch-pak"
              onClick={() => handlePress("pak")}
              whileTap={{ scale: 0.985 }}
              dir="rtl"
              className="relative flex flex-col items-center justify-center gap-2.5 min-h-[142px] sm:min-h-[164px] px-4 py-5 cursor-pointer select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition-all duration-200"
              style={
                isPakActive
                  ? {
                      background: isDark
                        ? "linear-gradient(180deg, rgba(16, 185, 129, 0.22) 0%, rgba(5, 150, 105, 0.28) 100%)"
                        : "linear-gradient(180deg, rgba(209, 250, 229, 0.95) 0%, rgba(167, 243, 208, 0.9) 100%)",
                      boxShadow: isDark
                        ? "inset 0 6px 18px rgba(0, 0, 0, 0.65), inset 0 0 0 1.5px rgba(16, 185, 129, 0.55)"
                        : "inset 0 5px 14px rgba(6, 95, 70, 0.2), inset 0 0 0 1.5px rgba(5, 150, 105, 0.55)",
                      transform: "translateY(1px)",
                    }
                  : {
                      background: inactiveSurface,
                      boxShadow: isDark
                        ? "0 6px 14px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.06)"
                        : "0 4px 10px rgba(15, 23, 42, 0.1), inset 0 1px 0 rgba(255, 255, 255, 1)",
                    }
              }
            >
              {/* Top Rocker LED Slot */}
              <span
                aria-hidden="true"
                className="h-1.5 w-12 rounded-full transition-all duration-200"
                style={{
                  backgroundColor: isPakActive
                    ? "#10b981"
                    : isDark
                    ? "rgba(255,255,255,0.08)"
                    : "rgba(15,23,42,0.1)",
                  boxShadow: isPakActive ? "0 0 14px rgba(16, 185, 129, 0.85)" : "none",
                }}
              />

              <div
                className="flex h-11 w-11 items-center justify-center rounded-xl transition-colors"
                style={{
                  backgroundColor: isPakActive
                    ? "rgba(16, 185, 129, 0.18)"
                    : isDark
                    ? "rgba(255,255,255,0.04)"
                    : "rgba(15,23,42,0.05)",
                  color: isPakActive ? (isDark ? "#34d399" : "#059669") : fgMuted,
                }}
              >
                <Droplets className="h-6 w-6" />
              </div>

              <div className="text-center space-y-1">
                <div
                  className="text-xl sm:text-2xl font-extrabold tracking-tight"
                  style={{
                    color: isPakActive ? (isDark ? "#6ee7b7" : "#047857") : fg,
                  }}
                >
                  پاک
                </div>
                <div
                  className="text-[11px] font-medium"
                  style={{
                    color: isPakActive
                      ? isDark
                        ? "rgba(110, 231, 183, 0.85)"
                        : "#047857"
                      : fgMuted,
                  }}
                >
                  {isPakActive ? "وضعیت فعال" : "تغییر به پاک"}
                </div>
              </div>
            </motion.button>
          </motion.div>
        </div>
      </div>
    </div>
  );
}
