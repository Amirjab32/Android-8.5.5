import { useEffect, useState } from "react";
import {
  TAHARAT_CHANGED_EVENT,
  TaharatStatus,
  TaharatStore,
} from "@/lib/taharat";
import { useThemeStyles } from "@/lib/useThemeStyles";

export default function TaharatAmbientOverlay() {
  const { isDark } = useThemeStyles();
  const [status, setStatus] = useState<TaharatStatus>(() => TaharatStore.getCurrentStatus());

  useEffect(() => {
    const syncStatus = () => {
      setStatus(TaharatStore.getCurrentStatus());
    };

    window.addEventListener(TAHARAT_CHANGED_EVENT, syncStatus);
    window.addEventListener("focusflow-data-changed", syncStatus);
    window.addEventListener("focusflow-db-synced", syncStatus);
    window.addEventListener("storage", syncStatus);

    return () => {
      window.removeEventListener(TAHARAT_CHANGED_EVENT, syncStatus);
      window.removeEventListener("focusflow-data-changed", syncStatus);
      window.removeEventListener("focusflow-db-synced", syncStatus);
      window.removeEventListener("storage", syncStatus);
    };
  }, []);

  if (status === "pak") {
    return null;
  }

  const basePerimeterGradient = isDark
    ? [
        "linear-gradient(to bottom, rgba(220, 38, 38, 0.24) 0%, rgba(190, 18, 60, 0.1) 18%, transparent 42%)",
        "linear-gradient(to top, rgba(190, 18, 60, 0.22) 0%, rgba(159, 18, 57, 0.08) 18%, transparent 40%)",
        "linear-gradient(to right, rgba(190, 18, 60, 0.14) 0%, transparent 24%, transparent 76%, rgba(190, 18, 60, 0.14) 100%)",
        "radial-gradient(ellipse at center, rgba(190, 18, 60, 0.025) 36%, rgba(220, 38, 38, 0.14) 72%, rgba(244, 63, 94, 0.26) 100%)",
      ].join(", ")
    : [
        "linear-gradient(to bottom, rgba(225, 29, 72, 0.2) 0%, rgba(220, 38, 38, 0.08) 18%, transparent 40%)",
        "linear-gradient(to top, rgba(225, 29, 72, 0.17) 0%, rgba(190, 18, 60, 0.06) 18%, transparent 38%)",
        "linear-gradient(to right, rgba(225, 29, 72, 0.12) 0%, transparent 22%, transparent 78%, rgba(225, 29, 72, 0.12) 100%)",
        "radial-gradient(ellipse at center, transparent 38%, rgba(225, 29, 72, 0.11) 74%, rgba(220, 38, 38, 0.22) 100%)",
      ].join(", ");

  return (
    <div
      aria-hidden="true"
      data-testid="taharat-ambient-overlay"
      data-taharat-status="janabat"
      className="fixed inset-0 z-[55] pointer-events-none select-none overflow-hidden"
    >
      {/* Persistent perimeter border + edge washes with clear center readability */}
      <div
        className="absolute inset-0"
        style={{
          backgroundImage: basePerimeterGradient,
          boxShadow: isDark
            ? "inset 0 0 0 2px rgba(244, 63, 94, 0.72), inset 0 0 24px rgba(220, 38, 38, 0.22)"
            : "inset 0 0 0 2px rgba(220, 38, 38, 0.78), inset 0 0 22px rgba(220, 38, 38, 0.18)",
        }}
      />

      {/* Breathing inner red aura */}
      <div
        className="absolute inset-0 taharat-janabat-pulse"
        style={{
          background: isDark
            ? "radial-gradient(ellipse at center, transparent 44%, rgba(220, 38, 38, 0.08) 76%, rgba(244, 63, 94, 0.18) 100%)"
            : "radial-gradient(ellipse at center, transparent 46%, rgba(225, 29, 72, 0.07) 76%, rgba(220, 38, 38, 0.16) 100%)",
          boxShadow: isDark
            ? "inset 0 0 42px rgba(220, 38, 38, 0.42), inset 0 0 110px rgba(190, 18, 60, 0.28)"
            : "inset 0 0 38px rgba(220, 38, 38, 0.3), inset 0 0 96px rgba(190, 18, 60, 0.18)",
        }}
      />
    </div>
  );
}
