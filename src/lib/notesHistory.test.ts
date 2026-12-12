import test from "node:test";
import assert from "node:assert/strict";
import { NoteLedgerItem, NoteStore, exportDatabase, importDatabase } from "./store";
import { buildMergedDatabase, syncManager } from "./sync";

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

test("NoteStore auto-snapshots on significant edit, manual snapshot deduplicates, and restoreVersion keeps active draft", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  const note = NoteStore.create({
    title: "یادداشت آزمایشی",
    content: "متن اولیه کوتاه برای شروع تست تاریخچه.",
    folder: "all",
    tags: [],
  });

  // Small edit (<60 chars, <45s) creates initial snapshot when history is empty
  const afterSmall = NoteStore.update(note.id, {
    content: "متن اولیه کوتاه برای شروع تست تاریخچه و ادامه.",
  });
  assert.ok(afterSmall);
  assert.equal(afterSmall.history?.length, 1);
  assert.equal(afterSmall.history?.[0].content, "متن اولیه کوتاه برای شروع تست تاریخچه.");

  // Another tiny edit immediately after should NOT create a noisy duplicate snapshot
  const afterTiny = NoteStore.update(note.id, {
    content: "متن اولیه کوتاه برای شروع تست تاریخچه و ادامه ی کوتاه",
  });
  assert.ok(afterTiny);
  assert.equal(afterTiny.history?.length, 1);

  // Manual snapshot saves current text and deduplicates identical second call
  const afterManual1 = NoteStore.saveSnapshot(note.id, "یادداشت آزمایشی", "نسخه میانی دستی برای آزمایش");
  assert.ok(afterManual1);
  assert.equal(afterManual1.history?.length, 2);

  const afterManual2 = NoteStore.saveSnapshot(note.id, "یادداشت آزمایشی", "نسخه میانی دستی برای آزمایش");
  assert.ok(afterManual2);
  assert.equal(afterManual2.history?.length, 2);

  // Significant growth (>60 char delta) triggers another auto-snapshot on subsequent edit of prev
  const longText = "متن بسیار طولانی ".repeat(12);
  NoteStore.update(note.id, { content: longText });
  const afterLongEdit = NoteStore.update(note.id, { content: `${longText} و ادامه` });
  assert.ok(afterLongEdit);
  assert.equal(afterLongEdit.history?.length, 3);
  assert.equal(afterLongEdit.history?.[0].content, longText);

  // Restore original snapshot while preserving the active unsaved draft in history
  const firstSnapshot = afterLongEdit.history![afterLongEdit.history!.length - 1];
  const restored = NoteStore.restoreVersion(
    note.id,
    firstSnapshot.id,
    "عنوان پیش‌نویس جاری",
    "محتوای فعلی پیش از بازگردانی"
  );
  assert.ok(restored);
  assert.equal(restored.title, firstSnapshot.title);
  assert.equal(restored.content, firstSnapshot.content);
  assert.equal(restored.history?.[0].title, "عنوان پیش‌نویس جاری");
  assert.equal(restored.history?.[0].content, "محتوای فعلی پیش از بازگردانی");
});

test("syncManager editing lock blocks reconcileWithServer while typing", async () => {
  syncManager.setEditingLock("notes", false);
  assert.equal(syncManager.isEditingLocked(), false);

  syncManager.setEditingLock("notes", true);
  assert.equal(syncManager.isEditingLocked(), true);

  const resultWhileLocked = await syncManager.reconcileWithServer();
  assert.equal(resultWhileLocked, false);

  syncManager.setEditingLock("notes", false);
  assert.equal(syncManager.isEditingLocked(), false);
});

test("NoteStore history, backup, and sync conflict snapshots preserve note_type and ledger_items", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  const initialItems: NoteLedgerItem[] = [
    {
      id: "l1",
      description: "فروش اولیه",
      amount: 250000,
      kind: "income",
      settled: true,
      timestamp: "۰۹:۰۰",
    },
  ];
  const updatedItems: NoteLedgerItem[] = [
    ...initialItems,
    {
      id: "l2",
      description: "خرید لوازم",
      amount: 90000,
      kind: "expense",
      settled: false,
      timestamp: "۱۱:۱۵",
    },
  ];

  const ledgerNote = NoteStore.create({
    title: "۱۴۰۵/۰۹/۱۸",
    content: "",
    folder: "all",
    note_type: "ledger",
    ledger_items: initialItems,
    tags: [],
  });

  // Auto-snapshot captures initial ledger_items on update
  const afterUpdate = NoteStore.update(ledgerNote.id, {
    note_type: "ledger",
    ledger_items: updatedItems,
  });
  assert.ok(afterUpdate);
  assert.equal(afterUpdate.history?.length, 1);
  assert.equal(afterUpdate.history?.[0].note_type, "ledger");
  assert.equal(afterUpdate.history?.[0].ledger_items?.length, 1);
  assert.equal(afterUpdate.history?.[0].ledger_items?.[0].amount, 250000);

  // Manual snapshot & restoreVersion preserve ledger_items and active draft
  const afterManual = NoteStore.saveSnapshot(
    ledgerNote.id,
    "۱۴۰۵/۰۹/۱۸",
    "",
    "ledger",
    updatedItems
  );
  assert.ok(afterManual);
  assert.equal(afterManual.history?.length, 2);
  assert.equal(afterManual.history?.[0].ledger_items?.length, 2);

  const firstSnap = afterManual.history![afterManual.history!.length - 1];
  const restored = NoteStore.restoreVersion(
    ledgerNote.id,
    firstSnap.id,
    "۱۴۰۵/۰۹/۱۸",
    "",
    "ledger",
    updatedItems
  );
  assert.ok(restored);
  assert.equal(restored.note_type, "ledger");
  assert.equal(restored.ledger_items?.length, 1);
  assert.equal(restored.history?.[0].ledger_items?.length, 2);

  // Export/import round-trip preserves ledger_items & history
  const exportedRaw = exportDatabase();
  mockStorage.clear();
  assert.equal(importDatabase(exportedRaw, true), true);
  const reimported = NoteStore.list().find((n) => n.id === ledgerNote.id);
  assert.equal(reimported?.note_type, "ledger");
  assert.equal(reimported?.ledger_items?.[0].description, "فروش اولیه");
  assert.equal(reimported?.history?.[0].note_type, "ledger");

  // Sync conflict keeps displaced ledger version inside Note.history
  const now = Date.UTC(2026, 11, 8, 12, 0, 0);
  const merged = buildMergedDatabase(
    {
      focusflow_notes: [
        {
          id: "n-conflict",
          title: "۱۴۰۵/۰۹/۲۰",
          content: "",
          note_type: "ledger",
          ledger_items: initialItems,
          created_date: "2026-12-11",
          updated_at: now - 5_000,
        },
      ],
    },
    {
      focusflow_notes: [
        {
          id: "n-conflict",
          title: "۱۴۰۵/۰۹/۲۰",
          content: "",
          note_type: "ledger",
          ledger_items: updatedItems,
          created_date: "2026-12-11",
          updated_at: now - 1_000,
        },
      ],
    },
    now
  );

  const mergedNote = merged.focusflow_notes.find((n: any) => n.id === "n-conflict");
  assert.equal(mergedNote?.ledger_items?.length, 2);
  assert.equal(mergedNote?.history?.length, 1);
  assert.equal(mergedNote?.history?.[0].note_type, "ledger");
  assert.equal(mergedNote?.history?.[0].ledger_items?.length, 1);
});

test("NoteStore, export/import, and sync conflict snapshots preserve note_type: 'debt' and settled_at", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  const openDebtItems: NoteLedgerItem[] = [
    {
      id: "d1",
      description: "طلب از آقای رضایی",
      amount: 750000,
      kind: "income",
      settled: false,
      timestamp: "۱۴۰۵/۰۹/۱۸ · ۱۰:۰۰",
    },
    {
      id: "d2",
      description: "بدهی به تامین‌کننده",
      amount: 320000,
      kind: "expense",
      settled: false,
      timestamp: "۱۴۰۵/۰۹/۱۸ · ۱۲:۱۵",
    },
  ];

  const settledDebtItems: NoteLedgerItem[] = [
    {
      ...openDebtItems[0],
      settled: true,
      settled_at: "۱۴۰۵/۰۹/۱۹ · ۰۹:۳۰",
    },
    openDebtItems[1],
  ];

  const debtNote = NoteStore.create({
    title: "حساب‌های طلب و بدهی",
    content: "",
    folder: "all",
    note_type: "debt",
    ledger_items: openDebtItems,
    tags: [],
  });

  // Settling a debt row creates snapshot preserving open state & stores settled_at on active note
  const afterSettle = NoteStore.update(debtNote.id, {
    note_type: "debt",
    ledger_items: settledDebtItems,
  });
  assert.ok(afterSettle);
  assert.equal(afterSettle.note_type, "debt");
  assert.equal(afterSettle.ledger_items?.[0].settled, true);
  assert.equal(afterSettle.ledger_items?.[0].settled_at, "۱۴۰۵/۰۹/۱۹ · ۰۹:۳۰");
  assert.equal(afterSettle.history?.length, 1);
  assert.equal(afterSettle.history?.[0].note_type, "debt");
  assert.equal(afterSettle.history?.[0].ledger_items?.[0].settled, false);

  // Manual snapshot & restoreVersion preserve debt & settled_at
  const afterManual = NoteStore.saveSnapshot(
    debtNote.id,
    "حساب‌های طلب و بدهی",
    "",
    "debt",
    settledDebtItems
  );
  assert.ok(afterManual);
  const firstSnap = afterManual.history![afterManual.history!.length - 1];
  const restored = NoteStore.restoreVersion(
    debtNote.id,
    firstSnap.id,
    "حساب‌های طلب و بدهی",
    "",
    "debt",
    settledDebtItems
  );
  assert.ok(restored);
  assert.equal(restored.note_type, "debt");
  assert.equal(restored.ledger_items?.[0].settled, false);
  assert.equal(restored.history?.[0].note_type, "debt");
  assert.equal(restored.history?.[0].ledger_items?.[0].settled_at, "۱۴۰۵/۰۹/۱۹ · ۰۹:۳۰");

  // Restore settled draft back before export round-trip
  NoteStore.update(debtNote.id, {
    note_type: "debt",
    ledger_items: settledDebtItems,
  });

  const exportedRaw = exportDatabase();
  mockStorage.clear();
  assert.equal(importDatabase(exportedRaw, true), true);
  const reimported = NoteStore.list().find((n) => n.id === debtNote.id);
  assert.equal(reimported?.note_type, "debt");
  assert.equal(reimported?.ledger_items?.[0].settled, true);
  assert.equal(reimported?.ledger_items?.[0].settled_at, "۱۴۰۵/۰۹/۱۹ · ۰۹:۳۰");

  // Sync conflict keeps displaced debt version inside Note.history
  const now = Date.UTC(2026, 11, 8, 15, 0, 0);
  const merged = buildMergedDatabase(
    {
      focusflow_notes: [
        {
          id: "n-debt-conflict",
          title: "دفتر طلب و بدهی مشترک",
          content: "",
          note_type: "debt",
          ledger_items: openDebtItems,
          created_date: "2026-12-11",
          updated_at: now - 5_000,
        },
      ],
    },
    {
      focusflow_notes: [
        {
          id: "n-debt-conflict",
          title: "دفتر طلب و بدهی مشترک",
          content: "",
          note_type: "debt",
          ledger_items: settledDebtItems,
          created_date: "2026-12-11",
          updated_at: now - 1_000,
        },
      ],
    },
    now
  );

  const mergedDebt = merged.focusflow_notes.find((n: any) => n.id === "n-debt-conflict");
  assert.equal(mergedDebt?.note_type, "debt");
  assert.equal(mergedDebt?.ledger_items?.[0].settled_at, "۱۴۰۵/۰۹/۱۹ · ۰۹:۳۰");
  assert.equal(mergedDebt?.history?.length, 1);
  assert.equal(mergedDebt?.history?.[0].note_type, "debt");
  assert.equal(mergedDebt?.history?.[0].ledger_items?.[0].settled, false);
});

test("NoteStore keeps note_type strictly immutable after creation", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  const textNote = NoteStore.create({
    title: "یادداشت ثابت",
    content: "متن",
    folder: "all",
    note_type: "text",
    tags: [],
  });
  const ledgerNote = NoteStore.create({
    title: "دخل و خرج ثابت",
    content: "",
    folder: "all",
    note_type: "ledger",
    ledger_items: [],
    tags: [],
  });
  const debtNote = NoteStore.create({
    title: "طلب و بدهی ثابت",
    content: "",
    folder: "all",
    note_type: "debt",
    ledger_items: [],
    tags: [],
  });

  const updatedText = NoteStore.update(textNote.id, { note_type: "ledger", content: "متن جدید" });
  assert.equal(updatedText?.note_type, "text");

  const updatedLedger = NoteStore.update(ledgerNote.id, { note_type: "debt", title: "دخل و خرج ویرایش" });
  assert.equal(updatedLedger?.note_type, "ledger");

  const updatedDebt = NoteStore.update(debtNote.id, { note_type: "text", title: "طلب و بدهی ویرایش" });
  assert.equal(updatedDebt?.note_type, "debt");

  const snapDebt = NoteStore.saveSnapshot(debtNote.id, "طلب و بدهی", "", "text", []);
  assert.equal(snapDebt?.note_type, "debt");
  assert.equal(snapDebt?.history?.[0].note_type, "debt");

  // Even restoring a snapshot with a different note_type must preserve the note's locked type
  const snapId = snapDebt!.history![0].id;
  const rawList = JSON.parse(mockStorage.getItem("focusflow_notes")!);
  const idx = rawList.findIndex((n: any) => n.id === debtNote.id);
  rawList[idx].history[0].note_type = "ledger";
  mockStorage.setItem("focusflow_notes", JSON.stringify(rawList));

  const restoredDebt = NoteStore.restoreVersion(debtNote.id, snapId, "طلب و بدهی", "", "text", []);
  assert.equal(restoredDebt?.note_type, "debt");
});



