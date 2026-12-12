import test from "node:test";
import assert from "node:assert/strict";
import {
  ALL_NOTES_FILTER,
} from "./noteFolders";
import {
  ROOT_SORT_MODE_STORAGE_KEY,
  aggregateFolderDebts,
  aggregateFolderLedgers,
  applyAmountCommaBackspace,
  buildLedgerRowsWithBalance,
  computeDebtSummary,
  computeLedgerRunningBalances,
  computeLedgerSummary,
  countMeaningfulAmountCharsBefore,
  evaluateAmountExpression,
  extractLedgerItemTime,
  formatAmountInputLive,
  formatToman,
  getAmountCaretIndexForCount,
  getEffectiveNoteSortMode,
  getRootNotesSortMode,
  normalizeJalaliDatesInTitle,
  normalizeNoteType,
  parseAmountExpression,
  parseJalaliDateFromTitle,
  parseJalaliDateInput,
  resolveLedgerItemDate,
  setRootNotesSortMode,
  sortLedgerItemsChronologically,
  sortNotes,
} from "./noteLedger";
import { getGregorianToday, jalaliToGregorian, toPersianDigits } from "./shamsi";
import { NoteStore, exportDatabase, importDatabase, type Note, type NoteFolder, type NoteLedgerItem } from "./store";
import { buildMergedDatabase } from "./sync";

function createMockLocalStorage() {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

test("parseJalaliDateFromTitle parses Persian/English digits, slashes/hyphens, and rejects invalid dates", () => {
  assert.deepEqual(parseJalaliDateFromTitle("۱۴۰۵/۰۹/۱۸"), {
    year: 1405,
    month: 9,
    day: 18,
    key: 14050918,
  });
  assert.deepEqual(parseJalaliDateFromTitle("1405/9/8"), {
    year: 1405,
    month: 9,
    day: 8,
    key: 14050908,
  });
  assert.deepEqual(parseJalaliDateFromTitle("۱۴۰۵-۹-۳۰"), {
    year: 1405,
    month: 9,
    day: 30,
    key: 14050930,
  });
  assert.deepEqual(parseJalaliDateFromTitle("۱۴۰۵/۰۹/۱۰ (۲)"), {
    year: 1405,
    month: 9,
    day: 10,
    key: 14050910,
  });
  assert.deepEqual(parseJalaliDateFromTitle("گزارش مالی ۱۴۰۵/۹/۸ مغازه"), {
    year: 1405,
    month: 9,
    day: 8,
    key: 14050908,
  });

  // Invalid Jalali dates must return null
  assert.equal(parseJalaliDateFromTitle("۱۴۰۵/۱۳/۱۰"), null);
  assert.equal(parseJalaliDateFromTitle("۱۴۰۵/۰۹/۳۱"), null); // Azar has 30 days
  assert.equal(parseJalaliDateFromTitle("۱۴۰۵/۱۲/۳۱"), null); // Esfand max 30 days
  assert.equal(parseJalaliDateFromTitle("2026/12/08"), null); // Gregorian year rejected
  assert.equal(parseJalaliDateFromTitle("یادداشت بدون تاریخ"), null);
});

test("sortNotes orders strictly by Jalali date (30 -> 1 default), keeps pinned on top, and undated notes after", () => {
  const notes: Note[] = [
    {
      id: "older-edited-recently",
      title: "۱۴۰۵/۰۹/۰۸",
      content: "",
      created_date: "2026-11-29",
      updated_at: 9000, // Newer updated_at, older Jalali date
    },
    {
      id: "newest-date",
      title: "۱۴۰۵/۰۹/۳۰",
      content: "",
      created_date: "2026-12-21",
      updated_at: 1000, // Older updated_at, newest Jalali date
    },
    {
      id: "mid-date",
      title: "1405/9/18",
      content: "",
      created_date: "2026-12-09",
      updated_at: 5000,
    },
    {
      id: "undated-old",
      title: "برنامه کلی",
      content: "",
      created_date: "2026-11-01",
      updated_at: 2000,
    },
    {
      id: "undated-new",
      title: "ایده‌ها",
      content: "",
      created_date: "2026-12-01",
      updated_at: 9999,
    },
    {
      id: "pinned-older-date",
      title: "۱۴۰۵/۰۹/۰۲",
      content: "",
      is_pinned: true,
      created_date: "2026-11-23",
      updated_at: 8000,
    },
    {
      id: "pinned-newer-date",
      title: "۱۴۰۵/۰۹/۱۵",
      content: "",
      is_pinned: true,
      created_date: "2026-12-06",
      updated_at: 3000,
    },
  ];

  // date_desc (30 -> 1): pinned sorted newest-date-first, then dated 30 -> 1 regardless of updated_at, then undated by updated_at desc
  const desc = sortNotes(notes, "date_desc");
  assert.deepEqual(
    desc.map((n) => n.id),
    [
      "pinned-newer-date",
      "pinned-older-date",
      "newest-date",
      "mid-date",
      "older-edited-recently",
      "undated-new",
      "undated-old",
    ]
  );

  // date_asc (1 -> 30): pinned still on top (newest-date-first among pinned), then dated 1 -> 30, then undated by updated_at desc
  const asc = sortNotes(notes, "date_asc");
  assert.deepEqual(
    asc.map((n) => n.id),
    [
      "pinned-newer-date",
      "pinned-older-date",
      "older-edited-recently",
      "mid-date",
      "newest-date",
      "undated-new",
      "undated-old",
    ]
  );

  // updated_desc: pinned on top by updated_at desc, then rest by updated_at desc
  const updatedDesc = sortNotes(notes, "updated_desc");
  assert.deepEqual(
    updatedDesc.map((n) => n.id),
    [
      "pinned-older-date",
      "pinned-newer-date",
      "undated-new",
      "older-edited-recently",
      "mid-date",
      "undated-old",
      "newest-date",
    ]
  );
});

test("getEffectiveNoteSortMode persists root sort mode in localStorage and respects folder sort_mode override", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  assert.equal(getRootNotesSortMode(), "date_desc");
  setRootNotesSortMode("date_asc");
  assert.equal(mockStorage.getItem(ROOT_SORT_MODE_STORAGE_KEY), "date_asc");
  assert.equal(getRootNotesSortMode(), "date_asc");

  const folders: Array<Pick<NoteFolder, "id" | "sort_mode">> = [
    { id: "f-default" },
    { id: "f-updated", sort_mode: "updated_desc" },
  ];

  assert.equal(getEffectiveNoteSortMode(ALL_NOTES_FILTER, folders), "date_asc");
  assert.equal(getEffectiveNoteSortMode("f-default", folders), "date_desc");
  assert.equal(getEffectiveNoteSortMode("f-updated", folders), "updated_desc");
});

test("evaluateAmountExpression evaluates Persian/English digits and safe arithmetic without eval", () => {
  assert.equal(evaluateAmountExpression("۱۵۰,۰۰۰"), 150000);
  assert.equal(evaluateAmountExpression("3*150000"), 450000);
  assert.equal(evaluateAmountExpression("۱۲۰,۰۰۰ + ۳۰,۰۰۰"), 150000);
  assert.equal(evaluateAmountExpression("۳ × ۱۵۰٬۰۰۰"), 450000);
  assert.equal(evaluateAmountExpression("(100000 + 50000) / 2"), 75000);
  assert.equal(evaluateAmountExpression("200000 - 45000"), 155000);

  // Reject invalid, zero, negative, or division by zero
  assert.equal(evaluateAmountExpression("1000 / 0"), null);
  assert.equal(evaluateAmountExpression("0"), null);
  assert.equal(evaluateAmountExpression("-5000"), null);
  assert.equal(evaluateAmountExpression("alert(1)"), null);
  assert.equal(evaluateAmountExpression(""), null);
});

test("computeLedgerSummary, computeLedgerRunningBalances, and formatToman calculate totals accurately", () => {
  const items: NoteLedgerItem[] = [
    {
      id: "i1",
      description: "فروش صبح",
      amount: 500000,
      kind: "income",
      settled: true,
      timestamp: "۱۰:۰۰",
    },
    {
      id: "i2",
      description: "خرید جنس",
      amount: 200000,
      kind: "expense",
      settled: false,
      timestamp: "۱۱:۳۰",
    },
    {
      id: "i3",
      description: "کرایه",
      amount: 450000,
      kind: "expense",
      settled: false,
      timestamp: "۱۴:۰۰",
    },
    {
      id: "i4",
      description: "تسویه عصر",
      amount: 300000,
      kind: "income",
      settled: true,
      timestamp: "۱۸:۰۰",
    },
  ];

  const summary = computeLedgerSummary(items);
  assert.equal(summary.totalIncome, 800000);
  assert.equal(summary.totalExpense, 650000);
  assert.equal(summary.netBalance, 150000);
  assert.equal(summary.unsettledCount, 2);
  assert.equal(summary.unsettledIncome, 0);
  assert.equal(summary.unsettledExpense, 650000);
  assert.equal(summary.unsettledTotal, 650000);
  assert.equal(summary.totalCount, 4);

  assert.deepEqual(computeLedgerRunningBalances(items), [500000, 300000, -150000, 150000]);
  assert.equal(formatToman(150000, { signed: true }), "+۱۵۰,۰۰۰ تومان");
  assert.equal(formatToman(-150000, { signed: true }), "−۱۵۰,۰۰۰ تومان");
});

test("aggregateFolderLedgers aggregates across direct and subfolder ledger notes cleanly", () => {
  const folders: NoteFolder[] = [
    { id: "f-shop", name: "مغازه", parent_id: null, created_at: 1, updated_at: 1 },
    { id: "f-azar", name: "آذر", parent_id: "f-shop", created_at: 2, updated_at: 2 },
    { id: "f-text", name: "متفرقه", parent_id: null, created_at: 3, updated_at: 3 },
  ];

  const notes: Note[] = [
    {
      id: "n-root-ledger",
      title: "۱۴۰۵/۰۹/۱۸",
      content: "",
      folder_id: null,
      note_type: "ledger",
      ledger_items: [
        { id: "a", description: "دریافت", amount: 100000, kind: "income", settled: true, timestamp: "۰۹:۰۰" },
      ],
      created_date: "2026-12-09",
      updated_at: 1,
    },
    {
      id: "n-shop-ledger",
      title: "۱۴۰۵/۰۹/۱۹",
      content: "",
      folder_id: "f-shop",
      note_type: "ledger",
      ledger_items: [
        { id: "b", description: "فروش", amount: 500000, kind: "income", settled: true, timestamp: "۱۰:۰۰" },
        { id: "c", description: "بدهی", amount: 120000, kind: "expense", settled: false, timestamp: "۱۲:۰۰" },
      ],
      created_date: "2026-12-10",
      updated_at: 2,
    },
    {
      id: "n-azar-ledger",
      title: "۱۴۰۵/۰۹/۲۰",
      content: "",
      folder_id: "f-azar",
      note_type: "ledger",
      ledger_items: [
        { id: "d", description: "اجاره", amount: 300000, kind: "expense", settled: true, timestamp: "۱۵:۰۰" },
      ],
      created_date: "2026-12-11",
      updated_at: 3,
    },
    {
      id: "n-text-only",
      title: "یادداشت معمولی",
      content: "متن",
      folder_id: "f-text",
      note_type: "text",
      created_date: "2026-12-11",
      updated_at: 4,
    },
  ];

  // Shop including subfolders
  const shopWithSubs = aggregateFolderLedgers(notes, folders, "f-shop", true);
  assert.equal(shopWithSubs.ledgerNotesCount, 2);
  assert.equal(shopWithSubs.directLedgerNotesCount, 1);
  assert.equal(shopWithSubs.subfolderLedgerNotesCount, 1);
  assert.equal(shopWithSubs.hasSubfolderLedgers, true);
  assert.equal(shopWithSubs.totalIncome, 500000);
  assert.equal(shopWithSubs.totalExpense, 420000);
  assert.equal(shopWithSubs.netBalance, 80000);
  assert.equal(shopWithSubs.unsettledTotal, 120000);

  // Shop without subfolders
  const shopDirectOnly = aggregateFolderLedgers(notes, folders, "f-shop", false);
  assert.equal(shopDirectOnly.ledgerNotesCount, 1);
  assert.equal(shopDirectOnly.hasSubfolderLedgers, true);
  assert.equal(shopDirectOnly.totalIncome, 500000);
  assert.equal(shopDirectOnly.totalExpense, 120000);
  assert.equal(shopDirectOnly.netBalance, 380000);

  // All notes including subfolders
  const allWithSubs = aggregateFolderLedgers(notes, folders, ALL_NOTES_FILTER, true);
  assert.equal(allWithSubs.ledgerNotesCount, 3);
  assert.equal(allWithSubs.totalIncome, 600000);
  assert.equal(allWithSubs.totalExpense, 420000);
  assert.equal(allWithSubs.netBalance, 180000);

  // Text-only folder must report 0 ledger notes
  const textFolder = aggregateFolderLedgers(notes, folders, "f-text", true);
  assert.equal(textFolder.directLedgerNotesCount, 0);
  assert.equal(textFolder.subfolderLedgerNotesCount, 0);
  assert.equal(textFolder.ledgerNotesCount, 0);
});

test("normalizeNoteType maps ledger, debt, and defaults any unknown/missing value to text", () => {
  assert.equal(normalizeNoteType("ledger"), "ledger");
  assert.equal(normalizeNoteType("debt"), "debt");
  assert.equal(normalizeNoteType("text"), "text");
  assert.equal(normalizeNoteType(undefined), "text");
  assert.equal(normalizeNoteType(null), "text");
  assert.equal(normalizeNoteType("other"), "text");
});

test("computeDebtSummary tracks open credit/debt and excludes settled rows while keeping settled metrics", () => {
  const debtItems: NoteLedgerItem[] = [
    {
      id: "d1",
      description: "طلب از مشتری الف",
      amount: 1200000,
      kind: "income",
      settled: false,
      timestamp: "۱۴۰۵/۰۹/۱۸ · ۱۰:۰۰",
    },
    {
      id: "d2",
      description: "بدهی به عمده‌فروش",
      amount: 450000,
      kind: "expense",
      settled: false,
      timestamp: "۱۴۰۵/۰۹/۱۸ · ۱۲:۰۰",
    },
    {
      id: "d3",
      description: "طلب تسویه‌شده ب",
      amount: 600000,
      kind: "income",
      settled: true,
      settled_at: "۱۴۰۵/۰۹/۱۹ · ۰۹:۰۰",
      timestamp: "۱۴۰۵/۰۹/۱۷ · ۱۶:۰۰",
    },
    {
      id: "d4",
      description: "بدهی تسویه‌شده ج",
      amount: 250000,
      kind: "expense",
      settled: true,
      settled_at: "۱۴۰۵/۰۹/۱۹ · ۱۰:۱۵",
      timestamp: "۱۴۰۵/۰۹/۱۶ · ۱۱:۳۰",
    },
  ];

  const summary = computeDebtSummary(debtItems);
  assert.equal(summary.openCredit, 1200000);
  assert.equal(summary.openDebt, 450000);
  assert.equal(summary.openNetBalance, 750000);
  assert.equal(summary.openCount, 2);
  assert.equal(summary.settledCount, 2);
  assert.equal(summary.settledCredit, 600000);
  assert.equal(summary.settledDebt, 250000);
  assert.equal(summary.settledTotal, 850000);
  assert.equal(summary.totalCount, 4);

  // When all items are settled, open totals must equal 0
  const allSettled = computeDebtSummary(debtItems.map((it) => ({ ...it, settled: true })));
  assert.equal(allSettled.openCredit, 0);
  assert.equal(allSettled.openDebt, 0);
  assert.equal(allSettled.openNetBalance, 0);
  assert.equal(allSettled.openCount, 0);
  assert.equal(allSettled.settledCount, 4);
  assert.equal(allSettled.settledTotal, 2500000);
});

test("aggregateFolderLedgers and aggregateFolderDebts keep cash-flow and unpaid debt strictly separated", () => {
  const folders: NoteFolder[] = [
    { id: "f-biz", name: "کسب‌وکار", parent_id: null, created_at: 1, updated_at: 1 },
    { id: "f-sub", name: "بخش مالی", parent_id: "f-biz", created_at: 2, updated_at: 2 },
    { id: "f-empty", name: "متفرقه", parent_id: null, created_at: 3, updated_at: 3 },
  ];

  const notes: Note[] = [
    {
      id: "n-root-debt",
      title: "حساب شخصی",
      content: "",
      folder_id: null,
      note_type: "debt",
      ledger_items: [
        { id: "rd1", description: "طلب", amount: 900000, kind: "income", settled: false, timestamp: "۰۹:۰۰" },
        { id: "rd2", description: "تسویه قدیم", amount: 500000, kind: "expense", settled: true, settled_at: "۱۰:۰۰", timestamp: "۰۸:۰۰" },
      ],
      created_date: "2026-12-08",
      updated_at: 1,
    },
    {
      id: "n-biz-ledger",
      title: "۱۴۰۵/۰۹/۱۸",
      content: "",
      folder_id: "f-biz",
      note_type: "ledger",
      ledger_items: [
        // Cash ledger sums all rows regardless of settled flag
        { id: "bl1", description: "فروش نقد", amount: 1000000, kind: "income", settled: true, timestamp: "۱۰:۰۰" },
        { id: "bl2", description: "خرید فوری", amount: 250000, kind: "expense", settled: false, timestamp: "۱۱:۰۰" },
      ],
      created_date: "2026-12-09",
      updated_at: 2,
    },
    {
      id: "n-biz-debt",
      title: "طلب و بدهی مغازه",
      content: "",
      folder_id: "f-biz",
      note_type: "debt",
      ledger_items: [
        { id: "bd1", description: "چک دریافتی", amount: 400000, kind: "income", settled: false, timestamp: "۱۲:۰۰" },
        { id: "bd2", description: "بدهی باز", amount: 150000, kind: "expense", settled: false, timestamp: "۱۳:۰۰" },
        { id: "bd3", description: "بدهی صاف‌شده", amount: 700000, kind: "expense", settled: true, settled_at: "۱۴:۰۰", timestamp: "۰۹:۰۰" },
      ],
      created_date: "2026-12-09",
      updated_at: 3,
    },
    {
      id: "n-sub-ledger",
      title: "۱۴۰۵/۰۹/۱۹",
      content: "",
      folder_id: "f-sub",
      note_type: "ledger",
      ledger_items: [
        { id: "sl1", description: "فروش شعبه", amount: 300000, kind: "income", settled: true, timestamp: "۱۵:۰۰" },
      ],
      created_date: "2026-12-10",
      updated_at: 4,
    },
    {
      id: "n-sub-debt",
      title: "بدهی شعبه",
      content: "",
      folder_id: "f-sub",
      note_type: "debt",
      ledger_items: [
        { id: "sd1", description: "بدهی به پیک", amount: 80000, kind: "expense", settled: false, timestamp: "۱۶:۰۰" },
      ],
      created_date: "2026-12-10",
      updated_at: 5,
    },
    {
      id: "n-text",
      title: "یادداشت متنی",
      content: "یادداشت عادی",
      folder_id: "f-empty",
      note_type: "text",
      created_date: "2026-12-10",
      updated_at: 6,
    },
  ];

  // Biz + Subfolders: ledger totals exclude debt notes completely
  const bizLedgerWithSubs = aggregateFolderLedgers(notes, folders, "f-biz", true);
  assert.equal(bizLedgerWithSubs.ledgerNotesCount, 2);
  assert.equal(bizLedgerWithSubs.totalIncome, 1300000);
  assert.equal(bizLedgerWithSubs.totalExpense, 250000);
  assert.equal(bizLedgerWithSubs.netBalance, 1050000);

  // Biz + Subfolders: debt totals exclude ledger notes AND settled debt items
  const bizDebtWithSubs = aggregateFolderDebts(notes, folders, "f-biz", true);
  assert.equal(bizDebtWithSubs.debtNotesCount, 2);
  assert.equal(bizDebtWithSubs.directDebtNotesCount, 1);
  assert.equal(bizDebtWithSubs.subfolderDebtNotesCount, 1);
  assert.equal(bizDebtWithSubs.hasSubfolderDebts, true);
  assert.equal(bizDebtWithSubs.openCredit, 400000);
  assert.equal(bizDebtWithSubs.openDebt, 230000);
  assert.equal(bizDebtWithSubs.openNetBalance, 170000);
  assert.equal(bizDebtWithSubs.openCount, 3);
  assert.equal(bizDebtWithSubs.settledCount, 1);

  // Biz Direct Only (includeSubfolders = false)
  const bizDebtDirectOnly = aggregateFolderDebts(notes, folders, "f-biz", false);
  assert.equal(bizDebtDirectOnly.debtNotesCount, 1);
  assert.equal(bizDebtDirectOnly.hasSubfolderDebts, true);
  assert.equal(bizDebtDirectOnly.openCredit, 400000);
  assert.equal(bizDebtDirectOnly.openDebt, 150000);
  assert.equal(bizDebtDirectOnly.openNetBalance, 250000);
  assert.equal(bizDebtDirectOnly.openCount, 2);

  // ALL_NOTES_FILTER checks both root and nested folders cleanly without mixing types
  const allLedgers = aggregateFolderLedgers(notes, folders, ALL_NOTES_FILTER, true);
  assert.equal(allLedgers.ledgerNotesCount, 2);
  assert.equal(allLedgers.netBalance, 1050000);

  const allDebts = aggregateFolderDebts(notes, folders, ALL_NOTES_FILTER, true);
  assert.equal(allDebts.debtNotesCount, 3);
  assert.equal(allDebts.openCredit, 1300000);
  assert.equal(allDebts.openDebt, 230000);
  assert.equal(allDebts.openNetBalance, 1070000);

  // Text-only folder has 0 ledger notes and 0 debt notes
  assert.equal(aggregateFolderLedgers(notes, folders, "f-empty", true).ledgerNotesCount, 0);
  assert.equal(aggregateFolderDebts(notes, folders, "f-empty", true).debtNotesCount, 0);
});

test("parseJalaliDateInput parses full, shorthand, Persian/English digits, empty=today, and rejects invalid dates", () => {
  // Reference today: 1405/09/17 -> 2026-12-08
  const refToday = jalaliToGregorian(1405, 9, 17);
  assert.equal(refToday, "2026-12-08");

  // Empty or whitespace input defaults to today's YYYY-MM-DD
  assert.deepEqual(parseJalaliDateInput("", refToday), { gregDate: refToday, error: null });
  assert.deepEqual(parseJalaliDateInput("   ", refToday), { gregDate: refToday, error: null });
  assert.deepEqual(parseJalaliDateInput(""), { gregDate: getGregorianToday(), error: null });

  // Full date (slashes, hyphens, Persian & English digits)
  assert.deepEqual(parseJalaliDateInput("1405/9/5", refToday), {
    gregDate: jalaliToGregorian(1405, 9, 5),
    error: null,
  });
  assert.deepEqual(parseJalaliDateInput("۱۴۰۵-۰۹-۱۵", refToday), {
    gregDate: jalaliToGregorian(1405, 9, 15),
    error: null,
  });

  // Month/Day shorthand assumes current Jalali year (1405)
  assert.deepEqual(parseJalaliDateInput("9/15", refToday), {
    gregDate: jalaliToGregorian(1405, 9, 15),
    error: null,
  });
  assert.deepEqual(parseJalaliDateInput("۰۸/۳۰", refToday), {
    gregDate: jalaliToGregorian(1405, 8, 30),
    error: null,
  });

  // Day-only shorthand assumes current Jalali year (1405) & month (9)
  assert.deepEqual(parseJalaliDateInput("15", refToday), {
    gregDate: jalaliToGregorian(1405, 9, 15),
    error: null,
  });
  assert.deepEqual(parseJalaliDateInput("۵", refToday), {
    gregDate: jalaliToGregorian(1405, 9, 5),
    error: null,
  });

  // Leap-year Esfand 30 valid in 1403 (1403 % 33 == 17), invalid in 1405 (non-leap, 29 days)
  assert.deepEqual(parseJalaliDateInput("1403/12/30", refToday), {
    gregDate: jalaliToGregorian(1403, 12, 30),
    error: null,
  });

  // Reject invalid dates and malformed strings
  const invalidInputs = [
    "1405/9/31",   // Azar has 30 days
    "1405/12/30",  // 1405 is not a leap year
    "1405/13/10",  // Month 13 invalid
    "13/10",       // Month 13 shorthand invalid
    "31",          // Day 31 invalid in month 9
    "0",           // Day 0 invalid
    "2026/12/08",  // Gregorian year rejected
    "۱۴۰۵/۰۹/abc", // Non-numeric
    "سلام",        // Arbitrary text
  ];
  for (const bad of invalidInputs) {
    const res = parseJalaliDateInput(bad, refToday);
    assert.equal(res.gregDate, null, `Expected null gregDate for "${bad}"`);
    assert.ok(typeof res.error === "string" && res.error.length > 0, `Expected error for "${bad}"`);
  }
});

test("resolveLedgerItemDate & extractLedgerItemTime preserve backward compatibility for legacy rows", () => {
  const refToday = "2026-12-08";

  // 1. Explicit valid entry_date takes priority
  assert.equal(
    resolveLedgerItemDate(
      { entry_date: "2026-12-05", timestamp: "۱۴۰۵/۰۹/۱۸ · ۱۰:۰۰" },
      refToday
    ),
    "2026-12-05"
  );

  // 2. Legacy row without entry_date derives YYYY-MM-DD from Jalali timestamp
  assert.equal(
    resolveLedgerItemDate({ timestamp: "۱۴۰۵/۰۹/۱۸ · ۱۰:۰۰" }, refToday),
    jalaliToGregorian(1405, 9, 18)
  );

  // 3. Legacy row with ISO Gregorian date in timestamp
  assert.equal(
    resolveLedgerItemDate({ timestamp: "2026-12-03 14:20" }, refToday),
    "2026-12-03"
  );

  // 4. Legacy time-only row ("۱۰:۰۰") falls back cleanly to referenceToday / today
  assert.equal(
    resolveLedgerItemDate({ timestamp: "۱۰:۰۰" }, refToday),
    refToday
  );
  assert.equal(
    resolveLedgerItemDate({ entry_date: "invalid-date", timestamp: "۱۰:۰۰" }, refToday),
    refToday
  );

  assert.equal(extractLedgerItemTime("۱۴۰۵/۰۹/۱۸ · ۰۹:۰۵"), "۰۹:۰۵");
  assert.equal(extractLedgerItemTime("14:30"), "۱۴:۳۰");
  assert.equal(extractLedgerItemTime("۱۴۰۵/۰۹/۱۵"), null);
});

test("chronological running-balance recalculation slots backdated rows accurately and displays newest-first", () => {
  const refToday = "2026-12-08";

  // User recorded Dec 8 rows first, then later inserted a backdated Dec 5 row and Dec 7 row
  const items: NoteLedgerItem[] = [
    {
      id: "dec8-1",
      description: "خرید ظهر",
      amount: 200000,
      kind: "expense",
      settled: true,
      entry_date: "2026-12-08",
      timestamp: "۱۴۰۵/۰۹/۱۷ · ۱۲:۰۰",
    },
    {
      id: "dec8-2",
      description: "فروش عصر",
      amount: 500000,
      kind: "income",
      settled: true,
      entry_date: "2026-12-08",
      timestamp: "۱۴۰۵/۰۹/۱۷ · ۱۸:۰۰",
    },
    {
      id: "dec5-backdated",
      description: "موجودی اولیه ۳ روز پیش",
      amount: 1000000,
      kind: "income",
      settled: true,
      entry_date: "2026-12-05",
      timestamp: "۱۴۰۵/۰۹/۱۴",
    },
    {
      id: "dec7-backdated",
      description: "کرایه دیروز",
      amount: 150000,
      kind: "expense",
      settled: true,
      entry_date: "2026-12-07",
      timestamp: "۱۴۰۵/۰۹/۱۶",
    },
  ];

  // Chronological order: dec5 (+1,000,000 -> 1,000,000), dec7 (-150,000 -> 850,000),
  // dec8-1 (-200,000 -> 650,000), dec8-2 (+500,000 -> 1,150,000)
  const balancesByInputIdx = computeLedgerRunningBalances(items, refToday);
  assert.deepEqual(balancesByInputIdx, [650000, 1150000, 1000000, 850000]);

  const sortedChrono = sortLedgerItemsChronologically(items, refToday);
  assert.deepEqual(
    sortedChrono.map((x) => x.id),
    ["dec5-backdated", "dec7-backdated", "dec8-1", "dec8-2"]
  );

  // Display order is newest-first (30 -> 1), preserving same-day sequence so top row shows latest cumulative balance
  const displayRows = buildLedgerRowsWithBalance(items, { order: "desc", referenceTodayGreg: refToday });
  assert.deepEqual(
    displayRows.map((r) => ({ id: r.item.id, date: r.resolvedDate, balance: r.runningBalance })),
    [
      { id: "dec8-2", date: "2026-12-08", balance: 1150000 },
      { id: "dec8-1", date: "2026-12-08", balance: 650000 },
      { id: "dec7-backdated", date: "2026-12-07", balance: 850000 },
      { id: "dec5-backdated", date: "2026-12-05", balance: 1000000 },
    ]
  );
});

test("NoteStore, export/import, and sync merge preserve per-row entry_date", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  const note = NoteStore.create({
    title: "دفتر حساب",
    content: "",
    folder: "all",
    note_type: "ledger",
    ledger_items: [
      {
        id: "r1",
        description: "فروش",
        amount: 300000,
        kind: "income",
        settled: true,
        entry_date: "2026-12-05",
        timestamp: "۱۴۰۵/۰۹/۱۴",
      },
    ],
    tags: [],
  });

  // Updating entry_date triggers history snapshot preserving old entry_date
  const updated = NoteStore.update(note.id, {
    ledger_items: [
      {
        id: "r1",
        description: "فروش",
        amount: 300000,
        kind: "income",
        settled: true,
        entry_date: "2026-12-06",
        timestamp: "۱۴۰۵/۰۹/۱۵",
      },
    ],
  });
  assert.equal(updated?.ledger_items?.[0].entry_date, "2026-12-06");
  assert.equal(updated?.history?.length, 1);
  assert.equal(updated?.history?.[0].ledger_items?.[0].entry_date, "2026-12-05");

  // Export/import round-trip preserves entry_date
  const exported = exportDatabase();
  mockStorage.clear();
  assert.equal(importDatabase(exported, true), true);
  const reimported = NoteStore.list().find((n) => n.id === note.id);
  assert.equal(reimported?.ledger_items?.[0].entry_date, "2026-12-06");
  assert.equal(reimported?.history?.[0].ledger_items?.[0].entry_date, "2026-12-05");

  // Sync merge preserves entry_date across winner & conflict snapshot
  const now = Date.UTC(2026, 11, 8, 12, 0, 0);
  const merged = buildMergedDatabase(
    {
      focusflow_notes: [
        {
          id: "n-sync",
          title: "طلب و بدهی",
          content: "",
          note_type: "debt",
          ledger_items: [
            {
              id: "d1",
              description: "طلب",
              amount: 200000,
              kind: "income",
              settled: false,
              entry_date: "2026-12-04",
              timestamp: "۱۴۰۵/۰۹/۱۳",
            },
          ],
          created_date: "2026-12-08",
          updated_at: now - 5_000,
        },
      ],
    },
    {
      focusflow_notes: [
        {
          id: "n-sync",
          title: "طلب و بدهی",
          content: "",
          note_type: "debt",
          ledger_items: [
            {
              id: "d1",
              description: "طلب",
              amount: 200000,
              kind: "income",
              settled: false,
              entry_date: "2026-12-07",
              timestamp: "۱۴۰۵/۰۹/۱۶",
            },
          ],
          created_date: "2026-12-08",
          updated_at: now - 1_000,
        },
      ],
    },
    now
  );

  const mergedNote = merged.focusflow_notes.find((n: any) => n.id === "n-sync");
  assert.equal(mergedNote?.ledger_items?.[0].entry_date, "2026-12-07");
  assert.equal(mergedNote?.history?.[0].ledger_items?.[0].entry_date, "2026-12-04");
});

test("formatAmountInputLive formats English, Persian, and Arabic digits and math expressions with 3-digit commas", () => {
  assert.equal(formatAmountInputLive(""), "");
  assert.equal(formatAmountInputLive("2500000"), "2,500,000");
  assert.equal(formatAmountInputLive("۲۵۰۰۰۰۰"), "2,500,000");
  assert.equal(formatAmountInputLive("٢٥٠٠٠٠٠"), "2,500,000");
  assert.equal(formatAmountInputLive("۱٬۵۰۰٬۰۰۰"), "1,500,000");
  assert.equal(formatAmountInputLive("1,500,,000 "), "1,500,000");
  assert.equal(formatAmountInputLive("  12 000  "), "12,000");
  assert.equal(formatAmountInputLive("3*150000"), "3*150,000");
  assert.equal(formatAmountInputLive("۳ × ۱۵۰٬۰۰۰ + ۲۰۰۰۰"), "3*150,000+20,000");
  assert.equal(formatAmountInputLive("(100000+50000)*2"), "(100,000+50,000)*2");
  assert.equal(formatAmountInputLive("1250000.75"), "1,250,000.75");
  assert.equal(formatAmountInputLive("abc1200xyz"), "1,200");
});

test("parseAmountExpression parses comma-formatted plain numbers, Persian/Arabic digits, and math expressions", () => {
  assert.equal(parseAmountExpression("2,500,000"), 2500000);
  assert.equal(parseAmountExpression("۲,۵۰۰,۰۰۰"), 2500000);
  assert.equal(parseAmountExpression("١٬٥٠٠٬٠٠٠"), 1500000);
  assert.equal(parseAmountExpression("3*150,000"), 450000);
  assert.equal(parseAmountExpression(" 1,200,000 + 350,000 "), 1550000);
  assert.equal(parseAmountExpression("(100,000 + 50,000) * 2"), 300000);
  assert.equal(parseAmountExpression("3*150,000"), evaluateAmountExpression("3*150,000"));
});

test("amount caret tracking and Backspace-after-comma preserve cursor position accurately", () => {
  // Typing '2' after '1,5' in '1,500,000' -> '1,5200,000' with caret at 4 -> formatted '15,200,000' with caret at 4 ('15,2|00,000')
  const rawAfterInsert = "1,5200,000";
  const meaningful = countMeaningfulAmountCharsBefore(rawAfterInsert, 4);
  assert.equal(meaningful, 3);
  const formatted = formatAmountInputLive(rawAfterInsert);
  assert.equal(formatted, "15,200,000");
  assert.equal(getAmountCaretIndexForCount(formatted, meaningful), 4);

  // Backspace right after comma in '1,|500,000' (sel=2) deletes '1' -> '|500,000' (caret=0)
  assert.deepEqual(applyAmountCommaBackspace("1,500,000", 2, 2), {
    nextValue: "500,000",
    nextCaret: 0,
  });

  // Backspace right after comma in '12,345,|678' (sel=7) deletes '5' -> '1,234|,678' (caret=5)
  assert.deepEqual(applyAmountCommaBackspace("12,345,678", 7, 7), {
    nextValue: "1,234,678",
    nextCaret: 5,
  });

  // Backspace not right after comma returns null so native input handles it
  assert.equal(applyAmountCommaBackspace("1,500,000", 3, 3), null);
});

test("normalizeJalaliDatesInTitle converts only digits inside Jalali date segments while preserving non-date numbers", () => {
  assert.equal(
    normalizeJalaliDatesInTitle("۱۴۰۵/۰۹/17 گزارش HSK 1"),
    "۱۴۰۵/۰۹/۱۷ گزارش HSK 1"
  );
  assert.equal(
    normalizeJalaliDatesInTitle("1405/9/8 مرور لغات 504"),
    "۱۴۰۵/۹/۸ مرور لغات 504"
  );
  assert.equal(
    normalizeJalaliDatesInTitle("١٤٠٥-٠٩-١٧ HSK 2"),
    "۱۴۰۵-۰۹-۱۷ HSK 2"
  );
  assert.equal(
    normalizeJalaliDatesInTitle("گزارش ۱۳99/12 و 1405/09/1"),
    "گزارش ۱۳۹۹/۱۲ و ۱۴۰۵/۰۹/۱"
  );
  // Non-date numbers and Gregorian years stay untouched
  assert.equal(normalizeJalaliDatesInTitle("HSK 1 - درس 12 و 504"), "HSK 1 - درس 12 و 504");
  assert.equal(normalizeJalaliDatesInTitle("2026/12/08 گزارش"), "2026/12/08 گزارش");
  assert.equal(normalizeJalaliDatesInTitle(""), "");
});

test("toPersianDigits and parseJalaliDateInput handle English, Persian, and Arabic-Indic digits seamlessly", () => {
  assert.equal(toPersianDigits("1405/09/17"), "۱۴۰۵/۰۹/۱۷");
  assert.equal(toPersianDigits("١٤٠٥/٠٩/١٧"), "۱۴۰۵/۰۹/۱۷");
  assert.equal(toPersianDigits("۱۴۰۵/۰۹/17"), "۱۴۰۵/۰۹/۱۷");

  const refToday = jalaliToGregorian(1405, 9, 17);
  assert.deepEqual(parseJalaliDateInput("١٤٠٥/٠٩/١٥", refToday), {
    gregDate: jalaliToGregorian(1405, 9, 15),
    error: null,
  });
  assert.deepEqual(parseJalaliDateInput("1405/09/۱۵", refToday), {
    gregDate: jalaliToGregorian(1405, 9, 15),
    error: null,
  });
});

