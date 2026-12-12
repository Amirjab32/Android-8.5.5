import {
  ALL_WEEKDAYS,
  PERSIAN_EVEN_WEEKDAYS,
  PERSIAN_ODD_WEEKDAYS,
  PERSIAN_WEEKDAY_ITEMS,
  WeekdayIndex,
  areHabitWeekdaysEqual,
  normalizeHabitWeekdays,
} from "@/lib/store";
import { useThemeStyles } from "@/lib/useThemeStyles";

interface Props {
  weekdays: WeekdayIndex[];
  onChangeWeekdays: (days: WeekdayIndex[]) => void;
  allowBonusDays: boolean;
  onChangeAllowBonusDays: (allow: boolean) => void;
  compact?: boolean;
}

export default function HabitSchedulePicker({
  weekdays,
  onChangeWeekdays,
  allowBonusDays,
  onChangeAllowBonusDays,
  compact = false,
}: Props) {
  const { fg, fgMuted, cardBorder } = useThemeStyles();
  const normalized = normalizeHabitWeekdays(weekdays);
  const selectedSet = new Set<WeekdayIndex>(normalized);

  const isAllSelected = areHabitWeekdaysEqual(normalized, ALL_WEEKDAYS);
  const isEvenSelected = areHabitWeekdaysEqual(normalized, PERSIAN_EVEN_WEEKDAYS);
  const isOddSelected = areHabitWeekdaysEqual(normalized, PERSIAN_ODD_WEEKDAYS);

  const toggleDay = (day: WeekdayIndex) => {
    if (selectedSet.has(day)) {
      if (selectedSet.size <= 1) return;
      const next = normalized.filter((d) => d !== day);
      onChangeWeekdays(next);
    } else {
      onChangeWeekdays(normalizeHabitWeekdays([...normalized, day]));
    }
  };

  return (
    <div className={compact ? "space-y-2.5" : "space-y-3"} dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-semibold" style={{ color: fgMuted }}>
          روزهای موظف هفته:
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onChangeWeekdays([...ALL_WEEKDAYS])}
            className={`rounded-lg px-2 py-1 text-[10px] font-semibold transition-colors cursor-pointer border ${
              isAllSelected
                ? "border-indigo-500/50 bg-indigo-500/15 text-indigo-400"
                : "hover:bg-white/5"
            }`}
            style={isAllSelected ? undefined : { borderColor: cardBorder, color: fgMuted }}
          >
            همه روزها
          </button>
          <button
            type="button"
            onClick={() => onChangeWeekdays([...PERSIAN_EVEN_WEEKDAYS])}
            className={`rounded-lg px-2 py-1 text-[10px] font-semibold transition-colors cursor-pointer border ${
              isEvenSelected
                ? "border-indigo-500/50 bg-indigo-500/15 text-indigo-400"
                : "hover:bg-white/5"
            }`}
            style={isEvenSelected ? undefined : { borderColor: cardBorder, color: fgMuted }}
          >
            روزهای زوج
          </button>
          <button
            type="button"
            onClick={() => onChangeWeekdays([...PERSIAN_ODD_WEEKDAYS])}
            className={`rounded-lg px-2 py-1 text-[10px] font-semibold transition-colors cursor-pointer border ${
              isOddSelected
                ? "border-indigo-500/50 bg-indigo-500/15 text-indigo-400"
                : "hover:bg-white/5"
            }`}
            style={isOddSelected ? undefined : { borderColor: cardBorder, color: fgMuted }}
          >
            روزهای فرد
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1.5">
        {PERSIAN_WEEKDAY_ITEMS.map((day) => {
          const active = selectedSet.has(day.index);
          return (
            <button
              key={day.index}
              type="button"
              onClick={() => toggleDay(day.index)}
              title={day.fullLabel}
              className={`flex items-center justify-center rounded-lg font-bold transition-all cursor-pointer border ${
                compact ? "h-8 text-[11px]" : "h-9 text-xs"
              } ${
                active
                  ? "bg-indigo-500 text-white border-indigo-400 shadow-sm"
                  : "hover:bg-white/5"
              }`}
              style={
                active
                  ? undefined
                  : {
                      borderColor: cardBorder,
                      backgroundColor: "rgba(128,128,128,0.05)",
                      color: fgMuted,
                    }
              }
            >
              {day.shortLabel}
            </button>
          );
        })}
      </div>

      <label
        className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2 cursor-pointer select-none"
        style={{
          borderColor: cardBorder,
          backgroundColor: "rgba(128,128,128,0.04)",
        }}
      >
        <div className="min-w-0">
          <div className="text-[11px] font-semibold" style={{ color: fg }}>
            اجازه ثبت اضافه در روزهای استراحت (Bonus)
          </div>
          {!compact && (
            <div className="text-[10px] leading-relaxed" style={{ color: fgMuted }}>
              پیش‌فرض خاموش است تا ریتم استراحت و پایبندی عادت به هم نخورد.
            </div>
          )}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={allowBonusDays}
          dir="ltr"
          onClick={(e) => {
            e.preventDefault();
            onChangeAllowBonusDays(!allowBonusDays);
          }}
          className={`relative inline-flex h-5 w-9 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-150 ${
            allowBonusDays ? "bg-indigo-500" : "bg-white/20"
          }`}
        >
          <span
            className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition duration-150 ${
              allowBonusDays ? "translate-x-4" : "translate-x-0"
            }`}
          />
        </button>
      </label>
    </div>
  );
}
