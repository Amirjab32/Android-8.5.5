import { useEffect, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Folder,
  FolderOpen,
  FolderPlus,
  Lock,
  MoreHorizontal,
  Pencil,
  Pin,
  X,
} from "lucide-react";
import { NoteFolder } from "@/lib/store";
import {
  ALL_NOTES_FILTER,
  FolderTreeNode,
  NoteFolderFilter,
  canMoveFolderToParent,
  getFolderPathNames,
  getPinnedFolders,
} from "@/lib/noteFolders";
import { toPersianDigits } from "@/lib/shamsi";

export type ExplorerDragItem =
  | { type: "note"; id: string }
  | { type: "folder"; id: string };

export type ExplorerDropTarget =
  | { kind: "root" }
  | { kind: "folder"; id: string; valid: boolean };

interface FolderTreeSidebarProps {
  folders: NoteFolder[];
  treeNodes: FolderTreeNode[];
  activeFilter: NoteFolderFilter;
  totalNotesCount: number;
  directCountsByFolder: Record<string, { notes: number; subfolders: number; total: number }>;
  expandedIds: Set<string>;
  onToggleExpand: (folderId: string) => void;
  onSelectFilter: (filter: NoteFolderFilter) => void;
  onStartCreateFolder: (parentId: string | null, source: "sidebar" | "main") => void;
  isCreatingInSidebar: boolean;
  createParentId: string | null;
  newFolderName: string;
  onNewFolderNameChange: (val: string) => void;
  onConfirmCreateFolder: () => void;
  onCancelCreateFolder: () => void;
  renamingFolderId: string | null;
  renamingFolderName: string;
  onRenamingFolderNameChange: (val: string) => void;
  onConfirmRenameFolder: () => void;
  onCancelRenameFolder: () => void;
  openMenuKey: string | null;
  onOpenFolderMenu: (key: string, folder: NoteFolder, triggerEl: HTMLElement) => void;
  draggedItem: ExplorerDragItem | null;
  dropTarget: ExplorerDropTarget | null;
  onSetDraggedItem: (item: ExplorerDragItem | null) => void;
  onSetDropTarget: (target: ExplorerDropTarget | null) => void;
  onClearDrag: () => void;
  onMoveNoteToFolder: (noteId: string, targetFolderId: string | null) => void;
  onMoveFolder: (folderId: string, targetParentId: string | null) => void;
  isMobileOpen: boolean;
  onCloseMobile: () => void;
  isDesktopOpen?: boolean;
  isDark: boolean;
  fg: string;
  fgMuted: string;
  cardBorder: string;
  inputBg: string;
}

export default function FolderTreeSidebar({
  folders,
  treeNodes,
  activeFilter,
  totalNotesCount,
  directCountsByFolder,
  onToggleExpand,
  onSelectFilter,
  onStartCreateFolder,
  isCreatingInSidebar,
  createParentId,
  newFolderName,
  onNewFolderNameChange,
  onConfirmCreateFolder,
  onCancelCreateFolder,
  renamingFolderId,
  renamingFolderName,
  onRenamingFolderNameChange,
  onConfirmRenameFolder,
  onCancelRenameFolder,
  openMenuKey,
  onOpenFolderMenu,
  draggedItem,
  dropTarget,
  onSetDraggedItem,
  onSetDropTarget,
  onClearDrag,
  onMoveNoteToFolder,
  onMoveFolder,
  isMobileOpen,
  onCloseMobile,
  isDesktopOpen = true,
  isDark,
  fg,
  fgMuted,
  cardBorder,
  inputBg,
}: FolderTreeSidebarProps) {
  const newInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isCreatingInSidebar) {
      requestAnimationFrame(() => newInputRef.current?.focus());
    }
  }, [isCreatingInSidebar, createParentId]);

  useEffect(() => {
    if (renamingFolderId) {
      requestAnimationFrame(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      });
    }
  }, [renamingFolderId]);

  const panelBg = isDark ? "#111114" : "#f8fafc";
  const hoverBgClass = isDark ? "hover:bg-white/[0.05]" : "hover:bg-slate-900/[0.04]";
  const activeItemClass = isDark
    ? "bg-indigo-500/15 text-indigo-300 border-indigo-500/35"
    : "bg-indigo-50 text-indigo-700 border-indigo-200";
  const activeIconClass = isDark ? "text-indigo-300" : "text-indigo-600";

  const folderMap = new Map(folders.map((f) => [f.id, f]));
  const pinnedFolders = getPinnedFolders(folders);

  const renderCreateInput = () => (
    <div
      className="flex items-center gap-1.5 px-2 py-1.5 rounded-xl border border-indigo-500/40 mb-1.5"
      style={{ backgroundColor: inputBg }}
    >
      <FolderPlus className="h-3.5 w-3.5 text-indigo-400 shrink-0" strokeWidth={1.75} />
      <input
        ref={newInputRef}
        type="text"
        value={newFolderName}
        onChange={(e) => onNewFolderNameChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onConfirmCreateFolder();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onCancelCreateFolder();
          }
        }}
        placeholder={
          createParentId
            ? `زیرپوشه در «${folderMap.get(createParentId)?.name || ""}»`
            : "نام پوشه جدید..."
        }
        className="flex-1 min-w-0 bg-transparent outline-none text-xs"
        style={{ color: fg }}
      />
      <button
        type="button"
        onClick={onConfirmCreateFolder}
        className="p-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer shrink-0"
        title="ثبت"
      >
        <Check className="h-3 w-3" strokeWidth={1.75} />
      </button>
      <button
        type="button"
        onClick={onCancelCreateFolder}
        className={`p-1 rounded-lg ${hoverBgClass} cursor-pointer shrink-0`}
        style={{ color: fgMuted }}
        title="انصراف"
      >
        <X className="h-3 w-3" strokeWidth={1.75} />
      </button>
    </div>
  );

  const renderTreeBody = (inDrawer: boolean) => (
    <div className="flex flex-col h-full min-h-0" style={{ backgroundColor: panelBg }}>
      {/* Navigation Pane Header */}
      <div
        className="px-3.5 py-3 border-b shrink-0 flex items-center justify-between gap-2"
        style={{ borderColor: cardBorder }}
      >
        <span className="text-xs font-bold tracking-tight truncate" style={{ color: fg }}>
          مرورگر پوشه‌ها
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onStartCreateFolder(null, "sidebar")}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              isDark
                ? "hover:bg-indigo-500/15 text-indigo-300 border-indigo-500/25 bg-indigo-500/10"
                : "hover:bg-indigo-100 text-indigo-700 border-indigo-200 bg-indigo-50"
            }`}
            title="ایجاد پوشه جدید در ریشه"
          >
            <FolderPlus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span>+ پوشه جدید</span>
          </button>
          {inDrawer && (
            <button
              type="button"
              onClick={onCloseMobile}
              className={`p-1.5 rounded-lg ${hoverBgClass} cursor-pointer`}
              style={{ color: fgMuted }}
              title="بستن منو"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Tree Content */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-1">
        {/* Default Un-deletable Root Folder: All Notes */}
        <button
          type="button"
          onClick={() => onSelectFilter(ALL_NOTES_FILTER)}
          onDragOver={(e) => {
            if (!draggedItem) return;
            if (draggedItem.type === "note") {
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              onSetDropTarget({ kind: "root" });
            } else if (
              draggedItem.type === "folder" &&
              canMoveFolderToParent(draggedItem.id, null, folders)
            ) {
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              onSetDropTarget({ kind: "root" });
            }
          }}
          onDragLeave={() => {
            if (dropTarget?.kind === "root") onSetDropTarget(null);
          }}
          onDrop={(e) => {
            if (!draggedItem) return;
            e.preventDefault();
            e.stopPropagation();
            if (draggedItem.type === "note") {
              onMoveNoteToFolder(draggedItem.id, null);
            } else if (
              draggedItem.type === "folder" &&
              canMoveFolderToParent(draggedItem.id, null, folders)
            ) {
              onMoveFolder(draggedItem.id, null);
            }
            onClearDrag();
          }}
          title="پوشه پیش‌فرض (غیرقابل حذف)"
          className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs transition-colors cursor-pointer border ${
            dropTarget?.kind === "root"
              ? "border-dashed border-indigo-400 bg-indigo-500/15 text-indigo-300 font-semibold"
              : activeFilter === ALL_NOTES_FILTER
                ? `${activeItemClass} font-semibold`
                : `border-transparent ${hoverBgClass}`
          }`}
          style={
            activeFilter === ALL_NOTES_FILTER || dropTarget?.kind === "root"
              ? undefined
              : { color: fg }
          }
        >
          <span className="flex items-center gap-2 min-w-0">
            {activeFilter === ALL_NOTES_FILTER ? (
              <FolderOpen
                className={`h-4 w-4 shrink-0 ${activeIconClass}`}
                strokeWidth={1.75}
              />
            ) : (
              <Folder
                className="h-4 w-4 shrink-0 text-indigo-400/85"
                strokeWidth={1.75}
              />
            )}
            <span className="truncate">همه یادداشت‌ها</span>
          </span>
          <span className="flex items-center gap-1.5 shrink-0">
            <Lock
              className="h-3 w-3 opacity-45"
              style={activeFilter === ALL_NOTES_FILTER ? undefined : { color: fgMuted }}
              strokeWidth={1.75}
            />
            <span
              className="text-[11px] font-mono tabular-nums opacity-75"
              style={activeFilter === ALL_NOTES_FILTER ? undefined : { color: fgMuted }}
            >
              {toPersianDigits(totalNotesCount)}
            </span>
          </span>
        </button>

        {pinnedFolders.length > 0 && (
          <div
            className="pt-1.5 pb-1.5 mb-1 border-b space-y-0.5"
            style={{ borderColor: cardBorder }}
          >
            <div
              className="flex items-center justify-between px-2 py-0.5 text-[10px] font-semibold"
              style={{ color: fgMuted }}
            >
              <span className="inline-flex items-center gap-1">
                <Pin className="h-3 w-3 text-indigo-400" strokeWidth={1.75} />
                <span>پین‌شده‌ها</span>
              </span>
              <span className="font-mono tabular-nums opacity-70">
                {toPersianDigits(pinnedFolders.length)}
              </span>
            </div>
            {pinnedFolders.map((folder) => {
              const isSelected = activeFilter === folder.id;
              const stats = directCountsByFolder[folder.id] || { notes: 0, subfolders: 0, total: 0 };
              const pathNames = getFolderPathNames(folder.id, folders);
              const parentPath = pathNames.length > 1 ? pathNames.slice(0, -1).join(" / ") : "";
              const menuKey = `pinned-folder:${folder.id}`;
              const isMenuOpen = openMenuKey === menuKey;

              return (
                <div
                  key={`pinned-${folder.id}`}
                  onClick={() => onSelectFilter(folder.id)}
                  style={isSelected ? undefined : { color: fg }}
                  title={pathNames.join(" / ")}
                  className={`group flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-xl text-xs transition-colors cursor-pointer border ${
                    isSelected ? `${activeItemClass} font-semibold` : `border-transparent ${hoverBgClass}`
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                    <Pin
                      className={`h-3.5 w-3.5 shrink-0 ${
                        isSelected ? activeIconClass : "text-indigo-400"
                      }`}
                      strokeWidth={1.75}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate leading-tight">{folder.name}</div>
                      {parentPath && (
                        <div
                          className="text-[10px] truncate opacity-65 leading-tight mt-0.5"
                          style={isSelected ? undefined : { color: fgMuted }}
                        >
                          {parentPath}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <span
                      className="text-[11px] font-mono tabular-nums opacity-70"
                      style={isSelected ? undefined : { color: fgMuted }}
                    >
                      {toPersianDigits(stats.total)}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenFolderMenu(menuKey, folder, e.currentTarget);
                      }}
                      className={`p-0.5 rounded-md transition-opacity cursor-pointer ${hoverBgClass} ${
                        isMenuOpen
                          ? "opacity-100"
                          : "opacity-75 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100"
                      }`}
                      style={isSelected ? undefined : { color: fgMuted }}
                      title="عملیات پوشه"
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {isCreatingInSidebar && renderCreateInput()}

        {treeNodes.length > 0 && (
          <div className="space-y-0.5 pt-0.5">
              {treeNodes.map((node) => {
                const { folder, depth, hasChildren, isExpanded } = node;
                const isSelected = activeFilter === folder.id;
                const isRenaming = renamingFolderId === folder.id;
                const menuKey = `tree-folder:${folder.id}`;
                const isMenuOpen = openMenuKey === menuKey;
                const isDraggingThis = draggedItem?.type === "folder" && draggedItem.id === folder.id;
                const isDropHere = dropTarget?.kind === "folder" && dropTarget.id === folder.id;
                const stats = directCountsByFolder[folder.id] || { notes: 0, subfolders: 0, total: 0 };

                if (isRenaming) {
                  return (
                    <div
                      key={folder.id}
                      className="flex items-center gap-1 px-2 py-1.5 rounded-xl border border-indigo-500/40"
                      style={{
                        backgroundColor: inputBg,
                        marginRight: `${depth * 12}px`,
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5 text-indigo-400 shrink-0" strokeWidth={1.75} />
                      <input
                        ref={renameInputRef}
                        type="text"
                        value={renamingFolderName}
                        onChange={(e) => onRenamingFolderNameChange(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            onConfirmRenameFolder();
                          } else if (e.key === "Escape") {
                            e.preventDefault();
                            e.stopPropagation();
                            onCancelRenameFolder();
                          }
                        }}
                        className="flex-1 min-w-0 bg-transparent outline-none text-xs"
                        style={{ color: fg }}
                      />
                      <button
                        type="button"
                        onClick={onConfirmRenameFolder}
                        className="p-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer shrink-0"
                        title="ذخیره"
                      >
                        <Check className="h-3 w-3" strokeWidth={1.75} />
                      </button>
                      <button
                        type="button"
                        onClick={onCancelRenameFolder}
                        className={`p-1 rounded-lg ${hoverBgClass} cursor-pointer shrink-0`}
                        style={{ color: fgMuted }}
                        title="انصراف"
                      >
                        <X className="h-3 w-3" strokeWidth={1.75} />
                      </button>
                    </div>
                  );
                }

                return (
                  <div
                    key={folder.id}
                    draggable
                    onDragStart={(e) => {
                      e.stopPropagation();
                      onSetDraggedItem({ type: "folder", id: folder.id });
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", `folder:${folder.id}`);
                    }}
                    onDragEnd={onClearDrag}
                    onDragOver={(e) => {
                      if (!draggedItem) return;
                      if (draggedItem.type === "note") {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        onSetDropTarget({ kind: "folder", id: folder.id, valid: true });
                      } else if (draggedItem.type === "folder") {
                        if (draggedItem.id === folder.id) return;
                        const valid = canMoveFolderToParent(draggedItem.id, folder.id, folders);
                        if (valid) {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = "move";
                        } else {
                          e.dataTransfer.dropEffect = "none";
                        }
                        onSetDropTarget({ kind: "folder", id: folder.id, valid });
                      }
                    }}
                    onDragLeave={() => {
                      if (dropTarget?.kind === "folder" && dropTarget.id === folder.id) {
                        onSetDropTarget(null);
                      }
                    }}
                    onDrop={(e) => {
                      if (!draggedItem) return;
                      e.preventDefault();
                      e.stopPropagation();
                      if (draggedItem.type === "note") {
                        onMoveNoteToFolder(draggedItem.id, folder.id);
                      } else if (
                        draggedItem.type === "folder" &&
                        canMoveFolderToParent(draggedItem.id, folder.id, folders)
                      ) {
                        onMoveFolder(draggedItem.id, folder.id);
                      }
                      onClearDrag();
                    }}
                    onClick={() => onSelectFilter(folder.id)}
                    style={{
                      paddingRight: `${8 + depth * 14}px`,
                      ...(isSelected || isDropHere ? undefined : { color: fg }),
                    }}
                    className={`group flex items-center justify-between gap-1.5 pl-2 py-1.5 rounded-xl text-xs transition-colors cursor-pointer border ${
                      isDraggingThis ? "opacity-40" : ""
                    } ${
                      isDropHere
                        ? dropTarget.valid
                          ? "border-dashed border-indigo-400 bg-indigo-500/15 text-indigo-300 font-semibold"
                          : "border-dashed border-rose-500/60 bg-rose-500/10 text-rose-400"
                        : isSelected
                          ? `${activeItemClass} font-semibold`
                          : `border-transparent ${hoverBgClass}`
                    }`}
                  >
                    <div className="flex items-center gap-1 min-w-0 flex-1">
                      {hasChildren ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleExpand(folder.id);
                          }}
                          className={`p-0.5 rounded-md ${hoverBgClass} shrink-0 cursor-pointer`}
                          style={isSelected ? undefined : { color: fgMuted }}
                          title={isExpanded ? "بستن زیرپوشه‌ها" : "باز کردن زیرپوشه‌ها"}
                        >
                          {isExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.75} />
                          ) : (
                            <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
                          )}
                        </button>
                      ) : (
                        <span className="w-4 shrink-0" aria-hidden="true" />
                      )}

                      {isSelected || isExpanded ? (
                        <FolderOpen
                          className={`h-4 w-4 shrink-0 ${
                            isSelected ? activeIconClass : "text-indigo-400"
                          }`}
                          strokeWidth={1.75}
                        />
                      ) : (
                        <Folder
                          className="h-4 w-4 shrink-0 text-indigo-400/85"
                          strokeWidth={1.75}
                        />
                      )}

                      <span className="truncate">{folder.name}</span>
                      {folder.is_pinned && (
                        <Pin
                          className="h-3 w-3 text-indigo-400 shrink-0 opacity-85"
                          strokeWidth={1.75}
                        />
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <span
                        className="text-[11px] font-mono tabular-nums opacity-70"
                        style={isSelected ? undefined : { color: fgMuted }}
                      >
                        {toPersianDigits(stats.total)}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenFolderMenu(menuKey, folder, e.currentTarget);
                        }}
                        className={`p-1 rounded-md transition-opacity cursor-pointer ${hoverBgClass} ${
                          isMenuOpen
                            ? "opacity-100"
                            : "opacity-75 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100"
                        }`}
                        style={isSelected ? undefined : { color: fgMuted }}
                        title="عملیات پوشه"
                      >
                        <MoreHorizontal className="h-3.5 w-3.5" strokeWidth={1.75} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Navigation Pane */}
      {isDesktopOpen && (
        <aside
          className="hidden md:flex md:w-64 shrink-0 flex-col h-full min-h-0 overflow-hidden border-l"
          style={{ borderColor: cardBorder }}
        >
          {renderTreeBody(false)}
        </aside>
      )}

      {/* Mobile Drawer Navigation Pane */}
      <AnimatePresence>
        {isMobileOpen && (
          <div className="fixed inset-0 z-50 md:hidden flex" dir="rtl">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={onCloseMobile}
              className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            />
            <motion.aside
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="relative z-10 w-72 max-w-[85vw] h-full flex flex-col border-l shadow-2xl overflow-hidden"
              style={{ borderColor: cardBorder, backgroundColor: panelBg }}
            >
              {renderTreeBody(true)}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
