import { useEffect, useRef, type RefObject } from "react";
import type React from "react";
import type { Note, NoteType } from "@/lib/store";

export interface TextEditResult {
  text: string;
  start: number;
  end: number;
}

export interface ShortcutCheatsheetItem {
  keys: string[];
  label: string;
}

export interface ShortcutCheatsheetGroup {
  id: string;
  title: string;
  items: ShortcutCheatsheetItem[];
}

export const NOTE_SHORTCUT_GROUPS: ShortcutCheatsheetGroup[] = [
  {
    id: "mode-nav",
    title: "حالت ویرایش و پیمایش",
    items: [
      { keys: ["Shift", "V"], label: "ورود به حالت ویرایش (در حالت خواندن)" },
      { keys: ["Alt", "V"], label: "تغییر وضعیت بین ویرایش و خواندن (با ذخیره)" },
      { keys: ["Ctrl", "Enter"], label: "تیک‌زدن چک‌باکس خط یا ثبت و خروج از ویرایش" },
      { keys: ["Home", "/", "End"], label: "پرش و انتخاب اولین / آخرین نوت (خارج از تایپ)" },
      { keys: ["Ctrl", "Home", "/", "End"], label: "پرش کرسر به ابتدای / انتهای متن یادداشت" },
      { keys: ["Esc"], label: "بستن پنجره، خروج از ویرایش یا پاک‌کردن جستجو" },
    ],
  },
  {
    id: "editor-text",
    title: "ویرایشگر متن و چک‌لیست",
    items: [
      { keys: ["Alt", "C"], label: "افزودن یا حذف کامل چک‌باکس در خط فعلی" },
      { keys: ["Enter"], label: "ادامه خودکار چک‌لیست (و حذف چک‌باکس خالی)" },
      { keys: ["Alt", "↑", "/", "↓"], label: "جابه‌جایی خط فعلی یا انتخاب‌شده به بالا/پایین" },
      { keys: ["Tab", "/", "Shift", "Tab"], label: "تورفتگی ۲ فاصله و کاهش تورفتگی" },
      { keys: ["Ctrl", "B"], label: "بولد کردن متن انتخاب‌شده (**...**)" },
      { keys: ["Ctrl", "I"], label: "ایتالیک کردن متن انتخاب‌شده (*...*)" },
      { keys: ["Alt", "Shift", "T"], label: "درج مهر زمان دقیق جاری در محل کرسر" },
    ],
  },
  {
    id: "workspace",
    title: "مدیریت پوشه و یادداشت‌ها",
    items: [
      { keys: ["Ctrl", "K"], label: "فوکوس مستقیم روی کادر جستجوی یادداشت‌ها" },
      { keys: ["Alt", "T"], label: "باز کردن یا ساخت یادداشت امروز" },
      { keys: ["Alt", "N"], label: "ساخت یادداشت متنی جدید در پوشه فعلی" },
      { keys: ["Alt", "Shift", "L"], label: "ساخت دفتر «دخل و خرج» جدید" },
      { keys: ["Alt", "Shift", "D"], label: "ساخت دفتر «طلب و بدهی» جدید" },
      { keys: ["Ctrl", "S"], label: "ذخیره فوری و ثبت نسخه در تاریخچه" },
      { keys: ["Ctrl", "H"], label: "باز یا بسته کردن تاریخچه نسخه‌ها" },
      { keys: ["Ctrl", "\\"], label: "باز یا بسته کردن درخت پوشه‌ها" },
      { keys: ["Ctrl", "/"], label: "نمایش راهنمای میانبرها (یا ? خارج از تایپ)" },
    ],
  },
  {
    id: "ledger",
    title: "دفتر دخل و خرج و طلب و بدهی",
    items: [
      { keys: ["Enter"], label: "محاسبه عبارت، ثبت فوری ردیف و فوکوس به ردیف بعدی" },
      { keys: ["Alt", "1"], label: "انتخاب جهت «ورودی / طلب» در فرم ثبت سریع" },
      { keys: ["Alt", "2"], label: "انتخاب جهت «خروجی / بدهی» در فرم ثبت سریع" },
    ],
  },
];

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const inputType = (target as HTMLInputElement).type?.toLowerCase();
    return !["button", "checkbox", "radio", "submit", "reset"].includes(inputType);
  }
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"], [contenteditable=""]'));
}

function getLineBoundsForRange(
  text: string,
  selStart: number,
  selEnd: number
): { blockStart: number; blockEnd: number; startLineIdx: number; endLineIdx: number; lines: string[] } {
  const safeStart = Math.max(0, Math.min(text.length, selStart));
  const safeEnd = Math.max(safeStart, Math.min(text.length, selEnd));
  const effectiveEnd =
    safeEnd > safeStart && text[safeEnd - 1] === "\n" ? safeEnd - 1 : safeEnd;

  const lines = text.split("\n");
  let offset = 0;
  let startLineIdx = 0;
  let endLineIdx = lines.length - 1;
  let blockStart = 0;
  let blockEnd = text.length;
  let foundStart = false;

  for (let i = 0; i < lines.length; i++) {
    const lineStart = offset;
    const lineEnd = offset + lines[i].length;
    if (!foundStart && safeStart <= lineEnd) {
      startLineIdx = i;
      blockStart = lineStart;
      foundStart = true;
    }
    if (foundStart && effectiveEnd <= lineEnd) {
      endLineIdx = i;
      blockEnd = lineEnd;
      break;
    }
    offset = lineEnd + 1;
  }

  return { blockStart, blockEnd, startLineIdx, endLineIdx, lines };
}

export function toggleCheckboxOnLines(
  text: string,
  selStart: number,
  selEnd: number
): TextEditResult {
  const safeStart = Math.max(0, Math.min(text.length, selStart));
  const safeEnd = Math.max(safeStart, Math.min(text.length, selEnd));
  const { startLineIdx, endLineIdx, lines } = getLineBoundsForRange(
    text,
    safeStart,
    safeEnd
  );

  const checkboxPattern = /^(\s*)(?:☐|☑)[ \t]?/;
  const selectedLines = lines.slice(startLineIdx, endLineIdx + 1);
  const allHaveCheckbox = selectedLines.every((line) => checkboxPattern.test(line));

  let startOffsetDelta = 0;
  let endOffsetDelta = 0;
  let runningOffset = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineStart = runningOffset;
    const lineEnd = runningOffset + line.length;

    if (i >= startLineIdx && i <= endLineIdx) {
      if (allHaveCheckbox) {
        const match = line.match(checkboxPattern);
        if (match) {
          const indent = match[1];
          const removedLen = match[0].length - indent.length;
          const markerStart = lineStart + indent.length;
          lines[i] = indent + line.slice(match[0].length);

          if (i === startLineIdx) {
            if (safeStart > markerStart) {
              startOffsetDelta -= Math.min(removedLen, safeStart - markerStart);
            }
          }
          if (safeEnd > markerStart) {
            endOffsetDelta -= Math.min(removedLen, safeEnd - markerStart);
          }
        }
      } else {
        const hasBox = checkboxPattern.test(line);
        if (!hasBox) {
          const indentMatch = line.match(/^(\s*)(.*)$/);
          const indent = indentMatch ? indentMatch[1] : "";
          const rest = indentMatch ? indentMatch[2] : line;
          const insertPos = lineStart + indent.length;
          lines[i] = `${indent}☐ ${rest}`;

          if (i === startLineIdx) {
            if (safeStart >= insertPos) {
              startOffsetDelta += 2;
            }
          }
          if (safeEnd >= insertPos) {
            endOffsetDelta += 2;
          }
        }
      }
    }

    runningOffset = lineEnd + 1;
  }

  const nextText = lines.join("\n");
  const nextStart = Math.max(0, Math.min(nextText.length, safeStart + startOffsetDelta));
  const nextEnd = Math.max(nextStart, Math.min(nextText.length, safeEnd + endOffsetDelta));
  return { text: nextText, start: nextStart, end: nextEnd };
}

export function toggleCheckboxCheckStateOnLine(
  text: string,
  selStart: number,
  selEnd: number
): TextEditResult & { toggled: boolean } {
  const safeStart = Math.max(0, Math.min(text.length, selStart));
  const safeEnd = Math.max(safeStart, Math.min(text.length, selEnd));
  const { startLineIdx, endLineIdx, lines } = getLineBoundsForRange(
    text,
    safeStart,
    safeEnd
  );

  const pattern = /^(\s*)(☐|☑|\[ \]|\[x\]|- \[ \]|- \[x\])(\s*)(.*)$/i;
  let anyToggled = false;
  let runningOffset = 0;
  let startDelta = 0;
  let endDelta = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineStart = runningOffset;
    const lineEnd = runningOffset + line.length;

    if (i >= startLineIdx && i <= endLineIdx) {
      const match = line.match(pattern);
      if (match) {
        anyToggled = true;
        const indent = match[1];
        const marker = match[2];
        const rest = match[4];
        const isChecked = marker === "☑" || marker.toLowerCase().includes("x");
        const nextMarker = isChecked ? "☐" : "☑";
        const newPrefix = `${indent}${nextMarker} `;
        const oldPrefixLen = indent.length + marker.length + match[3].length;
        const delta = newPrefix.length - oldPrefixLen;
        const markerBoundary = lineStart + oldPrefixLen;

        lines[i] = `${newPrefix}${rest}`;

        if (i === startLineIdx && safeStart >= markerBoundary) {
          startDelta += delta;
        }
        if (safeEnd >= markerBoundary) {
          endDelta += delta;
        }
      }
    }

    runningOffset = lineEnd + 1;
  }

  if (!anyToggled) {
    return { text, start: safeStart, end: safeEnd, toggled: false };
  }

  const nextText = lines.join("\n");
  const nextStart = Math.max(0, Math.min(nextText.length, safeStart + startDelta));
  const nextEnd = Math.max(nextStart, Math.min(nextText.length, safeEnd + endDelta));
  return { text: nextText, start: nextStart, end: nextEnd, toggled: true };
}

export function handleEditorEnterKey(
  text: string,
  selStart: number,
  selEnd: number
): TextEditResult & { handled: boolean } {
  const safeStart = Math.max(0, Math.min(text.length, selStart));
  const safeEnd = Math.max(safeStart, Math.min(text.length, selEnd));

  const lastNewline = text.lastIndexOf("\n", safeStart - 1);
  const lineStart = lastNewline === -1 ? 0 : lastNewline + 1;
  const nextNewline = text.indexOf("\n", safeEnd);
  const lineEnd = nextNewline === -1 ? text.length : nextNewline;

  const lineBeforeCursor = text.slice(lineStart, safeStart);
  const lineAfterSelection = text.slice(safeEnd, lineEnd);

  if (lineBeforeCursor.trim() === "-+-" && safeStart === safeEnd && lineAfterSelection.trim() === "") {
    const divider = "────────────────────────────────────────";
    const beforeLine = text.slice(0, lineStart);
    const afterPos = text.slice(safeEnd);
    const nextText = `${beforeLine}${divider}\n${afterPos}`;
    const nextPos = lineStart + divider.length + 1;
    return { text: nextText, start: nextPos, end: nextPos, handled: true };
  }

  const match = lineBeforeCursor.match(/^(\s*)(☐|☑|\[ \]|\[x\]|- \[ \]|- \[x\])\s*(.*)$/i);
  if (!match) {
    return { text, start: safeStart, end: safeEnd, handled: false };
  }

  const indent = match[1];
  const restBefore = match[3];

  if (!restBefore.trim() && safeStart === safeEnd && !lineAfterSelection.trim()) {
    const beforeLine = text.slice(0, lineStart);
    const afterPos = text.slice(safeEnd);
    const nextText = beforeLine + afterPos;
    return { text: nextText, start: lineStart, end: lineStart, handled: true };
  }

  const prefix = `${indent}☐ `;
  const before = text.slice(0, safeStart);
  const after = text.slice(safeEnd);
  const nextText = `${before}\n${prefix}${after}`;
  const nextPos = safeStart + 1 + prefix.length;
  return { text: nextText, start: nextPos, end: nextPos, handled: true };
}

export function wrapOrToggleMarkdown(
  text: string,
  selStart: number,
  selEnd: number,
  marker: "**" | "*"
): TextEditResult {
  const safeStart = Math.max(0, Math.min(text.length, selStart));
  const safeEnd = Math.max(safeStart, Math.min(text.length, selEnd));
  const len = marker.length;

  const isSingleItalicBoundary = (beforeStr: string, afterStr: string) =>
    beforeStr.endsWith("*") &&
    !beforeStr.endsWith("**") &&
    afterStr.startsWith("*") &&
    !afterStr.startsWith("**");

  if (safeStart === safeEnd) {
    const before = text.slice(0, safeStart);
    const after = text.slice(safeEnd);

    const alreadyWrappedEmpty =
      marker === "**"
        ? before.endsWith("**") && after.startsWith("**")
        : isSingleItalicBoundary(before, after);

    if (alreadyWrappedEmpty) {
      const nextText = before.slice(0, before.length - len) + after.slice(len);
      const pos = safeStart - len;
      return { text: nextText, start: pos, end: pos };
    }

    const nextText = `${before}${marker}${marker}${after}`;
    const pos = safeStart + len;
    return { text: nextText, start: pos, end: pos };
  }

  const before = text.slice(0, safeStart);
  const selected = text.slice(safeStart, safeEnd);
  const after = text.slice(safeEnd);

  const selectedWrapped =
    marker === "**"
      ? selected.length >= 4 && selected.startsWith("**") && selected.endsWith("**")
      : selected.length >= 2 &&
        selected.startsWith("*") &&
        selected.endsWith("*") &&
        !selected.startsWith("**") &&
        !selected.endsWith("**");

  if (selectedWrapped) {
    const inner = selected.slice(len, selected.length - len);
    const nextText = `${before}${inner}${after}`;
    return { text: nextText, start: safeStart, end: safeStart + inner.length };
  }

  const outerWrapped =
    marker === "**"
      ? before.endsWith("**") && after.startsWith("**")
      : isSingleItalicBoundary(before, after);

  if (outerWrapped) {
    const nextText =
      before.slice(0, before.length - len) + selected + after.slice(len);
    return {
      text: nextText,
      start: safeStart - len,
      end: safeEnd - len,
    };
  }

  const nextText = `${before}${marker}${selected}${marker}${after}`;
  return {
    text: nextText,
    start: safeStart + len,
    end: safeEnd + len,
  };
}

export function moveSelectedLines(
  text: string,
  selStart: number,
  selEnd: number,
  direction: "up" | "down"
): TextEditResult & { moved: boolean } {
  const safeStart = Math.max(0, Math.min(text.length, selStart));
  const safeEnd = Math.max(safeStart, Math.min(text.length, selEnd));
  const { startLineIdx, endLineIdx, lines } = getLineBoundsForRange(
    text,
    safeStart,
    safeEnd
  );

  if (direction === "up") {
    if (startLineIdx <= 0) {
      return { text, start: safeStart, end: safeEnd, moved: false };
    }
    const prevLine = lines[startLineIdx - 1];
    const movingBlock = lines.slice(startLineIdx, endLineIdx + 1);
    const nextLines = [
      ...lines.slice(0, startLineIdx - 1),
      ...movingBlock,
      prevLine,
      ...lines.slice(endLineIdx + 1),
    ];
    const delta = -(prevLine.length + 1);
    const nextText = nextLines.join("\n");
    return {
      text: nextText,
      start: Math.max(0, safeStart + delta),
      end: Math.max(0, safeEnd + delta),
      moved: true,
    };
  }

  if (endLineIdx >= lines.length - 1) {
    return { text, start: safeStart, end: safeEnd, moved: false };
  }
  const nextLine = lines[endLineIdx + 1];
  const movingBlock = lines.slice(startLineIdx, endLineIdx + 1);
  const nextLines = [
    ...lines.slice(0, startLineIdx),
    nextLine,
    ...movingBlock,
    ...lines.slice(endLineIdx + 2),
  ];
  const delta = nextLine.length + 1;
  const nextText = nextLines.join("\n");
  return {
    text: nextText,
    start: Math.min(nextText.length, safeStart + delta),
    end: Math.min(nextText.length, safeEnd + delta),
    moved: true,
  };
}

export function indentOrOutdentLines(
  text: string,
  selStart: number,
  selEnd: number,
  outdent: boolean
): TextEditResult {
  const safeStart = Math.max(0, Math.min(text.length, selStart));
  const safeEnd = Math.max(safeStart, Math.min(text.length, selEnd));
  const { startLineIdx, endLineIdx, lines } = getLineBoundsForRange(
    text,
    safeStart,
    safeEnd
  );

  const listOrChecklistRegex = /^\s*(?:☐|☑|\[ \]|\[x\]|- \[ \]|- \[x\]|[-*•]\s)/i;

  if (!outdent && safeStart === safeEnd) {
    const currentLine = lines[startLineIdx] ?? "";
    if (!listOrChecklistRegex.test(currentLine)) {
      const nextText = `${text.slice(0, safeStart)}  ${text.slice(safeEnd)}`;
      return { text: nextText, start: safeStart + 2, end: safeStart + 2 };
    }
  }

  let startDelta = 0;
  let endDelta = 0;
  let runningOffset = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineStart = runningOffset;
    const lineEnd = runningOffset + line.length;

    if (i >= startLineIdx && i <= endLineIdx) {
      if (!outdent) {
        lines[i] = `  ${line}`;
        if (i === startLineIdx) {
          startDelta += 2;
        }
        endDelta += 2;
      } else {
        const leadingMatch = line.match(/^(\t| {1,2})/);
        if (leadingMatch) {
          const removed = leadingMatch[1].length;
          lines[i] = line.slice(removed);
          if (i === startLineIdx) {
            startDelta -= Math.min(removed, Math.max(0, safeStart - lineStart));
          }
          endDelta -= Math.min(removed, Math.max(0, safeEnd - lineStart));
        }
      }
    }

    runningOffset = lineEnd + 1;
  }

  const nextText = lines.join("\n");
  const nextStart = Math.max(0, Math.min(nextText.length, safeStart + startDelta));
  const nextEnd = Math.max(nextStart, Math.min(nextText.length, safeEnd + endDelta));
  return { text: nextText, start: nextStart, end: nextEnd };
}

export interface UseNoteShortcutsOptions {
  activeNote: Note | null;
  draftNoteType: NoteType;
  interactiveMode: boolean;
  isFullscreen: boolean;
  isHistoryOpen: boolean;
  isTimerModalOpen: boolean;
  isShortcutsOpen: boolean;
  hasBlockingOverlay: boolean;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  onEnterEditMode: () => void;
  onExitEditMode: () => void;
  onApplyTextareaEdit: (
    nextText: string,
    nextStart: number,
    nextEnd: number,
    options?: { followCaret?: boolean }
  ) => void;
  onFollowCaret: () => void;
  onScrollTextareaEdge: (edge: "top" | "bottom") => void;
  onSaveAndSnapshot: () => void;
  onFocusSearch: () => void;
  onOpenOrCreateTodayNote: () => void;
  onCreateTextNote: () => void;
  onCreateLedgerNote: () => void;
  onCreateDebtNote: () => void;
  onInsertTimestamp: () => void;
  onToggleSidebar: () => void;
  onToggleHistory: () => void;
  onToggleShortcutsModal: () => void;
  onNavigateNotesEdge: (edge: "first" | "last") => void;
  onOpenSelectedListNote: () => boolean;
  onEscape: () => void;
}

export function useNoteShortcuts(options: UseNoteShortcutsOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    const handleWindowKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.getModifierState?.("AltGraph")) return;

      const opts = optionsRef.current;
      const editable = isEditableTarget(e.target);
      const isCtrlOrMeta = (e.ctrlKey || e.metaKey) && !e.altKey;
      const isAltOnly = e.altKey && !e.ctrlKey && !e.metaKey;
      const hasAnyModifier = e.ctrlKey || e.metaKey || e.altKey || e.shiftKey;

      if (e.code === "Escape") {
        opts.onEscape();
        return;
      }

      if (isCtrlOrMeta && !e.shiftKey && e.code === "KeyS") {
        e.preventDefault();
        opts.onSaveAndSnapshot();
        return;
      }

      if (isCtrlOrMeta && !e.shiftKey && e.code === "KeyK") {
        e.preventDefault();
        opts.onFocusSearch();
        return;
      }

      if (isCtrlOrMeta && !e.shiftKey && e.code === "Backslash") {
        e.preventDefault();
        opts.onToggleSidebar();
        return;
      }

      if (isCtrlOrMeta && !e.shiftKey && e.code === "KeyH") {
        if (opts.activeNote) {
          e.preventDefault();
          opts.onToggleHistory();
        }
        return;
      }

      if (isCtrlOrMeta && e.code === "Slash") {
        e.preventDefault();
        opts.onToggleShortcutsModal();
        return;
      }

      if (isAltOnly && !e.shiftKey && e.code === "KeyT") {
        e.preventDefault();
        opts.onOpenOrCreateTodayNote();
        return;
      }

      if (isAltOnly && !e.shiftKey && e.code === "KeyN") {
        e.preventDefault();
        opts.onCreateTextNote();
        return;
      }

      if (isAltOnly && e.shiftKey && e.code === "KeyL") {
        e.preventDefault();
        opts.onCreateLedgerNote();
        return;
      }

      if (isAltOnly && e.shiftKey && e.code === "KeyD") {
        e.preventDefault();
        opts.onCreateDebtNote();
        return;
      }

      if (
        ((isAltOnly && e.shiftKey) || (isCtrlOrMeta && e.shiftKey)) &&
        e.code === "KeyT"
      ) {
        if (opts.activeNote && opts.draftNoteType === "text") {
          e.preventDefault();
          opts.onInsertTimestamp();
        }
        return;
      }

      if (isAltOnly && !e.shiftKey && e.code === "KeyV") {
        if (
          opts.activeNote &&
          opts.draftNoteType === "text" &&
          e.target !== opts.textareaRef.current
        ) {
          e.preventDefault();
          opts.onEnterEditMode();
        }
        return;
      }

      // Modifier-free (or Shift-only) shortcuts: STRICTLY outside editable fields
      if (editable) return;

      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.shiftKey && e.code === "Slash") {
        e.preventDefault();
        opts.onToggleShortcutsModal();
        return;
      }

      if (opts.isShortcutsOpen || opts.isHistoryOpen || opts.isTimerModalOpen || opts.hasBlockingOverlay) {
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.shiftKey && e.code === "KeyV") {
        if (opts.activeNote && opts.draftNoteType === "text") {
          e.preventDefault();
          opts.onEnterEditMode();
        }
        return;
      }

      if (!hasAnyModifier && (e.code === "Home" || e.code === "End")) {
        e.preventDefault();
        opts.onNavigateNotesEdge(e.code === "Home" ? "first" : "last");
        return;
      }

      if (
        !hasAnyModifier &&
        (e.code === "Enter" || e.code === "NumpadEnter") &&
        !opts.activeNote
      ) {
        if (opts.onOpenSelectedListNote()) {
          e.preventDefault();
        }
      }
    };

    window.addEventListener("keydown", handleWindowKeyDown);
    return () => window.removeEventListener("keydown", handleWindowKeyDown);
  }, []);

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.getModifierState?.("AltGraph")) return;

    const opts = optionsRef.current;
    const textarea = opts.textareaRef.current ?? e.currentTarget;
    if (!textarea || !opts.activeNote) return;

    const text = textarea.value;
    const selStart = textarea.selectionStart ?? text.length;
    const selEnd = textarea.selectionEnd ?? selStart;
    const isCtrlOrMeta = (e.ctrlKey || e.metaKey) && !e.altKey;
    const isAltOnly = e.altKey && !e.ctrlKey && !e.metaKey;

    if (isCtrlOrMeta && !e.shiftKey && (e.code === "Enter" || e.code === "NumpadEnter")) {
      e.preventDefault();
      const res = toggleCheckboxCheckStateOnLine(text, selStart, selEnd);
      if (res.toggled) {
        opts.onApplyTextareaEdit(res.text, res.start, res.end, { followCaret: true });
      } else {
        opts.onExitEditMode();
      }
      return;
    }

    if (
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !e.shiftKey &&
      (e.code === "Enter" || e.code === "NumpadEnter")
    ) {
      const res = handleEditorEnterKey(text, selStart, selEnd);
      if (res.handled) {
        e.preventDefault();
        opts.onApplyTextareaEdit(res.text, res.start, res.end, { followCaret: true });
        return;
      }
      opts.onFollowCaret();
      return;
    }

    if (isAltOnly && !e.shiftKey && e.code === "KeyV") {
      e.preventDefault();
      opts.onExitEditMode();
      return;
    }

    if (isAltOnly && !e.shiftKey && e.code === "KeyC") {
      e.preventDefault();
      const res = toggleCheckboxOnLines(text, selStart, selEnd);
      opts.onApplyTextareaEdit(res.text, res.start, res.end, { followCaret: true });
      return;
    }

    if (isCtrlOrMeta && !e.shiftKey && e.code === "KeyB") {
      e.preventDefault();
      const res = wrapOrToggleMarkdown(text, selStart, selEnd, "**");
      opts.onApplyTextareaEdit(res.text, res.start, res.end, { followCaret: true });
      return;
    }

    if (isCtrlOrMeta && !e.shiftKey && e.code === "KeyI") {
      e.preventDefault();
      const res = wrapOrToggleMarkdown(text, selStart, selEnd, "*");
      opts.onApplyTextareaEdit(res.text, res.start, res.end, { followCaret: true });
      return;
    }

    if (isAltOnly && !e.shiftKey && (e.code === "ArrowUp" || e.code === "ArrowDown")) {
      e.preventDefault();
      const res = moveSelectedLines(
        text,
        selStart,
        selEnd,
        e.code === "ArrowUp" ? "up" : "down"
      );
      if (res.moved) {
        opts.onApplyTextareaEdit(res.text, res.start, res.end, { followCaret: true });
      }
      return;
    }

    if (!e.ctrlKey && !e.metaKey && !e.altKey && e.code === "Tab") {
      e.preventDefault();
      const res = indentOrOutdentLines(text, selStart, selEnd, e.shiftKey);
      opts.onApplyTextareaEdit(res.text, res.start, res.end, { followCaret: true });
      return;
    }

    if (isCtrlOrMeta && !e.shiftKey && e.code === "Home") {
      e.preventDefault();
      textarea.setSelectionRange(0, 0);
      opts.onScrollTextareaEdge("top");
      return;
    }

    if (isCtrlOrMeta && !e.shiftKey && e.code === "End") {
      e.preventDefault();
      const len = text.length;
      textarea.setSelectionRange(len, len);
      opts.onScrollTextareaEdge("bottom");
      return;
    }

    if (
      ((isAltOnly && e.shiftKey) || (isCtrlOrMeta && e.shiftKey)) &&
      e.code === "KeyT"
    ) {
      e.preventDefault();
      opts.onInsertTimestamp();
    }
  };

  return { handleTextareaKeyDown };
}
