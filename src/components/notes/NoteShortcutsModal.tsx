import { Keyboard, X } from "lucide-react";
import { NOTE_SHORTCUT_GROUPS } from "@/lib/useNoteShortcuts";

interface NoteShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
  isDark: boolean;
  fg: string;
  fgMuted: string;
  borderHairline: string;
  hoverBgClass: string;
}

export default function NoteShortcutsModal({
  isOpen,
  onClose,
  isDark,
  fg,
  fgMuted,
  borderHairline,
  hoverBgClass,
}: NoteShortcutsModalProps) {
  if (!isOpen) return null;

  const surfaceBg = isDark ? "#111114" : "#ffffff";
  const kbdBg = isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.05)";
  const kbdBorder = isDark ? "rgba(255,255,255,0.12)" : "rgba(15,23,42,0.12)";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs"
      dir="rtl"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="راهنمای میانبرهای کیبورد یادداشت‌ها"
    >
      <div
        className="w-full max-w-2xl max-h-[85vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden"
        style={{ backgroundColor: surfaceBg, borderColor: borderHairline }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-5 py-3.5 border-b flex items-center justify-between gap-3 shrink-0"
          style={{ borderColor: borderHairline }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-xl bg-indigo-500/12 border border-indigo-500/25 flex items-center justify-center text-indigo-400 shrink-0">
              <Keyboard className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold truncate" style={{ color: fg }}>
                میانبرهای سریع یادداشت‌ها
              </h3>
              <p className="text-[11px] truncate opacity-70" style={{ color: fgMuted }}>
                سازگار با کیبورد فارسی و انگلیسی
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className={`p-1.5 rounded-lg ${hoverBgClass} transition-colors cursor-pointer`}
            style={{ color: fgMuted }}
            title="بستن (Esc)"
            aria-label="بستن"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 grid grid-cols-1 md:grid-cols-2 gap-6">
          {NOTE_SHORTCUT_GROUPS.map((group) => (
            <section key={group.id} className="space-y-2.5">
              <h4
                className="text-xs font-bold pb-1.5 border-b"
                style={{ color: fg, borderColor: borderHairline }}
              >
                {group.title}
              </h4>
              <div className="space-y-2">
                {group.items.map((item, idx) => (
                  <div
                    key={`${group.id}-${idx}`}
                    className="flex items-center justify-between gap-3 text-xs leading-relaxed"
                  >
                    <span className="min-w-0 opacity-90" style={{ color: fgMuted }}>
                      {item.label}
                    </span>
                    <span dir="ltr" className="inline-flex items-center gap-1 shrink-0">
                      {item.keys.map((keyLabel, kIdx) =>
                        keyLabel === "/" ? (
                          <span
                            key={kIdx}
                            className="text-[10px] font-mono opacity-50 px-0.5"
                            style={{ color: fgMuted }}
                          >
                            /
                          </span>
                        ) : (
                          <kbd
                            key={kIdx}
                            className="inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-md border font-mono text-[10px] font-semibold leading-none select-none"
                            style={{
                              backgroundColor: kbdBg,
                              borderColor: kbdBorder,
                              color: fg,
                            }}
                          >
                            {keyLabel}
                          </kbd>
                        )
                      )}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        <div
          className="px-5 py-2.5 border-t flex items-center justify-between gap-2 text-[11px] shrink-0"
          style={{ borderColor: borderHairline, color: fgMuted }}
        >
          <span>کلیدهای ترکیبی بر اساس جایگاه کلید عمل می‌کنند.</span>
          <span dir="ltr" className="inline-flex items-center gap-1.5">
            <kbd
              className="inline-flex items-center justify-center h-5 px-1.5 rounded-md border font-mono text-[10px] font-semibold"
              style={{ backgroundColor: kbdBg, borderColor: kbdBorder, color: fg }}
            >
              Esc
            </kbd>
            <span className="font-sans text-[11px]">بستن</span>
          </span>
        </div>
      </div>
    </div>
  );
}
