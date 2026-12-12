import { Note, NoteFolder, NoteLedgerItem, NoteSortMode, NoteType } from "./store";
import {
  ALL_NOTES_FILTER,
  NoteFolderFilter,
  getFolderDescendantIds,
  resolveNoteFolderId,
} from "./noteFolders";
import {
  daysInJalaliMonth,
  getGregorianToday,
  gregorianToJalali,
  jalaliToGregorian,
  toPersianDigits,
} from "./shamsi";

export const DEFAULT_NOTE_SORT_MODE: NoteSortMode = "date_desc";
export const ROOT_SORT_MODE_STORAGE_KEY = "focusflow_notes_root_sort_mode";

export function normalizeNoteType(value: unknown): NoteType {
  if (value === "ledger" || value === "debt") return value;
  return "text";
}

export interface ParsedJalaliTitleDate {
  year: number;
  month: number;
  day: number;
  key: number;
}

const PERSIAN_DIGIT_MAP: Record<string, string> = {
  "۰": "0",
  "۱": "1",
  "۲": "2",
  "۳": "3",
  "۴": "4",
  "۵": "5",
  "۶": "6",
  "۷": "7",
  "۸": "8",
  "۹": "9",
  "٠": "0",
  "١": "1",
  "٢": "2",
  "٣": "3",
  "٤": "4",
  "٥": "5",
  "٦": "6",
  "٧": "7",
  "٨": "8",
  "٩": "9",
};

export function normalizeDigits(input: string): string {
  return String(input || "").replace(/[۰-۹٠-٩]/g, (ch) => PERSIAN_DIGIT_MAP[ch] ?? ch);
}

export function isValidNoteSortMode(value: unknown): value is NoteSortMode {
  return (
    value === "date_desc" ||
    value === "date_asc" ||
    value === "updated_desc" ||
    value === "title_asc"
  );
}

export function getRootNotesSortMode(): NoteSortMode {
  if (typeof localStorage === "undefined") return DEFAULT_NOTE_SORT_MODE;
  try {
    const raw = localStorage.getItem(ROOT_SORT_MODE_STORAGE_KEY);
    return isValidNoteSortMode(raw) ? raw : DEFAULT_NOTE_SORT_MODE;
  } catch {
    return DEFAULT_NOTE_SORT_MODE;
  }
}

export function setRootNotesSortMode(mode: NoteSortMode): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(ROOT_SORT_MODE_STORAGE_KEY, mode);
  } catch {}
}

export function getEffectiveNoteSortMode(
  filter: NoteFolderFilter,
  folders: ReadonlyArray<Pick<NoteFolder, "id" | "sort_mode">>,
  rootSortMode?: NoteSortMode
): NoteSortMode {
  if (filter === ALL_NOTES_FILTER) {
    return rootSortMode ?? getRootNotesSortMode();
  }
  const folder = folders.find((f) => f.id === filter);
  return isValidNoteSortMode(folder?.sort_mode) ? folder.sort_mode : DEFAULT_NOTE_SORT_MODE;
}

/**
 * Parses a Jalali date embedded in a note title (e.g. ۱۴۰۵/۰۹/۱۸, 1405/9/8, ۱۴۰۵-۹-۳۰).
 * Returns numeric components and a sortable YYYYMMDD key.
 */
export function parseJalaliDateFromTitle(title: string): ParsedJalaliTitleDate | null {
  const normalized = normalizeDigits(title || "");
  const regex = /(?:^|[^\d])(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?!\d)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(normalized)) !== null) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (
      Number.isInteger(year) &&
      year >= 1200 &&
      year <= 1600 &&
      Number.isInteger(month) &&
      month >= 1 &&
      month <= 12 &&
      Number.isInteger(day) &&
      day >= 1 &&
      day <= 31
    ) {
      if (day > daysInJalaliMonth(year, month)) continue;
      return {
        year,
        month,
        day,
        key: year * 10000 + month * 100 + day,
      };
    }
  }
  return null;
}

const JALALI_DATE_SEGMENT_IN_TITLE_REGEX =
  /(^|[^0-9۰-۹٠-٩])((?:13|14|۱۳|۱۴|١٣|١٤)[0-9۰-۹٠-٩]{2}[\/\-][0-9۰-۹٠-٩]{1,2}(?:[\/\-][0-9۰-۹٠-٩]{1,2})?)(?![0-9۰-۹٠-٩])/g;

/**
 * Normalizes digits inside Jalali date segments (e.g. 1405/09/17, ۱۴۰۵-۹-۸) within a note title
 * to Persian digits (۰-۹), leaving non-date English numbers like "HSK 1" or "504" untouched.
 */
export function normalizeJalaliDatesInTitle(title: string): string {
  if (!title) return title ?? "";
  return title.replace(
    JALALI_DATE_SEGMENT_IN_TITLE_REGEX,
    (_full, prefix: string, dateSegment: string) => `${prefix}${toPersianDigits(dateSegment)}`
  );
}

export function isValidIsoGregorianDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const utc = new Date(Date.UTC(y, m - 1, d));
  return (
    utc.getUTCFullYear() === y &&
    utc.getUTCMonth() === m - 1 &&
    utc.getUTCDate() === d
  );
}

export interface ParseJalaliInputResult {
  gregDate: string | null;
  error: string | null;
}

/**
 * Parses a Jalali date string typed by the user in Persian or English digits:
 * - Empty -> today's YYYY-MM-DD
 * - Full date: ۱۴۰۵/۰۹/۱۵ or 1405-9-15
 * - Month/Day shorthand: 9/15 or ۰۹/۱۵ (assumes current Jalali year)
 * - Day-only shorthand: 15 or ۱۵ (assumes current Jalali year & month)
 */
export function parseJalaliDateInput(
  raw: string,
  referenceTodayGreg?: string
): ParseJalaliInputResult {
  const todayGreg = isValidIsoGregorianDate(referenceTodayGreg)
    ? referenceTodayGreg.trim()
    : getGregorianToday();

  const normalized = normalizeDigits(raw).trim();
  if (!normalized) {
    return { gregDate: todayGreg, error: null };
  }

  const [ty, tm, td] = todayGreg.split("-").map(Number);
  const [currentJy, currentJm] = gregorianToJalali(ty, tm, td);

  let jy: number;
  let jm: number;
  let jd: number;

  const fullMatch = /^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/.exec(normalized);
  const monthDayMatch = !fullMatch ? /^(\d{1,2})[\/\-](\d{1,2})$/.exec(normalized) : null;
  const dayOnlyMatch = !fullMatch && !monthDayMatch ? /^(\d{1,2})$/.exec(normalized) : null;

  if (fullMatch) {
    jy = Number(fullMatch[1]);
    jm = Number(fullMatch[2]);
    jd = Number(fullMatch[3]);
    if (!Number.isInteger(jy) || jy < 1200 || jy > 1600) {
      return {
        gregDate: null,
        error: "سال شمسی معتبر وارد کنید (مثلاً ۱۴۰۵/۰۹/۱۵)",
      };
    }
  } else if (monthDayMatch) {
    jy = currentJy;
    jm = Number(monthDayMatch[1]);
    jd = Number(monthDayMatch[2]);
  } else if (dayOnlyMatch) {
    jy = currentJy;
    jm = currentJm;
    jd = Number(dayOnlyMatch[1]);
  } else {
    return {
      gregDate: null,
      error: "فرمت تاریخ نامعتبر است (مثلاً ۱۴۰۵/۰۹/۱۵، ۹/۱۵ یا ۱۵)",
    };
  }

  if (!Number.isInteger(jm) || jm < 1 || jm > 12) {
    return {
      gregDate: null,
      error: "ماه شمسی باید بین ۱ تا ۱۲ باشد",
    };
  }

  const maxDays = daysInJalaliMonth(jy, jm);
  if (!Number.isInteger(jd) || jd < 1 || jd > maxDays) {
    return {
      gregDate: null,
      error: `روز نامعتبر است (این ماه ${toPersianDigits(maxDays)} روز دارد)`,
    };
  }

  return {
    gregDate: jalaliToGregorian(jy, jm, jd),
    error: null,
  };
}

export function resolveLedgerItemDate(
  item: Pick<NoteLedgerItem, "entry_date" | "timestamp">,
  referenceTodayGreg?: string
): string {
  const fallbackToday = isValidIsoGregorianDate(referenceTodayGreg)
    ? referenceTodayGreg.trim()
    : getGregorianToday();

  if (isValidIsoGregorianDate(item?.entry_date)) {
    return item.entry_date.trim();
  }

  const ts = typeof item?.timestamp === "string" ? item.timestamp.trim() : "";
  if (ts) {
    const parsedJalali = parseJalaliDateFromTitle(ts);
    if (parsedJalali) {
      return jalaliToGregorian(parsedJalali.year, parsedJalali.month, parsedJalali.day);
    }

    const normalizedTs = normalizeDigits(ts);
    const isoMatch = /(?:^|[^\d])(\d{4}-\d{2}-\d{2})(?!\d)/.exec(normalizedTs);
    if (isoMatch && isValidIsoGregorianDate(isoMatch[1])) {
      return isoMatch[1];
    }
  }

  return fallbackToday;
}

export function extractLedgerItemTime(timestamp?: string): string | null {
  if (typeof timestamp !== "string" || !timestamp.trim()) return null;
  const normalized = normalizeDigits(timestamp);
  const match = /(?:^|[^\d])(\d{1,2}):(\d{2})(?!\d)/.exec(normalized);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || h < 0 || h > 23 || !Number.isInteger(m) || m < 0 || m > 59) {
    return null;
  }
  return toPersianDigits(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
}

export function sortLedgerItemsChronologically(
  items?: ReadonlyArray<NoteLedgerItem>,
  referenceTodayGreg?: string
): NoteLedgerItem[] {
  const list = Array.isArray(items) ? items : [];
  return list
    .map((item, index) => ({
      item,
      index,
      resolvedDate: resolveLedgerItemDate(item, referenceTodayGreg),
    }))
    .sort((a, b) => {
      const dateCmp = a.resolvedDate.localeCompare(b.resolvedDate);
      if (dateCmp !== 0) return dateCmp;
      return a.index - b.index;
    })
    .map((entry) => entry.item);
}

function compareParsedDatesDesc(
  aDate: ParsedJalaliTitleDate | null,
  bDate: ParsedJalaliTitleDate | null
): number {
  if (aDate && bDate) {
    if (aDate.key !== bDate.key) return bDate.key - aDate.key;
    return 0;
  }
  if (aDate && !bDate) return -1;
  if (!aDate && bDate) return 1;
  return 0;
}

export function compareNotesBySortMode(a: Note, b: Note, mode: NoteSortMode = DEFAULT_NOTE_SORT_MODE): number {
  const aPinned = Boolean(a.is_pinned);
  const bPinned = Boolean(b.is_pinned);
  if (aPinned && !bPinned) return -1;
  if (!aPinned && bPinned) return 1;

  const aUpdated = Number(a.updated_at) || 0;
  const bUpdated = Number(b.updated_at) || 0;

  if (mode === "updated_desc") {
    return bUpdated - aUpdated;
  }

  if (mode === "title_asc") {
    const cmp = (a.title || "").localeCompare(b.title || "", "fa");
    return cmp !== 0 ? cmp : bUpdated - aUpdated;
  }

  const aDate = parseJalaliDateFromTitle(a.title || "");
  const bDate = parseJalaliDateFromTitle(b.title || "");

  // Pinned notes always sort newest Jalali date first among themselves
  if (aPinned && bPinned) {
    const pinnedDateCmp = compareParsedDatesDesc(aDate, bDate);
    return pinnedDateCmp !== 0 ? pinnedDateCmp : bUpdated - aUpdated;
  }

  if (aDate && bDate) {
    if (aDate.key !== bDate.key) {
      return mode === "date_asc" ? aDate.key - bDate.key : bDate.key - aDate.key;
    }
    return bUpdated - aUpdated;
  }

  // Dated notes always come before undated notes
  if (aDate && !bDate) return -1;
  if (!aDate && bDate) return 1;

  // Undated notes follow sorted by updated_at descending
  return bUpdated - aUpdated;
}

export function sortNotes(notes: ReadonlyArray<Note>, mode: NoteSortMode = DEFAULT_NOTE_SORT_MODE): Note[] {
  return [...notes].sort((a, b) => compareNotesBySortMode(a, b, mode));
}

export function normalizeAmountChars(raw: string): string {
  return normalizeDigits(String(raw ?? ""))
    .replace(/[×✕]/g, "*")
    .replace(/[÷]/g, "/")
    .replace(/[−–—]/g, "-")
    .replace(/٫/g, ".")
    .replace(/[^0-9+\-*/().]/g, "");
}

/**
 * Formats live user input for Toman amount fields:
 * - Normalizes Persian (۰-۹) and Arabic (٠-٩) digits to ASCII (0-9)
 * - Strips stray spaces, commas (,/٬/،), and unsupported characters while preserving simple math operators (+ - * / ( ))
 * - Formats every contiguous integer digit group with `,` thousand separators every 3 digits from the right
 */
export function formatAmountInputLive(raw: string): string {
  const cleaned = normalizeAmountChars(raw);
  if (!cleaned) return "";
  return cleaned.replace(
    /(\.\d*)|(\d+)/g,
    (_match, decPart: string | undefined, intPart: string | undefined) => {
      if (decPart) return decPart;
      if (!intPart) return "";
      return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    }
  );
}

export function countMeaningfulAmountCharsBefore(rawValue: string, caretPos: number): number {
  const clampedCaret = Math.max(0, Math.min(rawValue.length, caretPos));
  return normalizeAmountChars(rawValue.slice(0, clampedCaret)).length;
}

export function getAmountCaretIndexForCount(formattedValue: string, targetCount: number): number {
  if (targetCount <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < formattedValue.length; i++) {
    if (formattedValue[i] !== ",") {
      seen += 1;
      if (seen === targetCount) {
        return i + 1;
      }
    }
  }
  return formattedValue.length;
}

export function applyAmountCommaBackspace(
  currentValue: string,
  selectionStart: number,
  selectionEnd: number
): { nextValue: string; nextCaret: number } | null {
  if (selectionStart !== selectionEnd || selectionStart <= 0) return null;
  const prevChar = currentValue[selectionStart - 1];
  if (prevChar !== "," && prevChar !== "٬" && prevChar !== "،") {
    return null;
  }

  let delIdx = selectionStart - 1;
  while (
    delIdx >= 0 &&
    (currentValue[delIdx] === "," || currentValue[delIdx] === "٬" || currentValue[delIdx] === "،")
  ) {
    delIdx -= 1;
  }

  if (delIdx < 0) {
    const nextValue = formatAmountInputLive(currentValue.slice(selectionStart));
    return { nextValue, nextCaret: 0 };
  }

  const meaningfulBeforeDeleted = countMeaningfulAmountCharsBefore(currentValue, delIdx);
  const rawNext = currentValue.slice(0, delIdx) + currentValue.slice(selectionStart);
  const nextValue = formatAmountInputLive(rawNext);
  const nextCaret = getAmountCaretIndexForCount(nextValue, meaningfulBeforeDeleted);
  return { nextValue, nextCaret };
}

/**
 * Safe recursive-descent evaluator for Toman amounts and simple arithmetic
 * like "3*150,000", "۱۲۰,۰۰۰ + ۳۰,۰۰۰", "(100000+50000)*2".
 * Strips all commas (,/٬/،) and whitespace before evaluating. Never uses eval or Function.
 */
export function evaluateAmountExpression(raw: string): number | null {
  if (typeof raw !== "string") return null;
  const expr = normalizeDigits(raw)
    .replace(/[،٬,_]/g, "")
    .replace(/[×✕]/g, "*")
    .replace(/[÷]/g, "/")
    .replace(/[−–—]/g, "-")
    .replace(/٫/g, ".")
    .replace(/\s+/g, "");

  if (!expr) return null;
  if (!/^[0-9+\-*/().]+$/.test(expr)) return null;

  let pos = 0;

  const peek = () => expr[pos];
  const consume = () => expr[pos++];

  const parseNumber = (): number | null => {
    const start = pos;
    let seenDot = false;
    while (pos < expr.length) {
      const ch = expr[pos];
      if (ch >= "0" && ch <= "9") {
        pos++;
      } else if (ch === "." && !seenDot) {
        seenDot = true;
        pos++;
      } else {
        break;
      }
    }
    if (pos === start) return null;
    const rawNum = expr.slice(start, pos);
    if (rawNum === ".") return null;
    const num = Number(rawNum);
    return Number.isFinite(num) ? num : null;
  };

  const parseFactor = (): number | null => {
    if (pos >= expr.length) return null;
    if (peek() === "+") {
      consume();
      return parseFactor();
    }
    if (peek() === "-") {
      consume();
      const val = parseFactor();
      return val === null ? null : -val;
    }
    if (peek() === "(") {
      consume();
      const inner = parseExpression();
      if (inner === null || peek() !== ")") return null;
      consume();
      return inner;
    }
    return parseNumber();
  };

  const parseTerm = (): number | null => {
    let left = parseFactor();
    if (left === null) return null;
    while (pos < expr.length && (peek() === "*" || peek() === "/")) {
      const op = consume();
      const right = parseFactor();
      if (right === null) return null;
      if (op === "*") {
        left *= right;
      } else {
        if (right === 0) return null;
        left /= right;
      }
      if (!Number.isFinite(left)) return null;
    }
    return left;
  };

  const parseExpression = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (pos < expr.length && (peek() === "+" || peek() === "-")) {
      const op = consume();
      const right = parseTerm();
      if (right === null) return null;
      left = op === "+" ? left + right : left - right;
      if (!Number.isFinite(left)) return null;
    }
    return left;
  };

  const result = parseExpression();
  if (result === null || pos !== expr.length || !Number.isFinite(result)) {
    return null;
  }
  const rounded = Math.round(result);
  return rounded > 0 ? rounded : null;
}

export const parseAmountExpression = evaluateAmountExpression;

export function formatTomanNumber(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(Math.abs(amount)) : 0;
  return toPersianDigits(safe.toLocaleString("en-US"));
}

export function formatToman(
  amount: number,
  options?: { signed?: boolean; includeUnit?: boolean }
): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  const absStr = formatTomanNumber(safe);
  const signed = options?.signed ?? false;
  const includeUnit = options?.includeUnit ?? true;
  let prefix = "";
  if (safe < 0) {
    prefix = "−";
  } else if (signed && safe > 0) {
    prefix = "+";
  }
  return includeUnit ? `${prefix}${absStr} تومان` : `${prefix}${absStr}`;
}

export interface LedgerSummary {
  totalIncome: number;
  totalExpense: number;
  netBalance: number;
  unsettledCount: number;
  unsettledIncome: number;
  unsettledExpense: number;
  unsettledTotal: number;
  unsettledNet: number;
  totalCount: number;
}

export function computeLedgerSummary(items?: ReadonlyArray<NoteLedgerItem>): LedgerSummary {
  const list = Array.isArray(items) ? items : [];
  let totalIncome = 0;
  let totalExpense = 0;
  let unsettledCount = 0;
  let unsettledIncome = 0;
  let unsettledExpense = 0;

  for (const item of list) {
    const amt = Number.isFinite(Number(item?.amount)) ? Math.max(0, Math.round(Number(item.amount))) : 0;
    if (item?.kind === "income") {
      totalIncome += amt;
      if (!item.settled) {
        unsettledCount += 1;
        unsettledIncome += amt;
      }
    } else {
      totalExpense += amt;
      if (!item?.settled) {
        unsettledCount += 1;
        unsettledExpense += amt;
      }
    }
  }

  return {
    totalIncome,
    totalExpense,
    netBalance: totalIncome - totalExpense,
    unsettledCount,
    unsettledIncome,
    unsettledExpense,
    unsettledTotal: unsettledIncome + unsettledExpense,
    unsettledNet: unsettledIncome - unsettledExpense,
    totalCount: list.length,
  };
}

export interface LedgerRowWithBalance {
  item: NoteLedgerItem;
  originalIndex: number;
  resolvedDate: string;
  runningBalance: number;
}

export function buildLedgerRowsWithBalance(
  items?: ReadonlyArray<NoteLedgerItem>,
  options?: { order?: "desc" | "asc"; referenceTodayGreg?: string }
): LedgerRowWithBalance[] {
  const list = Array.isArray(items) ? items : [];
  const chronological = list
    .map((item, originalIndex) => ({
      item,
      originalIndex,
      resolvedDate: resolveLedgerItemDate(item, options?.referenceTodayGreg),
    }))
    .sort((a, b) => {
      const dateCmp = a.resolvedDate.localeCompare(b.resolvedDate);
      if (dateCmp !== 0) return dateCmp;
      return a.originalIndex - b.originalIndex;
    });

  let running = 0;
  const computed: LedgerRowWithBalance[] = chronological.map((entry) => {
    const amt = Number.isFinite(Number(entry.item?.amount))
      ? Math.max(0, Math.round(Number(entry.item.amount)))
      : 0;
    running += entry.item?.kind === "income" ? amt : -amt;
    return {
      ...entry,
      runningBalance: running,
    };
  });

  if (options?.order === "asc") {
    return computed;
  }
  return computed.reverse();
}

export function computeLedgerRunningBalances(
  items?: ReadonlyArray<NoteLedgerItem>,
  referenceTodayGreg?: string
): number[] {
  const list = Array.isArray(items) ? items : [];
  const balances: number[] = new Array(list.length);
  const chronological = buildLedgerRowsWithBalance(list, {
    order: "asc",
    referenceTodayGreg,
  });
  for (const row of chronological) {
    balances[row.originalIndex] = row.runningBalance;
  }
  return balances;
}

export interface FolderLedgerAggregation extends LedgerSummary {
  ledgerNotesCount: number;
  directLedgerNotesCount: number;
  subfolderLedgerNotesCount: number;
  hasSubfolderLedgers: boolean;
}

export function aggregateFolderLedgers(
  notes: ReadonlyArray<Note>,
  folders: ReadonlyArray<NoteFolder>,
  filter: NoteFolderFilter,
  includeSubfolders: boolean = true
): FolderLedgerAggregation {
  let directLedgerNotesCount = 0;
  let subfolderLedgerNotesCount = 0;
  const scopedItems: NoteLedgerItem[] = [];

  if (filter === ALL_NOTES_FILTER) {
    for (const note of notes) {
      if (note.note_type !== "ledger") continue;
      const resolvedId = resolveNoteFolderId(note, folders);
      if (resolvedId === null) {
        directLedgerNotesCount += 1;
        if (Array.isArray(note.ledger_items)) scopedItems.push(...note.ledger_items);
      } else {
        subfolderLedgerNotesCount += 1;
        if (includeSubfolders && Array.isArray(note.ledger_items)) {
          scopedItems.push(...note.ledger_items);
        }
      }
    }
  } else {
    const descendantSet = new Set(getFolderDescendantIds(filter, folders));
    for (const note of notes) {
      if (note.note_type !== "ledger") continue;
      const resolvedId = resolveNoteFolderId(note, folders);
      if (resolvedId === filter) {
        directLedgerNotesCount += 1;
        if (Array.isArray(note.ledger_items)) scopedItems.push(...note.ledger_items);
      } else if (resolvedId && descendantSet.has(resolvedId)) {
        subfolderLedgerNotesCount += 1;
        if (includeSubfolders && Array.isArray(note.ledger_items)) {
          scopedItems.push(...note.ledger_items);
        }
      }
    }
  }

  const summary = computeLedgerSummary(scopedItems);
  const ledgerNotesCount = includeSubfolders
    ? directLedgerNotesCount + subfolderLedgerNotesCount
    : directLedgerNotesCount;

  return {
    ...summary,
    ledgerNotesCount,
    directLedgerNotesCount,
    subfolderLedgerNotesCount,
    hasSubfolderLedgers: subfolderLedgerNotesCount > 0,
  };
}

export interface DebtSummary {
  openCredit: number;
  openDebt: number;
  openNetBalance: number;
  openCount: number;
  settledCount: number;
  settledCredit: number;
  settledDebt: number;
  settledTotal: number;
  totalCount: number;
}

export function computeDebtSummary(items?: ReadonlyArray<NoteLedgerItem>): DebtSummary {
  const list = Array.isArray(items) ? items : [];
  let openCredit = 0;
  let openDebt = 0;
  let openCount = 0;
  let settledCount = 0;
  let settledCredit = 0;
  let settledDebt = 0;

  for (const item of list) {
    const amt = Number.isFinite(Number(item?.amount)) ? Math.max(0, Math.round(Number(item.amount))) : 0;
    const isSettled = Boolean(item?.settled);
    if (item?.kind === "income") {
      if (isSettled) {
        settledCount += 1;
        settledCredit += amt;
      } else {
        openCount += 1;
        openCredit += amt;
      }
    } else {
      if (isSettled) {
        settledCount += 1;
        settledDebt += amt;
      } else {
        openCount += 1;
        openDebt += amt;
      }
    }
  }

  return {
    openCredit,
    openDebt,
    openNetBalance: openCredit - openDebt,
    openCount,
    settledCount,
    settledCredit,
    settledDebt,
    settledTotal: settledCredit + settledDebt,
    totalCount: list.length,
  };
}

export interface FolderDebtAggregation extends DebtSummary {
  debtNotesCount: number;
  directDebtNotesCount: number;
  subfolderDebtNotesCount: number;
  hasSubfolderDebts: boolean;
}

export function aggregateFolderDebts(
  notes: ReadonlyArray<Note>,
  folders: ReadonlyArray<NoteFolder>,
  filter: NoteFolderFilter,
  includeSubfolders: boolean = true
): FolderDebtAggregation {
  let directDebtNotesCount = 0;
  let subfolderDebtNotesCount = 0;
  const scopedItems: NoteLedgerItem[] = [];

  if (filter === ALL_NOTES_FILTER) {
    for (const note of notes) {
      if (note.note_type !== "debt") continue;
      const resolvedId = resolveNoteFolderId(note, folders);
      if (resolvedId === null) {
        directDebtNotesCount += 1;
        if (Array.isArray(note.ledger_items)) scopedItems.push(...note.ledger_items);
      } else {
        subfolderDebtNotesCount += 1;
        if (includeSubfolders && Array.isArray(note.ledger_items)) {
          scopedItems.push(...note.ledger_items);
        }
      }
    }
  } else {
    const descendantSet = new Set(getFolderDescendantIds(filter, folders));
    for (const note of notes) {
      if (note.note_type !== "debt") continue;
      const resolvedId = resolveNoteFolderId(note, folders);
      if (resolvedId === filter) {
        directDebtNotesCount += 1;
        if (Array.isArray(note.ledger_items)) scopedItems.push(...note.ledger_items);
      } else if (resolvedId && descendantSet.has(resolvedId)) {
        subfolderDebtNotesCount += 1;
        if (includeSubfolders && Array.isArray(note.ledger_items)) {
          scopedItems.push(...note.ledger_items);
        }
      }
    }
  }

  const summary = computeDebtSummary(scopedItems);
  const debtNotesCount = includeSubfolders
    ? directDebtNotesCount + subfolderDebtNotesCount
    : directDebtNotesCount;

  return {
    ...summary,
    debtNotesCount,
    directDebtNotesCount,
    subfolderDebtNotesCount,
    hasSubfolderDebts: subfolderDebtNotesCount > 0,
  };
}
