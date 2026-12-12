import test from "node:test";
import assert from "node:assert/strict";
import {
  DELETED_ITEMS_KEY,
  NoteFolderStore,
  NoteStore,
  exportDatabase,
  getDeletedItems,
  importDatabase,
} from "./store";
import {
  ALL_NOTES_FILTER,
  UNFILED_NOTES_FILTER,
  buildDailyShamsiNoteTitle,
  buildFolderTreeNodes,
  canMoveFolderToParent,
  filterNotesByFolder,
  flattenFolderTree,
  getChildFolders,
  getFolderAncestorIds,
  getFolderDescendantIds,
  getFolderDirectItemCounts,
  getFolderNoteCounts,
  getFolderPathNames,
  getPinnedFolders,
  getTargetFolderIdForNewNote,
  resolveNoteFolderId,
} from "./noteFolders";
import { buildMergedDatabase, isEffectivelyEmptyForSync } from "./sync";
import { toShamsiShort } from "./shamsi";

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

test("NoteFolderStore CRUD preserves notes as unfiled (folder_id: null) and records tombstone on delete", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  const accounting = NoteFolderStore.create({ name: "حسابداری" });
  const study = NoteFolderStore.create({ name: "مطالعه" });

  const n1 = NoteStore.create({
    title: "فاکتور آبان",
    content: "متن فاکتور",
    folder: accounting.id,
    folder_id: accounting.id,
    tags: [],
  });
  const n2 = NoteStore.create({
    title: "خلاصه درس",
    content: "متن درس",
    folder: study.id,
    folder_id: study.id,
    tags: [],
  });
  const legacyNote = NoteStore.create({
    title: "یادداشت قدیمی",
    content: "بدون folder_id",
    folder: "all",
    tags: [],
  });

  // Rename folder
  const renamed = NoteFolderStore.update(accounting.id, { name: "حسابداری شخصی" });
  assert.ok(renamed);
  assert.equal(renamed.name, "حسابداری شخصی");

  // Delete folder -> must NOT delete notes inside, only set folder_id = null
  NoteFolderStore.delete(accounting.id);

  const remainingFolders = NoteFolderStore.list();
  assert.equal(remainingFolders.length, 1);
  assert.equal(remainingFolders[0].id, study.id);

  const tombstones = getDeletedItems();
  assert.ok(
    tombstones.focusflow_note_folders?.some((rec) => rec.id === accounting.id),
    "Deleted folder must be recorded in focusflow_deleted_items"
  );

  const allNotes = NoteStore.list();
  assert.equal(allNotes.length, 3);
  const movedNote = allNotes.find((n) => n.id === n1.id);
  const untouchedStudyNote = allNotes.find((n) => n.id === n2.id);
  const untouchedLegacyNote = allNotes.find((n) => n.id === legacyNote.id);

  assert.ok(movedNote);
  assert.equal(movedNote.folder_id, null);
  assert.equal(untouchedStudyNote?.folder_id, study.id);
  assert.equal(untouchedLegacyNote?.folder_id, undefined);
});

test("filterNotesByFolder, getFolderNoteCounts, and resolveNoteFolderId handle legacy and orphaned notes safely", () => {
  const folders = [
    { id: "f1", name: "حسابداری", created_at: 1, updated_at: 1 },
    { id: "f2", name: "کاری", created_at: 2, updated_at: 2 },
  ];
  const notes = [
    { id: "n1", title: "A", content: "", folder_id: "f1", created_date: "2026-12-01", updated_at: 1 },
    { id: "n2", title: "B", content: "", folder_id: null, created_date: "2026-12-01", updated_at: 2 },
    { id: "n3", title: "C", content: "", created_date: "2026-12-01", updated_at: 3 },
    { id: "n4", title: "D", content: "", folder_id: "deleted-folder", created_date: "2026-12-01", updated_at: 4 },
  ];

  assert.equal(resolveNoteFolderId(notes[0], folders), "f1");
  assert.equal(resolveNoteFolderId(notes[2], folders), null);
  assert.equal(resolveNoteFolderId(notes[3], folders), null);

  assert.equal(filterNotesByFolder(notes, ALL_NOTES_FILTER, folders).length, 4);
  assert.equal(filterNotesByFolder(notes, UNFILED_NOTES_FILTER, folders).length, 3);
  assert.equal(filterNotesByFolder(notes, "f1", folders).length, 1);
  assert.equal(filterNotesByFolder(notes, "f2", folders).length, 0);

  const counts = getFolderNoteCounts(notes, folders);
  assert.deepEqual(counts, {
    all: 4,
    unfiled: 3,
    byFolder: { f1: 1, f2: 0 },
  });

  assert.equal(getTargetFolderIdForNewNote(ALL_NOTES_FILTER, folders), null);
  assert.equal(getTargetFolderIdForNewNote(UNFILED_NOTES_FILTER, folders), null);
  assert.equal(getTargetFolderIdForNewNote("f1", folders), "f1");
});

test("buildDailyShamsiNoteTitle formats today Shamsi date in Persian digits and deduplicates without overwriting", () => {
  const targetDate = new Date(2026, 11, 1, 10, 0, 0); // 2026-12-01 -> 1405/09/10
  const expectedBase = toShamsiShort(targetDate);
  assert.equal(expectedBase, "۱۴۰۵/۰۹/۱۰");

  assert.equal(buildDailyShamsiNoteTitle([], targetDate), "۱۴۰۵/۰۹/۱۰");
  assert.equal(
    buildDailyShamsiNoteTitle([{ title: "۱۴۰۵/۰۹/۱۰" }], targetDate),
    "۱۴۰۵/۰۹/۱۰ (۲)"
  );
  assert.equal(
    buildDailyShamsiNoteTitle(
      [{ title: "۱۴۰۵/۰۹/۱۰" }, { title: "۱۴۰۵/۰۹/۱۰ (۲)" }],
      targetDate
    ),
    "۱۴۰۵/۰۹/۱۰ (۳)"
  );
  // If user renamed the note, the base date title is available again
  assert.equal(
    buildDailyShamsiNoteTitle([{ title: "۱۴۰۵/۰۹/۱۰ - حسابداری" }], targetDate),
    "۱۴۰۵/۰۹/۱۰"
  );
});

test("Backup and sync merge preserve focusflow_note_folders, Note.folder_id, and folder tombstones", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  const folder = NoteFolderStore.create({ name: "مالی" });
  const note = NoteStore.create({
    title: "۱۴۰۵/۰۹/۱۰",
    content: "گزارش",
    folder: folder.id,
    folder_id: folder.id,
    tags: [],
  });

  const exportedRaw = exportDatabase();
  const exported = JSON.parse(exportedRaw);
  assert.equal(exported.focusflow_note_folders.length, 1);
  assert.equal(exported.focusflow_note_folders[0].id, folder.id);
  assert.equal(exported.focusflow_notes[0].folder_id, folder.id);

  assert.equal(
    isEffectivelyEmptyForSync({
      focusflow_note_folders: [{ id: "f1", name: "تست", created_at: 100, updated_at: 100 }],
    }),
    false
  );

  mockStorage.clear();
  assert.equal(importDatabase(exportedRaw, true), true);
  assert.equal(NoteFolderStore.list().length, 1);
  assert.equal(NoteStore.list()[0].id, note.id);
  assert.equal(NoteStore.list()[0].folder_id, folder.id);

  // Sync merge with tombstone and concurrent folder edit
  const now = Date.UTC(2026, 11, 1, 12, 0, 0);
  const localData = {
    focusflow_note_folders: [
      { id: "f-keep", name: "قدیمی", created_at: now - 20_000, updated_at: now - 10_000 },
      { id: "f-deleted", name: "حذف‌شده", created_at: now - 30_000, updated_at: now - 20_000 },
      { id: "f-local", name: "گوشی", parent_id: "f-keep", created_at: now - 5_000, updated_at: now - 5_000 },
    ],
  };
  const serverData = {
    focusflow_note_folders: [
      { id: "f-keep", name: "جدیدتر", created_at: now - 20_000, updated_at: now - 2_000 },
      { id: "f-server", name: "لپ‌تاپ", created_at: now - 4_000, updated_at: now - 4_000 },
    ],
    [DELETED_ITEMS_KEY]: {
      focusflow_note_folders: [{ id: "f-deleted", deleted_at: now - 1_000 }],
    },
  };

  const merged = buildMergedDatabase(localData, serverData, now);
  assert.equal(merged.focusflow_note_folders.length, 3);
  assert.equal(
    merged.focusflow_note_folders.find((f: any) => f.id === "f-keep")?.name,
    "جدیدتر"
  );
  assert.equal(
    merged.focusflow_note_folders.find((f: any) => f.id === "f-local")?.parent_id,
    "f-keep"
  );
  assert.ok(merged.focusflow_note_folders.some((f: any) => f.id === "f-server"));
  assert.ok(!merged.focusflow_note_folders.some((f: any) => f.id === "f-deleted"));
});

test("Nested folders prevent cycles, reparent children safely on middle deletion, and build Explorer tree nodes", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  const work = NoteFolderStore.create({ name: "کاری" });
  const accounting = NoteFolderStore.create({ name: "حسابداری", parent_id: work.id });
  const year1405 = NoteFolderStore.create({ name: "۱۴۰۵", parent_id: accounting.id });
  const personal = NoteFolderStore.create({ name: "شخصی" });

  const accNote = NoteStore.create({
    title: "ترازنامه",
    content: "متن",
    folder: accounting.id,
    folder_id: accounting.id,
    tags: [],
  });
  const leafNote = NoteStore.create({
    title: "آذر",
    content: "متن",
    folder: year1405.id,
    folder_id: year1405.id,
    tags: [],
  });

  // Cycle prevention in NoteFolderStore.update & canMoveFolderToParent
  assert.equal(canMoveFolderToParent(work.id, year1405.id, NoteFolderStore.list()), false);
  assert.equal(canMoveFolderToParent(work.id, work.id, NoteFolderStore.list()), false);
  assert.equal(canMoveFolderToParent(year1405.id, personal.id, NoteFolderStore.list()), true);
  assert.equal(canMoveFolderToParent(year1405.id, null, NoteFolderStore.list()), true);
  assert.equal(canMoveFolderToParent(work.id, null, NoteFolderStore.list()), false);

  NoteFolderStore.update(work.id, { parent_id: year1405.id });
  assert.equal(NoteFolderStore.list().find((f) => f.id === work.id)?.parent_id, null);

  // Path & Ancestor resolution
  assert.deepEqual(getFolderAncestorIds(year1405.id, NoteFolderStore.list()), [work.id, accounting.id]);
  assert.deepEqual(getFolderPathNames(year1405.id, NoteFolderStore.list()), ["کاری", "حسابداری", "۱۴۰۵"]);

  // Collapsed vs Expanded Explorer tree visibility
  const collapsedTree = buildFolderTreeNodes(NoteFolderStore.list(), new Set());
  assert.deepEqual(
    collapsedTree.map((n) => ({ name: n.folder.name, depth: n.depth, hasChildren: n.hasChildren })),
    [
      { name: "کاری", depth: 0, hasChildren: true },
      { name: "شخصی", depth: 0, hasChildren: false },
    ]
  );

  const expandedAll = flattenFolderTree(NoteFolderStore.list());
  assert.deepEqual(
    expandedAll.map((n) => ({ name: n.folder.name, depth: n.depth })),
    [
      { name: "کاری", depth: 0 },
      { name: "حسابداری", depth: 1 },
      { name: "۱۴۰۵", depth: 2 },
      { name: "شخصی", depth: 0 },
    ]
  );

  // Move folder to another folder and back to root
  NoteFolderStore.update(year1405.id, { parent_id: personal.id });
  assert.equal(NoteFolderStore.list().find((f) => f.id === year1405.id)?.parent_id, personal.id);
  NoteFolderStore.update(year1405.id, { parent_id: accounting.id });

  // Deleting middle folder ("حسابداری") reparents "۱۴۰۵" up to "کاری" and moves direct note to unfiled
  NoteFolderStore.delete(accounting.id);
  const afterDeleteFolders = NoteFolderStore.list();
  const reparentedLeaf = afterDeleteFolders.find((f) => f.id === year1405.id);
  assert.equal(reparentedLeaf?.parent_id, work.id);

  const afterDeleteNotes = NoteStore.list();
  assert.equal(afterDeleteNotes.find((n) => n.id === accNote.id)?.folder_id, null);
  assert.equal(afterDeleteNotes.find((n) => n.id === leafNote.id)?.folder_id, year1405.id);

  // Corrupted cyclic folder array must never drop folders during tree build
  const cyclicFolders = [
    { id: "a", name: "A", parent_id: "b", created_at: 1, updated_at: 1 },
    { id: "b", name: "B", parent_id: "a", created_at: 2, updated_at: 2 },
  ];
  const safeNodes = flattenFolderTree(cyclicFolders);
  assert.equal(safeNodes.length, 2);
});

test("getChildFolders and getFolderDirectItemCounts compute single-level drill-down directories and direct item counts", () => {
  const folders = [
    { id: "f-work", name: "کاری", parent_id: null, created_at: 1, updated_at: 1 },
    { id: "f-sub1", name: "حسابداری", parent_id: "f-work", created_at: 2, updated_at: 2 },
    { id: "f-sub2", name: "قراردادها", parent_id: "f-work", created_at: 3, updated_at: 3 },
    { id: "f-leaf", name: "۱۴۰۵", parent_id: "f-sub1", created_at: 4, updated_at: 4 },
    { id: "f-orphan", name: "یتیم", parent_id: "missing-parent", created_at: 5, updated_at: 5 },
    { id: "f-cyc-a", name: "چرخه ۱", parent_id: "f-cyc-b", created_at: 6, updated_at: 6 },
    { id: "f-cyc-b", name: "چرخه ۲", parent_id: "f-cyc-a", created_at: 7, updated_at: 7 },
  ];

  const notes = [
    { id: "n1", title: "بدون پوشه ۱", content: "", created_date: "2026-12-01", updated_at: 1 },
    { id: "n2", title: "بدون پوشه ۲", content: "", folder_id: null, created_date: "2026-12-01", updated_at: 2 },
    { id: "n3", title: "یتیم پوشه", content: "", folder_id: "deleted-folder", created_date: "2026-12-01", updated_at: 3 },
    { id: "n4", title: "نوت کاری", content: "", folder_id: "f-work", created_date: "2026-12-01", updated_at: 4 },
    { id: "n5", title: "نوت حسابداری", content: "", folder_id: "f-sub1", created_date: "2026-12-01", updated_at: 5 },
    { id: "n6", title: "نوت ۱۴۰۵", content: "", folder_id: "f-leaf", created_date: "2026-12-01", updated_at: 6 },
  ];

  // Root folders include top-level + sanitized orphan/cyclic roots
  assert.deepEqual(
    getChildFolders(null, folders).map((f) => f.id),
    ["f-work", "f-orphan", "f-cyc-a", "f-cyc-b"]
  );
  assert.deepEqual(
    getChildFolders("f-work", folders).map((f) => f.id),
    ["f-sub1", "f-sub2"]
  );
  assert.deepEqual(
    getChildFolders("f-sub1", folders).map((f) => f.id),
    ["f-leaf"]
  );
  assert.deepEqual(getChildFolders("f-leaf", folders), []);

  const direct = getFolderDirectItemCounts(notes, folders);
  assert.equal(direct.unfiledNotes, 3);
  assert.deepEqual(direct.byFolder["f-work"], { notes: 1, subfolders: 2, total: 3 });
  assert.deepEqual(direct.byFolder["f-sub1"], { notes: 1, subfolders: 1, total: 2 });
  assert.deepEqual(direct.byFolder["f-sub2"], { notes: 0, subfolders: 0, total: 0 });
  assert.deepEqual(direct.byFolder["f-leaf"], { notes: 1, subfolders: 0, total: 1 });
});

test("Pinned folders and subfolders sort before unpinned siblings and persist is_pinned/sort_mode across backup and sync", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  const unpinnedRoot = NoteFolderStore.create({ name: "عمومی" });
  const pinnedRoot = NoteFolderStore.create({ name: "فوری", is_pinned: true, sort_mode: "date_asc" });
  const subA = NoteFolderStore.create({ name: "زیرپوشه عادی", parent_id: unpinnedRoot.id });
  const subPinned = NoteFolderStore.create({
    name: "زیرپوشه مهم",
    parent_id: unpinnedRoot.id,
    is_pinned: true,
  });
  const nestedLeaf = NoteFolderStore.create({ name: "برگ", parent_id: subPinned.id });

  const allFolders = NoteFolderStore.list();

  // Pinned folders appear first among root siblings and among child siblings
  assert.deepEqual(
    getChildFolders(null, allFolders).map((f) => f.id),
    [pinnedRoot.id, unpinnedRoot.id]
  );
  assert.deepEqual(
    getChildFolders(unpinnedRoot.id, allFolders).map((f) => f.id),
    [subPinned.id, subA.id]
  );
  assert.deepEqual(
    flattenFolderTree(allFolders).map((n) => n.folder.id),
    [pinnedRoot.id, unpinnedRoot.id, subPinned.id, nestedLeaf.id, subA.id]
  );
  assert.deepEqual(
    getPinnedFolders(allFolders).map((f) => f.id),
    [pinnedRoot.id, subPinned.id]
  );
  assert.deepEqual(
    getFolderDescendantIds(unpinnedRoot.id, allFolders),
    [subA.id, subPinned.id, nestedLeaf.id]
  );

  // Backup export/import preserves is_pinned & sort_mode
  const exportedRaw = exportDatabase();
  const exported = JSON.parse(exportedRaw);
  const exportedPinned = exported.focusflow_note_folders.find((f: any) => f.id === pinnedRoot.id);
  assert.equal(exportedPinned?.is_pinned, true);
  assert.equal(exportedPinned?.sort_mode, "date_asc");

  mockStorage.clear();
  assert.equal(importDatabase(exportedRaw, true), true);
  const reimportedPinned = NoteFolderStore.list().find((f) => f.id === pinnedRoot.id);
  assert.equal(reimportedPinned?.is_pinned, true);
  assert.equal(reimportedPinned?.sort_mode, "date_asc");

  // Sync merge keeps newer folder state including is_pinned and sort_mode
  const now = Date.UTC(2026, 11, 8, 12, 0, 0);
  const merged = buildMergedDatabase(
    {
      focusflow_note_folders: [
        {
          id: "f-sync",
          name: "حساب",
          is_pinned: false,
          sort_mode: "date_desc",
          created_at: now - 20_000,
          updated_at: now - 10_000,
        },
      ],
    },
    {
      focusflow_note_folders: [
        {
          id: "f-sync",
          name: "حساب",
          is_pinned: true,
          sort_mode: "updated_desc",
          created_at: now - 20_000,
          updated_at: now - 2_000,
        },
      ],
    },
    now
  );
  const mergedFolder = merged.focusflow_note_folders.find((f: any) => f.id === "f-sync");
  assert.equal(mergedFolder?.is_pinned, true);
  assert.equal(mergedFolder?.sort_mode, "updated_desc");
});

