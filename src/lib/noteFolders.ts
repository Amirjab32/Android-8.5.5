import { Note, NoteFolder } from "./store";
import { toPersianDigits, toShamsiShort } from "./shamsi";

export const ALL_NOTES_FILTER = "__all__";
export const UNFILED_NOTES_FILTER = "__unfiled__";

export type NoteFolderFilter = typeof ALL_NOTES_FILTER | typeof UNFILED_NOTES_FILTER | string;

export function resolveNoteFolderId(
  note: Pick<Note, "folder_id">,
  folders: ReadonlyArray<Pick<NoteFolder, "id">>
): string | null {
  const raw = typeof note.folder_id === "string" ? note.folder_id.trim() : "";
  if (!raw) return null;
  return folders.some((f) => f.id === raw) ? raw : null;
}

export function filterNotesByFolder(
  notes: ReadonlyArray<Note>,
  filter: NoteFolderFilter,
  folders: ReadonlyArray<Pick<NoteFolder, "id">>
): Note[] {
  if (filter === ALL_NOTES_FILTER) {
    return [...notes];
  }
  if (filter === UNFILED_NOTES_FILTER) {
    return notes.filter((n) => resolveNoteFolderId(n, folders) === null);
  }
  return notes.filter((n) => resolveNoteFolderId(n, folders) === filter);
}

export function getFolderNoteCounts(
  notes: ReadonlyArray<Note>,
  folders: ReadonlyArray<Pick<NoteFolder, "id">>
): { all: number; unfiled: number; byFolder: Record<string, number> } {
  const byFolder: Record<string, number> = {};
  for (const f of folders) {
    byFolder[f.id] = 0;
  }

  let unfiled = 0;
  for (const note of notes) {
    const resolvedId = resolveNoteFolderId(note, folders);
    if (resolvedId === null) {
      unfiled += 1;
    } else {
      byFolder[resolvedId] = (byFolder[resolvedId] || 0) + 1;
    }
  }

  return {
    all: notes.length,
    unfiled,
    byFolder,
  };
}

export function getTargetFolderIdForNewNote(
  filter: NoteFolderFilter,
  folders: ReadonlyArray<Pick<NoteFolder, "id">>
): string | null {
  if (filter === ALL_NOTES_FILTER || filter === UNFILED_NOTES_FILTER) {
    return null;
  }
  return folders.some((f) => f.id === filter) ? filter : null;
}

export function buildDailyShamsiNoteTitle(
  notesInTargetFolder: ReadonlyArray<Pick<Note, "title">>,
  date: Date = new Date()
): string {
  const baseTitle = toShamsiShort(date);
  const existingTitles = new Set(
    notesInTargetFolder.map((n) => (n.title || "").trim())
  );

  if (!existingTitles.has(baseTitle)) {
    return baseTitle;
  }

  let suffix = 2;
  while (existingTitles.has(`${baseTitle} (${toPersianDigits(suffix)})`)) {
    suffix += 1;
  }
  return `${baseTitle} (${toPersianDigits(suffix)})`;
}

export interface FolderTreeNode {
  folder: NoteFolder;
  depth: number;
  parentId: string | null;
  hasChildren: boolean;
  isExpanded: boolean;
  isLastSibling: boolean;
  ancestorHasNextSibling: boolean[];
  pathNames: string[];
}

function buildSanitizedParentMap(
  folders: ReadonlyArray<Pick<NoteFolder, "id" | "parent_id">>
): Map<string, string | null> {
  const folderMap = new Map(folders.map((f) => [f.id, f]));
  const resolved = new Map<string, string | null>();

  for (const folder of folders) {
    const rawParent = typeof folder.parent_id === "string" ? folder.parent_id.trim() : "";
    if (!rawParent || rawParent === folder.id || !folderMap.has(rawParent)) {
      resolved.set(folder.id, null);
      continue;
    }

    // Detect cycle before accepting parent link
    const visited = new Set<string>([folder.id]);
    let cursor: string | null = rawParent;
    let cyclic = false;
    while (cursor) {
      if (visited.has(cursor)) {
        cyclic = true;
        break;
      }
      visited.add(cursor);
      const p = folderMap.get(cursor);
      const nextRaw = typeof p?.parent_id === "string" ? p.parent_id.trim() : "";
      cursor = nextRaw && folderMap.has(nextRaw) ? nextRaw : null;
    }

    resolved.set(folder.id, cyclic ? null : rawParent);
  }

  return resolved;
}

export function resolveParentFolderId(
  folder: Pick<NoteFolder, "id" | "parent_id">,
  folders: ReadonlyArray<Pick<NoteFolder, "id" | "parent_id">>
): string | null {
  const map = buildSanitizedParentMap(folders);
  return map.get(folder.id) ?? null;
}

export function isFolderDescendant(
  ancestorId: string,
  candidateId: string,
  folders: ReadonlyArray<Pick<NoteFolder, "id" | "parent_id">>
): boolean {
  if (!ancestorId || !candidateId || ancestorId === candidateId) return false;
  const parentMap = buildSanitizedParentMap(folders);
  const visited = new Set<string>();
  let cursor: string | null = parentMap.get(candidateId) ?? null;
  while (cursor && !visited.has(cursor)) {
    if (cursor === ancestorId) return true;
    visited.add(cursor);
    cursor = parentMap.get(cursor) ?? null;
  }
  return false;
}

export function canMoveFolderToParent(
  folderId: string,
  targetParentId: string | null,
  folders: ReadonlyArray<Pick<NoteFolder, "id" | "parent_id">>
): boolean {
  const folderMap = new Map(folders.map((f) => [f.id, f]));
  if (!folderMap.has(folderId)) return false;

  const currentParentId = resolveParentFolderId(folderMap.get(folderId)!, folders);
  const normalizedTarget = targetParentId && targetParentId.trim() ? targetParentId.trim() : null;

  if (normalizedTarget === null) {
    return currentParentId !== null;
  }
  if (!folderMap.has(normalizedTarget)) return false;
  if (normalizedTarget === folderId) return false;
  if (normalizedTarget === currentParentId) return false;
  if (isFolderDescendant(folderId, normalizedTarget, folders)) return false;
  return true;
}

export function getFolderAncestorIds(
  folderId: string,
  folders: ReadonlyArray<Pick<NoteFolder, "id" | "parent_id">>
): string[] {
  const parentMap = buildSanitizedParentMap(folders);
  const ancestors: string[] = [];
  const visited = new Set<string>([folderId]);
  let cursor = parentMap.get(folderId) ?? null;
  while (cursor && !visited.has(cursor)) {
    visited.add(cursor);
    ancestors.unshift(cursor);
    cursor = parentMap.get(cursor) ?? null;
  }
  return ancestors;
}

export function getFolderPathNames(
  folderId: string,
  folders: ReadonlyArray<Pick<NoteFolder, "id" | "name" | "parent_id">>
): string[] {
  const folderMap = new Map(folders.map((f) => [f.id, f]));
  const target = folderMap.get(folderId);
  if (!target) return [];
  const ancestorIds = getFolderAncestorIds(folderId, folders);
  const names = ancestorIds
    .map((id) => folderMap.get(id)?.name)
    .filter((name): name is string => Boolean(name));
  names.push(target.name);
  return names;
}

export function sortFoldersPinnedFirst<T extends Pick<NoteFolder, "is_pinned" | "order" | "created_at">>(
  folders: ReadonlyArray<T>
): T[] {
  return folders
    .map((folder, index) => ({ folder, index }))
    .sort((a, b) => {
      const aPinned = Boolean(a.folder.is_pinned);
      const bPinned = Boolean(b.folder.is_pinned);
      if (aPinned && !bPinned) return -1;
      if (!aPinned && bPinned) return 1;
      return a.index - b.index;
    })
    .map((entry) => entry.folder);
}

export function getPinnedFolders(folders: ReadonlyArray<NoteFolder>): NoteFolder[] {
  return folders
    .filter((f) => Boolean(f.is_pinned))
    .map((folder, index) => ({ folder, index }))
    .sort((a, b) => {
      if (a.folder.order !== undefined && b.folder.order !== undefined) {
        return a.folder.order - b.folder.order;
      }
      if (a.folder.order !== undefined) return -1;
      if (b.folder.order !== undefined) return 1;
      return a.index - b.index;
    })
    .map((entry) => entry.folder);
}

export function getFolderDescendantIds(
  rootFolderId: string,
  folders: ReadonlyArray<Pick<NoteFolder, "id" | "parent_id">>
): string[] {
  if (!rootFolderId) return [];
  const parentMap = buildSanitizedParentMap(folders);
  const childrenMap = new Map<string, string[]>();
  for (const folder of folders) {
    const pid = parentMap.get(folder.id) ?? null;
    if (!pid) continue;
    const list = childrenMap.get(pid);
    if (list) {
      list.push(folder.id);
    } else {
      childrenMap.set(pid, [folder.id]);
    }
  }

  const descendants: string[] = [];
  const visited = new Set<string>([rootFolderId]);
  const queue: string[] = [rootFolderId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const children = childrenMap.get(current) ?? [];
    for (const childId of children) {
      if (visited.has(childId)) continue;
      visited.add(childId);
      descendants.push(childId);
      queue.push(childId);
    }
  }
  return descendants;
}

function walkFolderTree(
  folders: ReadonlyArray<NoteFolder>,
  expandedIds: ReadonlySet<string> | null
): FolderTreeNode[] {
  if (folders.length === 0) return [];

  const parentMap = buildSanitizedParentMap(folders);
  const childrenMap = new Map<string | null, NoteFolder[]>();

  for (const folder of folders) {
    const pid = parentMap.get(folder.id) ?? null;
    const bucket = childrenMap.get(pid);
    if (bucket) {
      bucket.push(folder);
    } else {
      childrenMap.set(pid, [folder]);
    }
  }

  for (const [pid, bucket] of childrenMap.entries()) {
    childrenMap.set(pid, sortFoldersPinnedFirst(bucket));
  }

  const result: FolderTreeNode[] = [];
  const visited = new Set<string>();

  const visitList = (
    items: NoteFolder[],
    depth: number,
    parentId: string | null,
    ancestorHasNextSibling: boolean[],
    parentPathNames: string[]
  ) => {
    items.forEach((folder, index) => {
      if (visited.has(folder.id)) return;
      visited.add(folder.id);

      const children = childrenMap.get(folder.id) ?? [];
      const hasChildren = children.length > 0;
      const isExpanded = expandedIds === null ? hasChildren : hasChildren && expandedIds.has(folder.id);
      const isLastSibling = index === items.length - 1;
      const pathNames = [...parentPathNames, folder.name];

      result.push({
        folder,
        depth,
        parentId,
        hasChildren,
        isExpanded,
        isLastSibling,
        ancestorHasNextSibling,
        pathNames,
      });

      if (hasChildren && (expandedIds === null || isExpanded)) {
        visitList(
          children,
          depth + 1,
          folder.id,
          [...ancestorHasNextSibling, !isLastSibling],
          pathNames
        );
      }
    });
  };

  const roots = childrenMap.get(null) ?? [];
  visitList(roots, 0, null, [], []);

  return result;
}

export function buildFolderTreeNodes(
  folders: ReadonlyArray<NoteFolder>,
  expandedIds: ReadonlySet<string>
): FolderTreeNode[] {
  return walkFolderTree(folders, expandedIds);
}

export function flattenFolderTree(folders: ReadonlyArray<NoteFolder>): FolderTreeNode[] {
  return walkFolderTree(folders, null);
}

export function getChildFolders(
  parentId: string | null,
  folders: ReadonlyArray<NoteFolder>
): NoteFolder[] {
  const parentMap = buildSanitizedParentMap(folders);
  const normalizedParent = parentId && parentId.trim() ? parentId.trim() : null;
  return sortFoldersPinnedFirst(
    folders.filter((f) => (parentMap.get(f.id) ?? null) === normalizedParent)
  );
}

export function getFolderDirectItemCounts(
  notes: ReadonlyArray<Note>,
  folders: ReadonlyArray<NoteFolder>
): {
  unfiledNotes: number;
  byFolder: Record<string, { notes: number; subfolders: number; total: number }>;
} {
  const byFolder: Record<string, { notes: number; subfolders: number; total: number }> = {};
  for (const f of folders) {
    byFolder[f.id] = { notes: 0, subfolders: 0, total: 0 };
  }

  const parentMap = buildSanitizedParentMap(folders);
  for (const f of folders) {
    const pid = parentMap.get(f.id) ?? null;
    if (pid && byFolder[pid]) {
      byFolder[pid].subfolders += 1;
      byFolder[pid].total += 1;
    }
  }

  let unfiledNotes = 0;
  for (const note of notes) {
    const resolvedId = resolveNoteFolderId(note, folders);
    if (resolvedId === null) {
      unfiledNotes += 1;
    } else if (byFolder[resolvedId]) {
      byFolder[resolvedId].notes += 1;
      byFolder[resolvedId].total += 1;
    }
  }

  return { unfiledNotes, byFolder };
}
