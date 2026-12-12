import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ChevronDown, Calendar as CalendarIcon } from "lucide-react";
import { useThemeStyles } from "@/lib/useThemeStyles";
import { getGregorianToday, toPersianDigits, gregorianToJalali, toShamsiShort } from "@/lib/shamsi";
import JalaliCalendar, { DayMeta } from "@/components/shared/JalaliCalendar";

export default function ShamsiDatePicker({
  value,
  onChange,
  accentColorClass,
  label,
  variant = "default",
  buttonTitle,
  open: controlledOpen,
  onOpenChange,
  popoverAlign = "stretch",
  triggerContent,
  triggerClassName,
  headerContent,
}: {
  value: string;
  onChange: (date: string) => void;
  accentColorClass: string;
  label?: string;
  variant?: "default" | "icon";
  buttonTitle?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  popoverAlign?: "stretch" | "left" | "right";
  triggerContent?: React.ReactNode;
  triggerClassName?: string;
  headerContent?: React.ReactNode;
}) {
  const { bg, fg, fgMuted, cardBorder, inputBg } = useThemeStyles();
  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const showCal = isControlled ? controlledOpen : internalOpen;

  const setShowCal = (next: boolean) => {
    if (!isControlled) {
      setInternalOpen(next);
    }
    onOpenChange?.(next);
  };

  const btnRef = useRef<HTMLButtonElement>(null);
  const calRef = useRef<HTMLDivElement>(null);

  const today = getGregorianToday();
  const validGreg = /^\d{4}-\d{2}-\d{2}$/.test(value || "") ? value : today;
  const selJalali = gregorianToJalali(
    ...(validGreg.split("-").map(Number) as [number, number, number])
  );

  const [calJy, setCalJy] = useState(selJalali[0]);
  const [calJm, setCalJm] = useState(selJalali[1]);

  useEffect(() => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value || "")) {
      const jal = gregorianToJalali(...(value.split("-").map(Number) as [number, number, number]));
      setCalJy(jal[0]);
      setCalJm(jal[1]);
    } else if (showCal) {
      const jal = gregorianToJalali(...(today.split("-").map(Number) as [number, number, number]));
      setCalJy(jal[0]);
      setCalJm(jal[1]);
    }
  }, [value, showCal, today]);

  useEffect(() => {
    if (!showCal) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        calRef.current && !calRef.current.contains(e.target as Node) &&
        btnRef.current && !btnRef.current.contains(e.target as Node)
      ) {
        setShowCal(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setShowCal(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [showCal]);

  const prevMonth = () => {
    if (calJm === 1) {
      setCalJy(calJy - 1);
      setCalJm(12);
    } else {
      setCalJm(calJm - 1);
    }
  };

  const nextMonth = () => {
    if (calJm === 12) {
      setCalJy(calJy + 1);
      setCalJm(1);
    } else {
      setCalJm(calJm + 1);
    }
  };

  const handleDayClick = (_day: number, meta: DayMeta) => {
    onChange(meta.gregDate);
    setShowCal(false);
  };

  const popoverAlignClass =
    popoverAlign === "left"
      ? "left-0 w-64 sm:w-72 max-w-[calc(100vw-2rem)]"
      : popoverAlign === "right"
        ? "right-0 w-64 sm:w-72 max-w-[calc(100vw-2rem)]"
        : "left-0 right-0";

  return (
    <div
      className={
        variant === "icon"
          ? "relative flex items-center shrink-0 text-right"
          : "relative text-right"
      }
    >
      {label && variant === "default" && (
        <label className="block text-xs font-medium mb-1.5" style={{ color: fgMuted }}>
          {label}
        </label>
      )}
      {triggerContent ? (
        <button
          ref={btnRef}
          type="button"
          onClick={() => setShowCal(!showCal)}
          className={triggerClassName || "cursor-pointer"}
          title={buttonTitle}
          aria-expanded={showCal}
        >
          {triggerContent}
        </button>
      ) : variant === "icon" ? (
        <button
          ref={btnRef}
          type="button"
          onClick={() => setShowCal(!showCal)}
          className={
            triggerClassName ||
            "p-1.5 rounded-lg transition-colors cursor-pointer hover:bg-indigo-500/15 text-indigo-400 shrink-0"
          }
          title={buttonTitle || "انتخاب تاریخ از تقویم"}
          aria-label={buttonTitle || "انتخاب تاریخ از تقویم"}
          aria-expanded={showCal}
        >
          <CalendarIcon className="h-3.5 w-3.5" strokeWidth={1.75} />
        </button>
      ) : (
        <button
          ref={btnRef}
          type="button"
          onClick={() => setShowCal(!showCal)}
          className="w-full flex items-center justify-between rounded-xl px-4 py-2.5 text-sm transition-all outline-none border focus:ring-2 focus:ring-indigo-500 cursor-pointer"
          style={{ backgroundColor: inputBg, borderColor: cardBorder, color: fg }}
        >
          <span className="flex items-center gap-2">
            <CalendarIcon className="h-4 w-4 text-zinc-400" strokeWidth={1.75} />
            {value ? toShamsiShort(value) : "انتخاب تاریخ..."}
          </span>
          <ChevronDown className="h-4 w-4 text-zinc-400" strokeWidth={1.75} />
        </button>
      )}

      <AnimatePresence>
        {showCal && (
          <motion.div
            ref={calRef}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.14 }}
            className={`absolute ${popoverAlignClass} z-50 mt-2 rounded-2xl p-3.5 shadow-2xl border`}
            style={{ backgroundColor: bg, borderColor: cardBorder }}
            dir="rtl"
          >
            {headerContent && <div className="mb-2.5 pb-2.5 border-b" style={{ borderColor: cardBorder }}>{headerContent}</div>}
            <JalaliCalendar
              jy={calJy}
              jm={calJm}
              onPrev={prevMonth}
              onNext={nextMonth}
              canNext={true}
              todayGreg={today}
              selectedGreg={validGreg}
              onDayClick={handleDayClick}
              renderDay={(day, meta) => {
                const bg2 = meta.isSelected
                  ? accentColorClass === "amber" ? "#f59e0b" : "#6366f1"
                  : meta.isToday
                    ? accentColorClass === "amber" ? "rgba(245,158,11,0.15)" : "rgba(99,102,241,0.15)"
                    : "transparent";
                const color2 = meta.isSelected
                  ? "#fff"
                  : meta.isToday
                    ? accentColorClass === "amber" ? "#f59e0b" : "#818cf8"
                    : `${fgMuted}cc`;
                const outline =
                  meta.isToday && !meta.isSelected
                    ? accentColorClass === "amber" ? "1px solid rgba(245,158,11,0.5)" : "1px solid rgba(99,102,241,0.5)"
                    : "none";
                return (
                  <span
                    className="flex h-full w-full items-center justify-center rounded-lg text-xs font-semibold"
                    style={{ backgroundColor: bg2, color: color2, outline }}
                  >
                    {toPersianDigits(day)}
                  </span>
                );
              }}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
