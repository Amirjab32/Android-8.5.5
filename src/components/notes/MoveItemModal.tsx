import { AnimatePresence, motion } from "framer-motion";
import { Check, Folder, FolderOpen, X } from "lucide-react";
import { NoteFolder } from "@/lib/store";
import {
  canMoveFolderToParent,
  flattenFolderTree,
} from "@/lib/noteFolders";

export type MoveTargetPayload =
  | { type: "note"; id: string; title: string; currentFolderId: string | null }
  | { type: "folder"; id: string; name: string; currentParentId: string | null };

interface MoveItemModalProps {
  target: MoveTargetPayload | null;
  folders: NoteFolder[];
  onClose: () => void;
  onConfirmMoveNote: (noteId: string, folderId: string | null) => void;
  onConfirmMoveFolder: (folderId: string, parentId: string | null) => void;
  isDark: boolean;
  bg: string;
  fg: string;
  fgMuted: string;
  cardBorder: string;
}

export default function MoveItemModal({
  target,
  folders,
  onClose,
  onConfirmMoveNote,
  onConfirmMoveFolder,
  isDark,
  bg,
  fg,
  fgMuted,
  cardBorder,
}: MoveItemModalProps) {
  const treeNodes = flattenFolderTree(folders);
  const hoverBg = isDark ? "hover:bg-white/[0.05]" : "hover:bg-slate-900/[0.04]";
  const activeClass = isDark
    ? "bg-indigo-500/15 text-indigo-300 border-indigo-500/35"
    : "bg-indigo-50 text-indigo-700 border-indigo-200";

  return (
    <AnimatePresence>
      {target && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
          dir="rtl"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 4 }}
            transition={{ duration: 0.15 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border shadow-2xl overflow-hidden flex flex-col max-h-[80vh]"
            style={{ backgroundColor: bg, borderColor: cardBorder }}
          >
            <div
              className="px-4 py-3 border-b flex items-center justify-between gap-2"
              style={{ borderColor: cardBorder }}
            >
              <div className="min-w-0">
                <h3 className="text-sm font-bold truncate" style={{ color: fg }}>
                  {target.type === "note" ? "انتقال یادداشت به پوشه" : "انتقال پوشه"}
                </h3>
                <p className="text-[11px] truncate opacity-75" style={{ color: fgMuted }}>
                  {target.type === "note" ? target.title || "بدون عنوان" : target.name}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className={`p-1.5 rounded-lg ${hoverBg} cursor-pointer shrink-0`}
                style={{ color: fgMuted }}
                title="بستن"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-1">
              {target.type === "note" ? (
                <button
                  type="button"
                  onClick={() => {
                    onConfirmMoveNote(target.id, null);
                    onClose();
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs border transition-colors cursor-pointer ${
                    target.currentFolderId === null
                      ? `${activeClass} font-semibold`
                      : `border-transparent ${hoverBg}`
                  }`}
                  style={target.currentFolderId === null ? undefined : { color: fg }}
                >
                  <span className="flex items-center gap-2 truncate">
                    <FolderOpen className="h-4 w-4 shrink-0 text-indigo-400" strokeWidth={1.75} />
                    <span className="truncate">همه یادداشت‌ها (پیش‌فرض)</span>
                  </span>
                  {target.currentFolderId === null && (
                    <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!canMoveFolderToParent(target.id, null, folders)}
                  onClick={() => {
                    onConfirmMoveFolder(target.id, null);
                    onClose();
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs border transition-colors ${
                    target.currentParentId === null
                      ? `${activeClass} font-semibold cursor-default`
                      : `border-transparent ${hoverBg} cursor-pointer`
                  }`}
                  style={target.currentParentId === null ? undefined : { color: fg }}
                >
                  <span className="flex items-center gap-2 truncate">
                    <FolderOpen className="h-4 w-4 shrink-0 text-indigo-400" strokeWidth={1.75} />
                    <span className="truncate">سطح اول (ریشه پوشه‌ها)</span>
                  </span>
                  {target.currentParentId === null && (
                    <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  )}
                </button>
              )}

              {treeNodes.map((node) => {
                const isSelected =
                  target.type === "note"
                    ? target.currentFolderId === node.folder.id
                    : target.currentParentId === node.folder.id;

                const isDisabled =
                  target.type === "folder" &&
                  !isSelected &&
                  !canMoveFolderToParent(target.id, node.folder.id, folders);

                return (
                  <button
                    key={node.folder.id}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => {
                      if (target.type === "note") {
                        onConfirmMoveNote(target.id, node.folder.id);
                      } else if (canMoveFolderToParent(target.id, node.folder.id, folders)) {
                        onConfirmMoveFolder(target.id, node.folder.id);
                      }
                      onClose();
                    }}
                    style={{
                      paddingRight: `${12 + node.depth * 16}px`,
                      ...(isSelected ? undefined : { color: fg }),
                    }}
                    className={`w-full flex items-center justify-between gap-2 py-2 pl-3 rounded-xl text-xs border transition-colors ${
                      isDisabled
                        ? "opacity-35 cursor-not-allowed border-transparent"
                        : isSelected
                          ? `${activeClass} font-semibold cursor-default`
                          : `border-transparent ${hoverBg} cursor-pointer`
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      {node.hasChildren ? (
                        <FolderOpen className="h-4 w-4 shrink-0 text-indigo-400" strokeWidth={1.75} />
                      ) : (
                        <Folder className="h-4 w-4 shrink-0 text-indigo-400/85" strokeWidth={1.75} />
                      )}
                      <span className="truncate">{node.folder.name}</span>
                    </span>
                    {isSelected && <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />}
                  </button>
                );
              })}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
