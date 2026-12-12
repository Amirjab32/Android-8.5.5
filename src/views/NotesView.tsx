import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  ArrowDownUp,
  ArrowRight,
  Bold,
  Calendar,
  CalendarPlus,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  Clock,
  Copy,
  Edit3,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  History,
  Home,
  Keyboard,
  LayoutGrid,
  List,
  ListTodo,
  Lock,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Notebook,
  PanelRight,
  Pencil,
  Pin,
  PinOff,
  Plus,
  ReceiptText,
  RotateCcw,
  Save,
  Scale,
  Search,
  Timer,
  Trash2,
  X,
} from "lucide-react";
import {
  Note,
  NoteFolder,
  NoteLedgerItem,
  NoteSortMode,
  NoteStore,
  NoteType,
  NoteVersion,
} from "@/lib/store";
import { syncManager } from "@/lib/sync";
import { toShamsi, toShamsiShort, toPersianDigits, todayShamsiShort } from "@/lib/shamsi";
import { useThemeStyles } from "@/lib/useThemeStyles";
import { createNoteTimerToken, extractNoteTimers } from "@/lib/noteTimers";
import { scheduleNativeNoteTimer } from "@/lib/notifications";
import {
  ALL_NOTES_FILTER,
  NoteFolderFilter,
  resolveNoteFolderId,
  resolveParentFolderId,
  filterNotesByFolder,
  getFolderDirectItemCounts,
  getTargetFolderIdForNewNote,
  buildDailyShamsiNoteTitle,
  buildFolderTreeNodes,
  flattenFolderTree,
  canMoveFolderToParent,
  getFolderAncestorIds,
  getFolderPathNames,
  getChildFolders,
  sortFoldersPinnedFirst,
} from "@/lib/noteFolders";
import {
  aggregateFolderDebts,
  aggregateFolderLedgers,
  buildLedgerRowsWithBalance,
  computeDebtSummary,
  computeLedgerSummary,
  extractLedgerItemTime,
  formatToman,
  getEffectiveNoteSortMode,
  getRootNotesSortMode,
  normalizeJalaliDatesInTitle,
  normalizeNoteType,
  setRootNotesSortMode,
  sortNotes,
} from "@/lib/noteLedger";
import NoteTimerBadge from "@/components/notes/NoteTimerBadge";
import NoteTimerModal from "@/components/notes/NoteTimerModal";
import FolderTreeSidebar, {
  ExplorerDragItem,
  ExplorerDropTarget,
} from "@/components/notes/FolderTreeSidebar";
import MoveItemModal, { MoveTargetPayload } from "@/components/notes/MoveItemModal";
import NoteLedgerEditor from "@/components/notes/NoteLedgerEditor";
import NoteShortcutsModal from "@/components/notes/NoteShortcutsModal";
import { useNoteShortcuts } from "@/lib/useNoteShortcuts";

interface Props {
  notes: Note[];
  folders: NoteFolder[];
  onAdd: (data: {
    title: string;
    content: string;
    folder: string;
    folder_id?: string | null;
    tags: string[];
    note_type?: NoteType;
    ledger_items?: NoteLedgerItem[];
  }) => Note | void;
  onUpdate: (id: string, data: Partial<Note>) => void;
  onDelete: (id: string) => void;
  onCreateFolder: (name: string, parentId?: string | null) => NoteFolder | null;
  onRenameFolder: (id: string, name: string) => void;
  onMoveFolder: (id: string, parentId: string | null) => void;
  onTogglePinFolder: (id: string) => void;
  onChangeFolderSortMode: (id: string, sortMode: NoteSortMode) => void;
  onDeleteFolder: (id: string) => void;
}

type SaveStatus = "saved" | "typing" | "saving";
type ExplorerViewMode = "list" | "grid";

interface PendingScrollAnchor {
  targetMode: "edit" | "interactive";
  lineIndex: number | null;
  offsetInViewport: number;
  scrollTop: number;
  scrollRatio: number;
}

interface FloatingContextMenu {
  key: string;
  kind: "folder" | "note";
  id: string;
  top: number;
  left: number;
}

const AUTO_SAVE_DELAY_MS = 650;
const UNLOCK_DELAY_MS = 1200;
const ACTIVE_FOLDER_STORAGE_KEY = "focusflow_active_note_folder_id";
const ACTIVE_NOTE_STORAGE_KEY = "focusflow_active_note_id";
const VIEW_MODE_STORAGE_KEY = "focusflow_notes_view_mode";
const DESKTOP_SIDEBAR_STORAGE_KEY = "focusflow_notes_desktop_sidebar";

function getChecklistStats(content: string) {
  const lines = (content || "").split("\n");
  let total = 0;
  let done = 0;
  for (const line of lines) {
    const match = line.match(/^\s*(☐|☑|\[ \]|\[x\]|- \[ \]| - \[x\])/i);
    if (match) {
      total++;
      if (match[1] === "☑" || match[1].toLowerCase().includes("x")) {
        done++;
      }
    }
  }
  return { total, done, hasChecklist: total > 0 };
}

function getContentSnippet(content: string, maxLen: number = 55): string {
  const cleaned = (content || "")
    .replace(/🕒\s*\[[^\]]+\]/g, "")
    .replace(/⏱️\s*\[[^\]]+\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "یادداشت خالی";
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

function formatShamsiTime(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
  return toPersianDigits(
    new Date(timestamp).toLocaleTimeString("fa-IR", {
      hour: "2-digit",
      minute: "2-digit",
    })
  );
}

export default function NotesView({
  notes,
  folders,
  onAdd,
  onUpdate,
  onDelete,
  onCreateFolder,
  onRenameFolder,
  onMoveFolder,
  onTogglePinFolder,
  onChangeFolderSortMode,
  onDeleteFolder,
}: Props) {
  const { isDark, fg, fgMuted, inputBg, bg, sidebarBg } = useThemeStyles();

  // Theme tokens aligned with FocusFlow Blueprint
  const borderHairline = isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.09)";
  const panelBg = isDark ? "#111114" : "#f8fafc";
  const cardSurface = isDark ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.03)";
  const hoverBgClass = isDark ? "hover:bg-white/[0.05]" : "hover:bg-slate-900/[0.04]";
  const activeIndigoChip = isDark
    ? "bg-indigo-500/15 text-indigo-300 border-indigo-500/35"
    : "bg-indigo-50 text-indigo-700 border-indigo-200";
  const activeIndigoText = isDark ? "text-indigo-300" : "text-indigo-700";

  // Explorer navigation & view state
  const [activeFolderFilter, setActiveFolderFilter] = useState<NoteFolderFilter>(() => {
    if (typeof window === "undefined") return ALL_NOTES_FILTER;
    const saved = localStorage.getItem(ACTIVE_FOLDER_STORAGE_KEY);
    if (!saved || saved === ALL_NOTES_FILTER || saved === "__unfiled__") {
      return ALL_NOTES_FILTER;
    }
    return folders.some((f) => f.id === saved) ? saved : ALL_NOTES_FILTER;
  });

  const [viewMode, setViewMode] = useState<ExplorerViewMode>(() => {
    if (typeof window === "undefined") return "list";
    const saved = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    return saved === "grid" ? "grid" : "list";
  });

  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem(ACTIVE_FOLDER_STORAGE_KEY);
      if (saved && saved !== ALL_NOTES_FILTER && saved !== "__unfiled__") {
        getFolderAncestorIds(saved, folders).forEach((id) => initial.add(id));
      }
    }
    return initial;
  });

  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isDesktopSidebarOpen, setIsDesktopSidebarOpen] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    return localStorage.getItem(DESKTOP_SIDEBAR_STORAGE_KEY) !== "false";
  });

  // Folder / Note creation, rename & move state
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [createFolderSource, setCreateFolderSource] = useState<"sidebar" | "main">("main");
  const [createFolderParentId, setCreateFolderParentId] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState("");

  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameFolderSource, setRenameFolderSource] = useState<"sidebar" | "main">("main");
  const [renamingFolderName, setRenamingFolderName] = useState("");
  const [renamingNoteId, setRenamingNoteId] = useState<string | null>(null);
  const [renamingNoteTitle, setRenamingNoteTitle] = useState("");

  const [moveTarget, setMoveTarget] = useState<MoveTargetPayload | null>(null);
  const [contextMenu, setContextMenu] = useState<FloatingContextMenu | null>(null);
  const [isFolderPickerOpen, setIsFolderPickerOpen] = useState(false);

  // Drag-and-drop state
  const [draggedItem, setDraggedItem] = useState<ExplorerDragItem | null>(null);
  const [dropTarget, setDropTarget] = useState<ExplorerDropTarget | null>(null);

  // Sort mode & ledger folder summary state
  const [rootSortMode, setRootSortMode] = useState<NoteSortMode>(() => getRootNotesSortMode());
  const [includeSubfolderLedgers, setIncludeSubfolderLedgers] = useState(true);
  const [isLedgerCreateMenuOpen, setIsLedgerCreateMenuOpen] = useState(false);
  const [isDebtCreateMenuOpen, setIsDebtCreateMenuOpen] = useState(false);

  // Search & active note
  const [searchQuery, setSearchQuery] = useState("");
  const [activeNoteId, setActiveNoteId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const savedNote = localStorage.getItem(ACTIVE_NOTE_STORAGE_KEY);
    if (!savedNote) return null;
    return notes.some((n) => n.id === savedNote) ? savedNote : null;
  });
  const [copySuccess, setCopySuccess] = useState(false);
  const [interactiveMode, setInteractiveMode] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    const savedNote = localStorage.getItem(ACTIVE_NOTE_STORAGE_KEY);
    const target = savedNote ? notes.find((n) => n.id === savedNote) : null;
    return target && normalizeNoteType(target.note_type) === "text"
      ? getChecklistStats(target.content).hasChecklist
      : false;
  });

  // Fullscreen, Timer, History & Shortcuts
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isTimerModalOpen, setIsTimerModalOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [selectedListNoteId, setSelectedListNoteId] = useState<string | null>(null);
  const [shortcutToast, setShortcutToast] = useState<string | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [historyNotice, setHistoryNotice] = useState<string | null>(null);

  const activeNote = notes.find((n) => n.id === activeNoteId) || null;

  // Local draft state for zero-lag typing & sync protection
  const [draftTitle, setDraftTitle] = useState(() =>
    normalizeJalaliDatesInTitle(activeNote?.title ?? "")
  );
  const [draftContent, setDraftContent] = useState(() => activeNote?.content ?? "");
  const [draftNoteType, setDraftNoteType] = useState<NoteType>(
    () => activeNote?.note_type ?? "text"
  );
  const [draftLedgerItems, setDraftLedgerItems] = useState<NoteLedgerItem[]>(
    () => (Array.isArray(activeNote?.ledger_items) ? activeNote.ledger_items : [])
  );
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");

  // Refs
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const editorCanvasRef = useRef<HTMLDivElement>(null);
  const interactiveListRef = useRef<HTMLDivElement>(null);
  const explorerScrollRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const noteRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const mainNewFolderInputRef = useRef<HTMLInputElement>(null);
  const mainRenameFolderInputRef = useRef<HTMLInputElement>(null);
  const mainRenameNoteInputRef = useRef<HTMLInputElement>(null);
  const folderPickerRef = useRef<HTMLDivElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const ledgerCreateMenuRef = useRef<HTMLDivElement>(null);
  const debtCreateMenuRef = useRef<HTMLDivElement>(null);

  const activeNoteIdRef = useRef<string | null>(activeNoteId);
  const loadedNoteIdRef = useRef<string | null>(activeNote?.id ?? null);
  const draftTitleRef = useRef(draftTitle);
  const draftContentRef = useRef(draftContent);
  const draftNoteTypeRef = useRef<NoteType>(draftNoteType);
  const draftLedgerItemsRef = useRef<NoteLedgerItem[]>(draftLedgerItems);
  const isDirtyRef = useRef(false);
  const pendingSelectNewestRef = useRef(false);
  const pendingFocusTargetIdRef = useRef<string | null>(null);
  const prevNoteIdsRef = useRef<string[]>(notes.map((n) => n.id));
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unlockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shouldFollowCaretRef = useRef(false);
  const pendingCaretPosRef = useRef<number | null>(null);
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const selectionRef = useRef<{ start: number; end: number }>({
    start: activeNote?.content.length ?? 0,
    end: activeNote?.content.length ?? 0,
  });
  const timerSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const pendingScrollAnchorRef = useRef<PendingScrollAnchor | null>(null);
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;

  activeNoteIdRef.current = activeNoteId;

  const showShortcutToast = useCallback((message: string) => {
    setShortcutToast(message);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      setShortcutToast(null);
    }, 2100);
  }, []);

  const clearTimers = useCallback(() => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (unlockTimerRef.current) {
      clearTimeout(unlockTimerRef.current);
      unlockTimerRef.current = null;
    }
  }, []);

  const acquireTypingLock = useCallback(() => {
    if (unlockTimerRef.current) {
      clearTimeout(unlockTimerRef.current);
      unlockTimerRef.current = null;
    }
    syncManager.setEditingLock("notes", true);
  }, []);

  const scheduleUnlockLock = useCallback(() => {
    if (unlockTimerRef.current) {
      clearTimeout(unlockTimerRef.current);
    }
    unlockTimerRef.current = setTimeout(() => {
      unlockTimerRef.current = null;
      if (!isDirtyRef.current) {
        syncManager.setEditingLock("notes", false);
      }
    }, UNLOCK_DELAY_MS);
  }, []);

  const flushDraft = useCallback(
    (releaseLockImmediately: boolean = false) => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }

      const targetId = activeNoteIdRef.current;
      if (!isDirtyRef.current || !targetId) {
        if (releaseLockImmediately) {
          if (unlockTimerRef.current) {
            clearTimeout(unlockTimerRef.current);
            unlockTimerRef.current = null;
          }
          syncManager.setEditingLock("notes", false);
        }
        return;
      }

      const titleToSave = draftTitleRef.current;
      const contentToSave = draftContentRef.current;
      const ledgerToSave = draftLedgerItemsRef.current;
      isDirtyRef.current = false;
      setSaveStatus("saving");

      onUpdateRef.current(targetId, {
        title: titleToSave,
        content: contentToSave,
        ledger_items: ledgerToSave,
      });

      setSaveStatus("saved");

      if (releaseLockImmediately) {
        if (unlockTimerRef.current) {
          clearTimeout(unlockTimerRef.current);
          unlockTimerRef.current = null;
        }
        syncManager.setEditingLock("notes", false);
      } else {
        scheduleUnlockLock();
      }
    },
    [scheduleUnlockLock]
  );

  const scheduleAutoSave = useCallback(() => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      flushDraft(false);
    }, AUTO_SAVE_DELAY_MS);
  }, [flushDraft]);

  const updateDraftTitle = useCallback(
    (nextTitle: string) => {
      draftTitleRef.current = nextTitle;
      setDraftTitle(nextTitle);
      isDirtyRef.current = true;
      setSaveStatus("typing");
      acquireTypingLock();
      scheduleAutoSave();
    },
    [acquireTypingLock, scheduleAutoSave]
  );

  const updateDraftContent = useCallback(
    (nextContent: string) => {
      draftContentRef.current = nextContent;
      setDraftContent(nextContent);
      isDirtyRef.current = true;
      setSaveStatus("typing");
      acquireTypingLock();
      scheduleAutoSave();
    },
    [acquireTypingLock, scheduleAutoSave]
  );

  const updateDraftLedgerItems = useCallback(
    (nextItems: NoteLedgerItem[]) => {
      draftLedgerItemsRef.current = nextItems;
      setDraftLedgerItems(nextItems);
      isDirtyRef.current = true;
      setSaveStatus("typing");
      acquireTypingLock();
      scheduleAutoSave();
    },
    [acquireTypingLock, scheduleAutoSave]
  );

  const commitLedgerItemsImmediate = useCallback((nextItems: NoteLedgerItem[]) => {
    const targetId = activeNoteIdRef.current;
    if (!targetId) return;
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    draftLedgerItemsRef.current = nextItems;
    setDraftLedgerItems(nextItems);
    isDirtyRef.current = false;
    setSaveStatus("saving");
    onUpdateRef.current(targetId, {
      title: draftTitleRef.current,
      content: draftContentRef.current,
      ledger_items: nextItems,
    });
    setSaveStatus("saved");
  }, []);

  const handleLedgerInlineEditingLockChange = useCallback(
    (locked: boolean) => {
      if (locked) {
        acquireTypingLock();
      } else if (!isDirtyRef.current) {
        scheduleUnlockLock();
      }
    },
    [acquireTypingLock, scheduleUnlockLock]
  );

  // Measure exact RTL wrapped caret position via hidden mirror
  const measureCharTopInMirror = useCallback(
    (mirror: HTMLDivElement, textarea: HTMLTextAreaElement, charPos: number) => {
      const computed = window.getComputedStyle(textarea);
      mirror.style.width = `${textarea.clientWidth}px`;
      mirror.style.font = computed.font;
      mirror.style.fontWeight = computed.fontWeight;
      mirror.style.lineHeight = computed.lineHeight;
      mirror.style.letterSpacing = computed.letterSpacing;
      mirror.style.wordSpacing = computed.wordSpacing;
      mirror.style.paddingTop = computed.paddingTop;
      mirror.style.paddingRight = computed.paddingRight;
      mirror.style.paddingBottom = computed.paddingBottom;
      mirror.style.paddingLeft = computed.paddingLeft;
      mirror.style.direction = computed.direction;
      mirror.style.boxSizing = computed.boxSizing;

      const value = textarea.value;
      const clampedPos = Math.max(0, Math.min(value.length, charPos));
      const beforeText = value.substring(0, clampedPos);
      const afterText = value.substring(clampedPos);

      const marker = document.createElement("span");
      marker.setAttribute("data-caret", "true");
      marker.textContent = "\u200b";

      mirror.replaceChildren(
        document.createTextNode(beforeText),
        marker,
        document.createTextNode(afterText.length > 0 ? afterText : " ")
      );

      const mirrorRect = mirror.getBoundingClientRect();
      const markerRect = marker.getBoundingClientRect();
      const lineHeight = parseFloat(computed.lineHeight) || 24;
      const result = {
        top: markerRect.top - mirrorRect.top,
        height: markerRect.height || lineHeight,
      };

      mirror.replaceChildren();
      return result;
    },
    []
  );

  const resizeTextarea = useCallback(() => {
    const textarea = textareaRef.current;
    const container = editorCanvasRef.current;
    if (!textarea) return;

    const prevScrollTop = container ? container.scrollTop : 0;
    const minHeight = isFullscreen ? 380 : 280;
    const prevHeight = textarea.offsetHeight;
    const wrapper = textarea.parentElement;

    if (wrapper && prevHeight > minHeight) {
      wrapper.style.minHeight = `${prevHeight}px`;
    }

    textarea.style.height = `${minHeight}px`;
    const nextHeight = Math.max(textarea.scrollHeight, minHeight);
    textarea.style.height = `${nextHeight}px`;

    if (wrapper) {
      wrapper.style.minHeight = "";
    }

    if (!pendingScrollAnchorRef.current && container && container.scrollTop !== prevScrollTop) {
      container.scrollTop = prevScrollTop;
    }
  }, [isFullscreen]);

  const scrollCursorIntoView = useCallback(
    (targetPos?: number) => {
      const textarea = textareaRef.current;
      const mirror = mirrorRef.current;
      const container = editorCanvasRef.current;
      if (!textarea || !container) return;

      const pos =
        targetPos !== undefined ? targetPos : (textarea.selectionStart ?? textarea.value.length);
      const computed = window.getComputedStyle(textarea);
      const lineHeight = parseFloat(computed.lineHeight) || 24;

      let caretTopOffset = 0;
      let caretHeight = lineHeight;

      if (mirror) {
        const measured = measureCharTopInMirror(mirror, textarea, pos);
        caretTopOffset = measured.top;
        caretHeight = measured.height;
      } else {
        const textBefore = textarea.value.substring(0, pos);
        const lineCount = textBefore.split("\n").length;
        caretTopOffset = Math.max(0, (lineCount - 1) * lineHeight);
      }

      const textareaRect = textarea.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      const caretTopInContainer = textareaRect.top - containerRect.top + caretTopOffset;
      const caretBottomInContainer = caretTopInContainer + caretHeight;

      let effectiveVisibleHeight = container.clientHeight;
      if (typeof window !== "undefined" && window.visualViewport) {
        const vvBottom = window.visualViewport.offsetTop + window.visualViewport.height;
        const visibleBelowContainerTop = vvBottom - containerRect.top;
        if (visibleBelowContainerTop > 60 && visibleBelowContainerTop < effectiveVisibleHeight) {
          effectiveVisibleHeight = visibleBelowContainerTop;
        }
      }

      const bottomMargin = 28;
      const topMargin = 16;

      if (caretBottomInContainer > effectiveVisibleHeight - bottomMargin) {
        container.scrollTop += caretBottomInContainer - (effectiveVisibleHeight - bottomMargin);
      } else if (caretTopInContainer < topMargin) {
        container.scrollTop = Math.max(0, container.scrollTop + (caretTopInContainer - topMargin));
      }
    },
    [measureCharTopInMirror]
  );

  // Sync textarea resize & scroll anchor on edit mode entry
  useLayoutEffect(() => {
    if (interactiveMode || !activeNote) return;

    resizeTextarea();

    const anchor = pendingScrollAnchorRef.current;
    if (anchor && anchor.targetMode === "edit") {
      pendingScrollAnchorRef.current = null;
      shouldFollowCaretRef.current = false;

      const container = editorCanvasRef.current;
      const textarea = textareaRef.current;
      const mirror = mirrorRef.current;

      if (container) {
        const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
        if (anchor.scrollTop <= 1) {
          container.scrollTop = 0;
        } else if (textarea && mirror && anchor.lineIndex !== null) {
          const lines = textarea.value.split("\n");
          const clampedIdx = Math.min(Math.max(0, anchor.lineIndex), Math.max(0, lines.length - 1));
          let charIndex = 0;
          for (let i = 0; i < clampedIdx; i++) {
            charIndex += lines[i].length + 1;
          }

          const { top: lineTopInTextarea } = measureCharTopInMirror(mirror, textarea, charIndex);
          const textareaRect = textarea.getBoundingClientRect();
          const containerRect = container.getBoundingClientRect();
          const textareaTopInScrollContent = container.scrollTop + (textareaRect.top - containerRect.top);
          const targetScrollTop = textareaTopInScrollContent + lineTopInTextarea - anchor.offsetInViewport;

          container.scrollTop = Math.max(0, Math.min(maxScroll, Math.round(targetScrollTop)));
        } else {
          const fallbackScrollTop =
            maxScroll > 0 && anchor.scrollRatio > 0
              ? anchor.scrollRatio * maxScroll
              : anchor.scrollTop;
          container.scrollTop = Math.max(0, Math.min(maxScroll, Math.round(fallbackScrollTop)));
        }
      }
    }

    if (pendingFocusTargetIdRef.current && activeNote?.id === pendingFocusTargetIdRef.current) {
      pendingFocusTargetIdRef.current = null;
      const textarea = textareaRef.current;
      if (textarea) {
        textarea.focus({ preventScroll: true });
        textarea.setSelectionRange(0, 0);
        selectionRef.current = { start: 0, end: 0 };
      }
    } else if (pendingSelectionRef.current !== null) {
      const { start, end } = pendingSelectionRef.current;
      pendingSelectionRef.current = null;
      pendingCaretPosRef.current = null;
      const textarea = textareaRef.current;
      if (textarea) {
        textarea.focus({ preventScroll: true });
        textarea.setSelectionRange(start, end);
        selectionRef.current = { start, end };
        scrollCursorIntoView(end);
      }
    } else if (pendingCaretPosRef.current !== null) {
      const targetPos = pendingCaretPosRef.current;
      pendingCaretPosRef.current = null;
      const textarea = textareaRef.current;
      if (textarea) {
        textarea.focus({ preventScroll: true });
        textarea.setSelectionRange(targetPos, targetPos);
        selectionRef.current = { start: targetPos, end: targetPos };
        scrollCursorIntoView(targetPos);
      }
    } else if (shouldFollowCaretRef.current) {
      shouldFollowCaretRef.current = false;
      scrollCursorIntoView();
    }
  }, [
    draftContent,
    activeNote?.id,
    activeNote?.is_bold,
    interactiveMode,
    isFullscreen,
    resizeTextarea,
    measureCharTopInMirror,
    scrollCursorIntoView,
  ]);

  useLayoutEffect(() => {
    if (!interactiveMode || !activeNote) return;

    const anchor = pendingScrollAnchorRef.current;
    if (!anchor || anchor.targetMode !== "interactive") return;
    pendingScrollAnchorRef.current = null;

    const container = editorCanvasRef.current;
    if (!container) return;

    const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
    if (anchor.scrollTop <= 1) {
      container.scrollTop = 0;
      return;
    }

    const listEl = interactiveListRef.current;
    if (listEl && anchor.lineIndex !== null) {
      const targetLineEl = listEl.querySelector<HTMLElement>(`[data-line-index="${anchor.lineIndex}"]`);
      if (targetLineEl) {
        const elRect = targetLineEl.getBoundingClientRect();
        const containerRect = container.getBoundingClientRect();
        const delta = elRect.top - containerRect.top - anchor.offsetInViewport;
        const targetScrollTop = container.scrollTop + delta;
        container.scrollTop = Math.max(0, Math.min(maxScroll, Math.round(targetScrollTop)));
        return;
      }
    }

    const fallbackScrollTop =
      maxScroll > 0 && anchor.scrollRatio > 0
        ? anchor.scrollRatio * maxScroll
        : anchor.scrollTop;
    container.scrollTop = Math.max(0, Math.min(maxScroll, Math.round(fallbackScrollTop)));
  }, [interactiveMode, activeNote?.id]);

  // Recalculate textarea height on window/visualViewport resize
  useEffect(() => {
    const handleViewportChange = () => {
      if (!interactiveMode && activeNote) {
        resizeTextarea();
        if (document.activeElement === textareaRef.current) {
          requestAnimationFrame(() => scrollCursorIntoView());
        }
      }
    };

    window.addEventListener("resize", handleViewportChange);
    const vv = window.visualViewport;
    vv?.addEventListener("resize", handleViewportChange);

    return () => {
      window.removeEventListener("resize", handleViewportChange);
      vv?.removeEventListener("resize", handleViewportChange);
    };
  }, [interactiveMode, activeNote, resizeTextarea, scrollCursorIntoView]);

  // Sync draft with incoming activeNote changes ONLY when not dirty
  useEffect(() => {
    if (!activeNote) {
      loadedNoteIdRef.current = null;
      draftTitleRef.current = "";
      draftContentRef.current = "";
      draftNoteTypeRef.current = "text";
      draftLedgerItemsRef.current = [];
      setDraftTitle("");
      setDraftContent("");
      setDraftNoteType("text");
      setDraftLedgerItems([]);
      isDirtyRef.current = false;
      setSaveStatus("saved");
      return;
    }

    const incomingType: NoteType = normalizeNoteType(activeNote.note_type);
    const incomingLedger: NoteLedgerItem[] = Array.isArray(activeNote.ledger_items)
      ? activeNote.ledger_items
      : [];

    const switchedNote = loadedNoteIdRef.current !== activeNote.id;
    const normalizedIncomingTitle = normalizeJalaliDatesInTitle(activeNote.title);
    if (switchedNote) {
      loadedNoteIdRef.current = activeNote.id;
      draftTitleRef.current = normalizedIncomingTitle;
      draftContentRef.current = activeNote.content;
      draftNoteTypeRef.current = incomingType;
      draftLedgerItemsRef.current = incomingLedger;
      selectionRef.current = {
        start: activeNote.content.length,
        end: activeNote.content.length,
      };
      timerSelectionRef.current = null;
      setIsTimerModalOpen(false);
      setDraftTitle(normalizedIncomingTitle);
      setDraftContent(activeNote.content);
      setDraftNoteType(incomingType);
      setDraftLedgerItems(incomingLedger);
      isDirtyRef.current = false;
      setSaveStatus("saved");
    } else if (!isDirtyRef.current) {
      if (draftTitleRef.current !== normalizedIncomingTitle) {
        draftTitleRef.current = normalizedIncomingTitle;
        setDraftTitle(normalizedIncomingTitle);
      }
      if (draftContentRef.current !== activeNote.content) {
        draftContentRef.current = activeNote.content;
        setDraftContent(activeNote.content);
      }
      if (draftNoteTypeRef.current !== incomingType) {
        draftNoteTypeRef.current = incomingType;
        setDraftNoteType(incomingType);
      }
      if (JSON.stringify(draftLedgerItemsRef.current) !== JSON.stringify(incomingLedger)) {
        draftLedgerItemsRef.current = incomingLedger;
        setDraftLedgerItems(incomingLedger);
      }
    }
  }, [activeNote]);

  // Persist folder filter, view mode, and validate deleted active folder
  useEffect(() => {
    if (
      activeFolderFilter !== ALL_NOTES_FILTER &&
      !folders.some((f) => f.id === activeFolderFilter)
    ) {
      setActiveFolderFilter(ALL_NOTES_FILTER);
    }
  }, [folders, activeFolderFilter]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem(ACTIVE_FOLDER_STORAGE_KEY, activeFolderFilter);
    }
  }, [activeFolderFilter]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem(VIEW_MODE_STORAGE_KEY, viewMode);
    }
  }, [viewMode]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem(
        DESKTOP_SIDEBAR_STORAGE_KEY,
        isDesktopSidebarOpen ? "true" : "false"
      );
    }
  }, [isDesktopSidebarOpen]);

  // Focus inline inputs
  useEffect(() => {
    if (isCreatingFolder && createFolderSource === "main") {
      requestAnimationFrame(() => mainNewFolderInputRef.current?.focus());
    }
  }, [isCreatingFolder, createFolderSource, createFolderParentId]);

  useEffect(() => {
    if (renamingFolderId && renameFolderSource === "main" && !activeNote) {
      requestAnimationFrame(() => {
        mainRenameFolderInputRef.current?.focus();
        mainRenameFolderInputRef.current?.select();
      });
    }
  }, [renamingFolderId, renameFolderSource, activeNote]);

  useEffect(() => {
    if (renamingNoteId) {
      requestAnimationFrame(() => {
        mainRenameNoteInputRef.current?.focus();
        mainRenameNoteInputRef.current?.select();
      });
    }
  }, [renamingNoteId]);

  // Close popovers on outside click / scroll
  useEffect(() => {
    setIsFolderPickerOpen(false);
    setContextMenu(null);
  }, [activeNoteId, activeFolderFilter]);

  useEffect(() => {
    if (!isFolderPickerOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (folderPickerRef.current && !folderPickerRef.current.contains(e.target as Node)) {
        setIsFolderPickerOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [isFolderPickerOpen]);

  useEffect(() => {
    if (!contextMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target as Node)) {
        setContextMenu(null);
      }
    };
    const handleScrollClose = () => setContextMenu(null);
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("resize", handleScrollClose);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("resize", handleScrollClose);
    };
  }, [contextMenu]);

  // Handle newly added note auto-selection & active note deletion cleanup
  useEffect(() => {
    const prevIds = prevNoteIdsRef.current;
    const currentIds = notes.map((n) => n.id);
    prevNoteIdsRef.current = currentIds;

    if (pendingSelectNewestRef.current) {
      const newlyAdded = notes.find((n) => !prevIds.includes(n.id)) || notes[0];
      if (newlyAdded) {
        pendingSelectNewestRef.current = false;
        pendingScrollAnchorRef.current = null;
        pendingFocusTargetIdRef.current = newlyAdded.id;
        setActiveNoteId(newlyAdded.id);
        setInteractiveMode(false);
        return;
      }
    }

    if (activeNoteId !== null && !notes.some((n) => n.id === activeNoteId)) {
      isDirtyRef.current = false;
      pendingScrollAnchorRef.current = null;
      clearTimers();
      syncManager.setEditingLock("notes", false);
      setActiveNoteId(null);
      setInteractiveMode(false);
      setIsFullscreen(false);
      if (typeof window !== "undefined") {
        localStorage.removeItem(ACTIVE_NOTE_STORAGE_KEY);
      }
    }
  }, [notes, activeNoteId, clearTimers]);

  useEffect(() => {
    if (!isLedgerCreateMenuOpen && !isDebtCreateMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        isLedgerCreateMenuOpen &&
        ledgerCreateMenuRef.current &&
        !ledgerCreateMenuRef.current.contains(e.target as Node)
      ) {
        setIsLedgerCreateMenuOpen(false);
      }
      if (
        isDebtCreateMenuOpen &&
        debtCreateMenuRef.current &&
        !debtCreateMenuRef.current.contains(e.target as Node)
      ) {
        setIsDebtCreateMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [isLedgerCreateMenuOpen, isDebtCreateMenuOpen]);

  // Persist activeNoteId & initialize checklist mode
  useEffect(() => {
    if (typeof window !== "undefined") {
      if (activeNoteId) {
        localStorage.setItem(ACTIVE_NOTE_STORAGE_KEY, activeNoteId);
      } else {
        localStorage.removeItem(ACTIVE_NOTE_STORAGE_KEY);
      }
    }
    if (activeNoteId) {
      const note = notes.find((n) => n.id === activeNoteId);
      if (
        note &&
        normalizeNoteType(note.note_type) === "text" &&
        getChecklistStats(note.content).hasChecklist
      ) {
        setInteractiveMode(true);
        return;
      }
    }
    setInteractiveMode(false);
  }, [activeNoteId]);

  // Flush pending draft on visibility change / unload / unmount
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushDraft(true);
      }
    };
    const handleBeforeUnload = () => {
      flushDraft(true);
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("beforeunload", handleBeforeUnload);
    window.addEventListener("pagehide", handleBeforeUnload);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      window.removeEventListener("pagehide", handleBeforeUnload);
      flushDraft(true);
      clearTimers();
      syncManager.setEditingLock("notes", false);
    };
  }, [flushDraft, clearTimers]);

  // Cleanup toast timer on unmount
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const checklistStats = activeNote
    ? getChecklistStats(draftContent)
    : { total: 0, done: 0, hasChecklist: false };

  const switchInteractiveMode = useCallback(
    (nextInteractive: boolean) => {
      if (nextInteractive === interactiveMode) {
        flushDraft(true);
        return;
      }

      const container = editorCanvasRef.current;

      if (!nextInteractive) {
        if (container) {
          const containerRect = container.getBoundingClientRect();
          const scrollTop = container.scrollTop;
          const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
          const scrollRatio = maxScroll > 0 ? scrollTop / maxScroll : 0;

          let lineIndex: number | null = null;
          let offsetInViewport = 0;

          const listEl = interactiveListRef.current;
          if (listEl) {
            const lineEls = listEl.querySelectorAll<HTMLElement>("[data-line-index]");
            for (let i = 0; i < lineEls.length; i++) {
              const el = lineEls[i];
              const rect = el.getBoundingClientRect();
              if (rect.bottom >= containerRect.top) {
                const parsed = Number(el.dataset.lineIndex);
                if (!Number.isNaN(parsed)) {
                  lineIndex = parsed;
                  offsetInViewport = rect.top - containerRect.top;
                }
                break;
              }
            }
          }

          pendingScrollAnchorRef.current = {
            targetMode: "edit",
            lineIndex,
            offsetInViewport,
            scrollTop,
            scrollRatio,
          };
        }

        flushDraft(true);
        setInteractiveMode(false);
      } else {
        const textarea = textareaRef.current;
        const mirror = mirrorRef.current;

        if (container) {
          const containerRect = container.getBoundingClientRect();
          const scrollTop = container.scrollTop;
          const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
          const scrollRatio = maxScroll > 0 ? scrollTop / maxScroll : 0;

          let lineIndex: number | null = null;
          let offsetInViewport = 0;

          if (textarea && mirror) {
            const textareaRect = textarea.getBoundingClientRect();
            const targetYInTextarea = containerRect.top - textareaRect.top;
            const lines = textarea.value.split("\n");

            if (lines.length > 0) {
              const lineStartOffsets: number[] = new Array(lines.length);
              let acc = 0;
              for (let i = 0; i < lines.length; i++) {
                lineStartOffsets[i] = acc;
                acc += lines[i].length + 1;
              }

              if (targetYInTextarea <= 0) {
                const firstPos = measureCharTopInMirror(mirror, textarea, 0);
                lineIndex = 0;
                offsetInViewport = textareaRect.top + firstPos.top - containerRect.top;
              } else {
                let low = 0;
                let high = lines.length - 1;
                let bestIdx = 0;
                let bestTop = 0;

                while (low <= high) {
                  const mid = (low + high) >> 1;
                  const measured = measureCharTopInMirror(mirror, textarea, lineStartOffsets[mid]);
                  if (measured.top <= targetYInTextarea) {
                    bestIdx = mid;
                    bestTop = measured.top;
                    low = mid + 1;
                  } else {
                    high = mid - 1;
                  }
                }

                lineIndex = bestIdx;
                offsetInViewport = textareaRect.top + bestTop - containerRect.top;
              }
            }
          }

          pendingScrollAnchorRef.current = {
            targetMode: "interactive",
            lineIndex,
            offsetInViewport,
            scrollTop,
            scrollRatio,
          };
        }

        flushDraft(true);
        setInteractiveMode(true);
      }
    },
    [interactiveMode, flushDraft, measureCharTopInMirror]
  );

  // Navigation helpers
  const selectNote = (note: Note) => {
    if (note.id === activeNoteId) return;
    pendingScrollAnchorRef.current = null;
    flushDraft(true);
    setSelectedListNoteId(null);
    setContextMenu(null);
    setIsLedgerCreateMenuOpen(false);
    setIsDebtCreateMenuOpen(false);
    setRenamingFolderId(null);
    setRenamingNoteId(null);
    setActiveNoteId(note.id);
    setInteractiveMode(
      normalizeNoteType(note.note_type) === "text" && getChecklistStats(note.content).hasChecklist
    );
  };

  const handleBackToFolder = () => {
    flushDraft(true);
    pendingScrollAnchorRef.current = null;
    setIsFullscreen(false);
    setInteractiveMode(false);
    setActiveNoteId(null);
  };

  const handleSelectFolder = (nextFilter: NoteFolderFilter) => {
    flushDraft(true);
    setActiveFolderFilter(nextFilter);
    setSelectedListNoteId(null);
    setContextMenu(null);
    setIsCreatingFolder(false);
    setCreateFolderParentId(null);
    setNewFolderName("");
    setRenamingFolderId(null);
    setRenamingFolderName("");
    setRenamingNoteId(null);
    setRenamingNoteTitle("");
    pendingScrollAnchorRef.current = null;
    setActiveNoteId(null);
    setInteractiveMode(false);
    setIsFullscreen(false);
    setIsMobileSidebarOpen(false);

    if (nextFilter !== ALL_NOTES_FILTER) {
      const ancestors = getFolderAncestorIds(nextFilter, folders);
      if (ancestors.length > 0) {
        setExpandedFolderIds((prev) => {
          const next = new Set(prev);
          ancestors.forEach((id) => next.add(id));
          return next;
        });
      }
    }
  };

  const toggleExpandFolder = (folderId: string) => {
    setExpandedFolderIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) {
        next.delete(folderId);
      } else {
        next.add(folderId);
      }
      return next;
    });
  };

  // Textarea helpers
  const syncSelectionFromTextarea = useCallback(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const maxLen = textarea.value.length;
    const start = Math.max(0, Math.min(maxLen, textarea.selectionStart ?? maxLen));
    const end = Math.max(start, Math.min(maxLen, textarea.selectionEnd ?? start));
    selectionRef.current = { start, end };
  }, []);

  const insertTextAtCursor = useCallback(
    (token: string, overrideSelection?: { start: number; end: number }) => {
      if (!activeNote) return;

      const currentContent = draftContentRef.current;
      const maxLen = currentContent.length;
      const textarea = textareaRef.current;

      let rawStart = selectionRef.current.start;
      let rawEnd = selectionRef.current.end;

      if (overrideSelection) {
        rawStart = overrideSelection.start;
        rawEnd = overrideSelection.end;
      } else if (textarea && !interactiveMode && document.activeElement === textarea) {
        rawStart = textarea.selectionStart ?? rawStart;
        rawEnd = textarea.selectionEnd ?? rawEnd;
      }

      const start = Math.max(0, Math.min(maxLen, rawStart));
      const end = Math.max(start, Math.min(maxLen, rawEnd));

      const before = currentContent.slice(0, start);
      const after = currentContent.slice(end);

      const needsSpaceBefore = before.length > 0 && !/\s$/.test(before) && !/^\s/.test(token);
      const needsSpaceAfter = after.length > 0 && !/^\s/.test(after) && !/\s$/.test(token);

      const formattedInsert = `${needsSpaceBefore ? " " : ""}${token}${needsSpaceAfter ? " " : ""}`;
      const newContent = before + formattedInsert + after;
      const newCaretPos = before.length + (needsSpaceBefore ? 1 : 0) + token.length;

      selectionRef.current = { start: newCaretPos, end: newCaretPos };

      if (interactiveMode) {
        pendingCaretPosRef.current = newCaretPos;
        setInteractiveMode(false);
      }

      updateDraftContent(newContent);

      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (ta) {
          ta.focus({ preventScroll: true });
          ta.setSelectionRange(newCaretPos, newCaretPos);
          selectionRef.current = { start: newCaretPos, end: newCaretPos };
          scrollCursorIntoView(newCaretPos);
        }
      });
    },
    [activeNote, interactiveMode, scrollCursorIntoView, updateDraftContent]
  );

  const insertChecklistAtCursor = (textToInsert: string) => {
    if (!activeNote) return;
    if (interactiveMode) {
      setInteractiveMode(false);
    }

    const textarea = textareaRef.current;
    const currentContent = draftContentRef.current;
    if (!textarea) {
      const appended = currentContent ? `${currentContent}\n${textToInsert}` : textToInsert;
      updateDraftContent(appended);
      return;
    }

    const start = textarea.selectionStart ?? currentContent.length;
    const end = textarea.selectionEnd ?? currentContent.length;
    const before = currentContent.substring(0, start);
    const after = currentContent.substring(end);

    const needsNewlineBefore = start > 0 && before[before.length - 1] !== "\n";
    const formattedInsert = (needsNewlineBefore ? "\n" : "") + textToInsert;

    const newContent = before + formattedInsert + after;
    const newPos = start + formattedInsert.length;

    pendingCaretPosRef.current = newPos;
    selectionRef.current = { start: newPos, end: newPos };
    updateDraftContent(newContent);
  };

  const handleInsertTimestamp = () => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const timeStr = toPersianDigits(`${pad(now.getHours())}:${pad(now.getMinutes())}`);
    const dateStr = todayShamsiShort();
    const stamp = `🕒 [${dateStr} | ${timeStr}]`;
    insertTextAtCursor(stamp);
  };

  const handleOpenTimerModal = () => {
    if (!activeNote) return;
    const textarea = textareaRef.current;
    const maxLen = draftContentRef.current.length;
    let start = selectionRef.current.start;
    let end = selectionRef.current.end;

    if (textarea && !interactiveMode && document.activeElement === textarea) {
      start = textarea.selectionStart ?? start;
      end = textarea.selectionEnd ?? end;
    }

    start = Math.max(0, Math.min(maxLen, start));
    end = Math.max(start, Math.min(maxLen, end));
    timerSelectionRef.current = { start, end };
    setIsTimerModalOpen(true);
  };

  const handleConfirmNoteTimer = ({
    days,
    hours,
    minutes,
  }: {
    days: number;
    hours: number;
    minutes: number;
  }) => {
    if (!activeNote) return;
    const created = createNoteTimerToken({ days, hours, minutes });
    const savedSelection = timerSelectionRef.current ?? undefined;
    timerSelectionRef.current = null;
    setIsTimerModalOpen(false);

    insertTextAtCursor(created.token, savedSelection);

    void scheduleNativeNoteTimer({
      id: created.id,
      targetMs: created.targetMs,
      days: created.days,
      hours: created.hours,
      minutes: created.minutes,
      noteId: activeNote.id,
      noteTitle: draftTitleRef.current || activeNote.title,
    });
  };

  const handleInsertChecklist = () => {
    insertChecklistAtCursor("☐ ");
  };

  const applyTextareaEdit = useCallback(
    (
      nextText: string,
      nextStart: number,
      nextEnd: number,
      options?: { followCaret?: boolean }
    ) => {
      pendingSelectionRef.current = { start: nextStart, end: nextEnd };
      selectionRef.current = { start: nextStart, end: nextEnd };
      shouldFollowCaretRef.current = Boolean(options?.followCaret);
      updateDraftContent(nextText);

      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (ta) {
          ta.focus({ preventScroll: true });
          ta.setSelectionRange(nextStart, nextEnd);
          selectionRef.current = { start: nextStart, end: nextEnd };
          if (options?.followCaret) {
            scrollCursorIntoView(nextEnd);
          }
        }
      });
    },
    [scrollCursorIntoView, updateDraftContent]
  );

  const toggleChecklistLine = (lineIndex: number) => {
    if (!activeNote) return;
    const lines = draftContentRef.current.split("\n");
    if (lineIndex < 0 || lineIndex >= lines.length) return;

    const line = lines[lineIndex];
    const match = line.match(/^(\s*)(☐|☑|\[ \]|\[x\]|- \[ \]| - \[x\])\s*(.*)$/i);
    if (!match) return;

    const indent = match[1];
    const marker = match[2];
    const rest = match[3];

    const isChecked = marker === "☑" || marker.toLowerCase().includes("x");
    const newMarker = isChecked ? "☐" : "☑";
    lines[lineIndex] = `${indent}${newMarker} ${rest}`;

    const nextContent = lines.join("\n");
    draftContentRef.current = nextContent;
    setDraftContent(nextContent);
    isDirtyRef.current = false;
    onUpdate(activeNote.id, { title: draftTitleRef.current, content: nextContent });
    setSaveStatus("saved");
  };

  // Markdown & Badges renderers
  const renderInlineMarkdown = (segment: string, keyPrefix: string) => {
    const tokenRegex = /(\*\*[^*\n]+?\*\*|\*[^*\n]+?\*|`[^`\n]+?`)/g;
    const nodes: React.ReactNode[] = [];
    let lastIdx = 0;
    let tokMatch: RegExpExecArray | null;
    let tokCount = 0;

    while ((tokMatch = tokenRegex.exec(segment)) !== null) {
      if (tokMatch.index > lastIdx) {
        nodes.push(segment.slice(lastIdx, tokMatch.index));
      }
      const token = tokMatch[0];
      if (token.startsWith("**") && token.endsWith("**")) {
        nodes.push(
          <strong key={`${keyPrefix}-b-${tokCount}`} className="font-extrabold" style={{ color: fg }}>
            {token.slice(2, -2)}
          </strong>
        );
      } else if (
        token.startsWith("*") &&
        token.endsWith("*") &&
        !token.startsWith("**") &&
        token.length > 2
      ) {
        nodes.push(
          <em key={`${keyPrefix}-i-${tokCount}`} className="italic">
            {token.slice(1, -1)}
          </em>
        );
      } else if (token.startsWith("`") && token.endsWith("`")) {
        nodes.push(
          <code
            key={`${keyPrefix}-c-${tokCount}`}
            dir="ltr"
            className="inline-block px-1.5 py-0.5 mx-0.5 rounded bg-amber-500/10 border border-amber-500/20 text-amber-400 font-mono text-[12px] align-baseline"
          >
            {token.slice(1, -1)}
          </code>
        );
      }
      tokCount += 1;
      lastIdx = tokenRegex.lastIndex;
    }

    if (lastIdx < segment.length) {
      nodes.push(segment.slice(lastIdx));
    }
    return nodes.length > 0 ? nodes : segment;
  };

  const renderLineWithBadges = (text: string) => {
    const timestampRegex =
      /(?:🕒\s*)?\[\s*([۰-۹\d]{4}\/[۰-۹\d]{1,2}\/[۰-۹\d]{1,2})\s*[\|\-،]\s*([۰-۹\d]{1,2}:[۰-۹\d]{1,2}(?:\s*(?:صبح|عصر|ق\.ظ|ب\.ظ))?)\s*\]/g;

    type LineTokenMatch =
      | {
          kind: "timestamp";
          index: number;
          length: number;
          datePart: string;
          timePart: string;
        }
      | {
          kind: "timer";
          index: number;
          length: number;
          timer: ReturnType<typeof extractNoteTimers>[number];
        };

    const tokens: LineTokenMatch[] = [];
    let tsMatch: RegExpExecArray | null;
    while ((tsMatch = timestampRegex.exec(text)) !== null) {
      tokens.push({
        kind: "timestamp",
        index: tsMatch.index,
        length: tsMatch[0].length,
        datePart: tsMatch[1],
        timePart: tsMatch[2],
      });
    }

    const timerMatches = extractNoteTimers(text);
    for (const tm of timerMatches) {
      tokens.push({
        kind: "timer",
        index: tm.index,
        length: tm.length,
        timer: tm,
      });
    }

    tokens.sort((a, b) => a.index - b.index);

    const elements: React.ReactNode[] = [];
    let lastIndex = 0;
    let segIdx = 0;

    for (const tok of tokens) {
      if (tok.index < lastIndex) continue;
      if (tok.index > lastIndex) {
        elements.push(
          <span key={`txt-${segIdx++}`}>
            {renderInlineMarkdown(text.substring(lastIndex, tok.index), `seg-${segIdx}`)}
          </span>
        );
      }

      if (tok.kind === "timestamp") {
        elements.push(
          <span
            key={`ts-${tok.index}`}
            className="inline-flex items-center gap-1 px-2 py-0.5 mx-1 rounded-md bg-amber-500/10 text-amber-500 border border-amber-500/25 text-[11px] font-medium align-middle select-none shadow-xs"
          >
            <Clock className="h-3 w-3 text-amber-500 shrink-0" strokeWidth={1.75} />
            <span>{tok.datePart}</span>
            <span className="opacity-40">|</span>
            <span>{tok.timePart}</span>
          </span>
        );
      } else {
        elements.push(
          <NoteTimerBadge key={`timer-${tok.timer.id}-${tok.index}`} timer={tok.timer} />
        );
      }

      lastIndex = tok.index + tok.length;
    }

    if (lastIndex < text.length) {
      elements.push(
        <span key={`txt-${segIdx++}`}>
          {renderInlineMarkdown(text.substring(lastIndex), `seg-${segIdx}`)}
        </span>
      );
    }

    return elements.length > 0 ? elements : renderInlineMarkdown(text, "plain");
  };

  const renderMarkdownBlockLine = (
    line: string,
    idx: number,
    options?: { interactive?: boolean }
  ) => {
    const interactive = Boolean(options?.interactive);
    const checklistMatch = line.match(/^(\s*)(☐|☑|\[ \]|\[x\]|- \[ \]| - \[x\])\s*(.*)$/i);
    if (checklistMatch) {
      const isChecked = checklistMatch[2] === "☑" || checklistMatch[2].toLowerCase().includes("x");
      const text = checklistMatch[3];
      if (interactive) {
        return (
          <div
            key={idx}
            data-line-index={idx}
            className={`flex items-start gap-2.5 group py-1 px-2 rounded-lg ${hoverBgClass} transition-colors cursor-pointer select-none`}
            onClick={() => toggleChecklistLine(idx)}
          >
            <button
              type="button"
              className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-all cursor-pointer ${
                isChecked
                  ? "bg-amber-500 border-amber-500 text-white"
                  : "border-gray-400/50 hover:border-amber-500"
              }`}
            >
              {isChecked && <Check className="h-3 w-3 stroke-[3]" />}
            </button>
            <div className={`flex-1 ${isChecked ? "line-through opacity-50" : ""}`}>
              {renderLineWithBadges(text)}
            </div>
          </div>
        );
      }
      return (
        <div key={idx} className="flex items-start gap-2 py-0.5">
          <span
            className={`mt-1 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border text-[10px] ${
              isChecked ? "bg-amber-500 border-amber-500 text-white" : "border-gray-400/50"
            }`}
          >
            {isChecked && <Check className="h-2.5 w-2.5 stroke-[3]" />}
          </span>
          <span className={isChecked ? "line-through opacity-50" : ""}>
            {renderLineWithBadges(text)}
          </span>
        </div>
      );
    }

    if (line.trim() === "-+-" || /^[-─—_]{3,}$/.test(line.trim())) {
      return (
        <div
          key={idx}
          {...(interactive ? { "data-line-index": idx } : {})}
          className="my-2.5 flex items-center py-1"
        >
          <div className="w-full border-t border-amber-500/30" />
        </div>
      );
    }

    if (!line.trim()) {
      return (
        <div key={idx} {...(interactive ? { "data-line-index": idx } : {})} className="h-3" />
      );
    }

    const headingMatch = line.match(/^\s*(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2];
      const headingClass =
        level === 1
          ? "text-base sm:text-[17px] font-extrabold mt-3 mb-1 px-2 tracking-tight"
          : level === 2
            ? "text-[15px] font-bold mt-2.5 mb-1 pb-1 px-2 border-b border-amber-500/20"
            : "text-sm font-bold text-amber-400 mt-2 mb-0.5 px-2";
      return (
        <div
          key={idx}
          {...(interactive ? { "data-line-index": idx } : {})}
          className={headingClass}
        >
          {renderLineWithBadges(headingText)}
        </div>
      );
    }

    const quoteMatch = line.match(/^\s*>\s?(.*)$/);
    if (quoteMatch) {
      return (
        <div
          key={idx}
          {...(interactive ? { "data-line-index": idx } : {})}
          className="border-r-2 border-amber-500/60 bg-amber-500/[0.05] pr-3 pl-2 py-1 my-1 rounded-l-lg opacity-90"
        >
          {renderLineWithBadges(quoteMatch[1])}
        </div>
      );
    }

    const bulletMatch = line.match(/^(\s*)[-*•]\s+(.+)$/);
    if (bulletMatch) {
      const indentPx = Math.min(24, Math.floor((bulletMatch[1]?.length || 0) / 2) * 12);
      return (
        <div
          key={idx}
          {...(interactive ? { "data-line-index": idx } : {})}
          className="flex items-start gap-2 py-0.5 px-2"
          style={indentPx > 0 ? { paddingRight: `${8 + indentPx}px` } : undefined}
        >
          <span className="mt-2 h-1.5 w-1.5 rounded-full bg-amber-500/80 shrink-0" />
          <div className="flex-1 min-w-0">{renderLineWithBadges(bulletMatch[2])}</div>
        </div>
      );
    }

    return (
      <div
        key={idx}
        {...(interactive ? { "data-line-index": idx } : {})}
        className={interactive ? "py-0.5 px-2" : undefined}
      >
        {renderLineWithBadges(line)}
      </div>
    );
  };

  // Note & Folder CRUD handlers
  const targetFolderId = getTargetFolderIdForNewNote(activeFolderFilter, folders);
  const todayShamsiLabel = toShamsiShort(new Date());

  const handleCreateNote = () => {
    flushDraft(true);
    setInteractiveMode(false);
    setContextMenu(null);
    setIsLedgerCreateMenuOpen(false);
    setIsDebtCreateMenuOpen(false);
    pendingSelectNewestRef.current = true;
    const created = onAdd({
      title: "یادداشت جدید",
      content: "",
      folder: targetFolderId || "all",
      folder_id: targetFolderId,
      tags: [],
      note_type: "text",
    });
    if (created) {
      pendingSelectNewestRef.current = false;
      pendingScrollAnchorRef.current = null;
      pendingFocusTargetIdRef.current = created.id;
      setActiveNoteId(created.id);
    }
  };

  const handleCreateTodayNote = () => {
    flushDraft(true);
    setInteractiveMode(false);
    setContextMenu(null);
    setIsLedgerCreateMenuOpen(false);
    setIsDebtCreateMenuOpen(false);
    const targetNotes = notes.filter((n) => resolveNoteFolderId(n, folders) === targetFolderId);
    const title = buildDailyShamsiNoteTitle(targetNotes, new Date());
    pendingSelectNewestRef.current = true;
    const created = onAdd({
      title,
      content: "",
      folder: targetFolderId || "all",
      folder_id: targetFolderId,
      tags: [],
      note_type: "text",
    });
    if (created) {
      pendingSelectNewestRef.current = false;
      pendingScrollAnchorRef.current = null;
      pendingFocusTargetIdRef.current = created.id;
      setActiveNoteId(created.id);
    }
  };

  const handleCreateLedgerNote = (dated: boolean = true) => {
    flushDraft(true);
    setInteractiveMode(false);
    setContextMenu(null);
    setIsLedgerCreateMenuOpen(false);
    setIsDebtCreateMenuOpen(false);
    const targetNotes = notes.filter((n) => resolveNoteFolderId(n, folders) === targetFolderId);
    const title = dated
      ? buildDailyShamsiNoteTitle(targetNotes, new Date())
      : "دفتر دخل و خرج جدید";
    pendingSelectNewestRef.current = true;
    const created = onAdd({
      title,
      content: "",
      folder: targetFolderId || "all",
      folder_id: targetFolderId,
      tags: [],
      note_type: "ledger",
      ledger_items: [],
    });
    if (created) {
      pendingSelectNewestRef.current = false;
      pendingScrollAnchorRef.current = null;
      pendingFocusTargetIdRef.current = created.id;
      setActiveNoteId(created.id);
    }
  };

  const handleCreateDebtNote = (dated: boolean = false) => {
    flushDraft(true);
    setInteractiveMode(false);
    setContextMenu(null);
    setIsLedgerCreateMenuOpen(false);
    setIsDebtCreateMenuOpen(false);
    const targetNotes = notes.filter((n) => resolveNoteFolderId(n, folders) === targetFolderId);
    const title = dated
      ? buildDailyShamsiNoteTitle(targetNotes, new Date())
      : "دفتر طلب و بدهی جدید";
    pendingSelectNewestRef.current = true;
    const created = onAdd({
      title,
      content: "",
      folder: targetFolderId || "all",
      folder_id: targetFolderId,
      tags: [],
      note_type: "debt",
      ledger_items: [],
    });
    if (created) {
      pendingSelectNewestRef.current = false;
      pendingScrollAnchorRef.current = null;
      pendingFocusTargetIdRef.current = created.id;
      setActiveNoteId(created.id);
    }
  };

  const startCreateFolder = (parentId: string | null, source: "sidebar" | "main" = "main") => {
    setContextMenu(null);
    setRenamingFolderId(null);
    setRenamingNoteId(null);
    if (parentId) {
      const ancestors = getFolderAncestorIds(parentId, folders);
      setExpandedFolderIds((prev) => {
        const next = new Set(prev);
        next.add(parentId);
        ancestors.forEach((id) => next.add(id));
        return next;
      });
    }
    setCreateFolderParentId(parentId);
    setCreateFolderSource(source);
    setNewFolderName("");
    setIsCreatingFolder(true);
  };

  const handleConfirmCreateFolder = () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) {
      setIsCreatingFolder(false);
      setCreateFolderParentId(null);
      setNewFolderName("");
      return;
    }
    const created = onCreateFolder(trimmed, createFolderParentId);
    if (created && createFolderParentId) {
      setExpandedFolderIds((prev) => {
        const next = new Set(prev);
        next.add(createFolderParentId);
        return next;
      });
    }
    setIsCreatingFolder(false);
    setCreateFolderParentId(null);
    setNewFolderName("");
  };

  const handleCancelCreateFolder = () => {
    setIsCreatingFolder(false);
    setCreateFolderParentId(null);
    setNewFolderName("");
  };

  const handleStartRenameFolder = (folder: NoteFolder, source: "sidebar" | "main" = "main") => {
    setContextMenu(null);
    setRenamingNoteId(null);
    setRenameFolderSource(source);
    setRenamingFolderId(folder.id);
    setRenamingFolderName(folder.name);
  };

  const handleConfirmRenameFolder = () => {
    if (!renamingFolderId) return;
    const trimmed = renamingFolderName.trim();
    if (trimmed) {
      onRenameFolder(renamingFolderId, trimmed);
    }
    setRenamingFolderId(null);
    setRenamingFolderName("");
  };

  const handleStartRenameNote = (note: Note) => {
    setContextMenu(null);
    setRenamingFolderId(null);
    setRenamingNoteId(note.id);
    setRenamingNoteTitle(normalizeJalaliDatesInTitle(note.title));
  };

  const handleConfirmRenameNote = () => {
    if (!renamingNoteId) return;
    const trimmed = normalizeJalaliDatesInTitle(renamingNoteTitle).trim();
    onUpdate(renamingNoteId, { title: trimmed || "بدون عنوان" });
    setRenamingNoteId(null);
    setRenamingNoteTitle("");
  };

  const handleMoveNoteToFolder = (noteId: string, nextFolderId: string | null) => {
    if (noteId === activeNoteIdRef.current) {
      flushDraft(true);
    }
    onUpdate(noteId, {
      folder_id: nextFolderId,
      folder: nextFolderId || "all",
    });
  };

  const handleMoveActiveNoteFolder = (nextFolderId: string | null) => {
    if (!activeNote) return;
    handleMoveNoteToFolder(activeNote.id, nextFolderId);
    setIsFolderPickerOpen(false);
  };

  const openMenuAtTrigger = (
    key: string,
    kind: "folder" | "note",
    id: string,
    triggerEl: HTMLElement
  ) => {
    if (contextMenu?.key === key) {
      setContextMenu(null);
      return;
    }
    const rect = triggerEl.getBoundingClientRect();
    const menuWidth = 184;
    const estimatedHeight = 200;
    const left = Math.max(12, Math.min(window.innerWidth - menuWidth - 12, rect.left));
    const openUp = rect.bottom + estimatedHeight > window.innerHeight - 16;
    const top = openUp
      ? Math.max(12, rect.top - estimatedHeight)
      : Math.min(window.innerHeight - estimatedHeight - 12, rect.bottom + 4);
    setContextMenu({ key, kind, id, top, left });
  };

  const clearDragState = useCallback(() => {
    setDraggedItem(null);
    setDropTarget(null);
  }, []);

  // Version History actions
  const handleOpenHistory = () => {
    if (!activeNote) return;
    flushDraft(true);
    const historyList = activeNote.history || [];
    setSelectedVersionId(historyList[0]?.id ?? null);
    setHistoryNotice(null);
    setIsHistoryOpen(true);
  };

  const handleSaveSnapshotNow = () => {
    if (!activeNote) return;
    flushDraft(true);
    const updated = NoteStore.saveSnapshot(
      activeNote.id,
      draftTitleRef.current,
      draftContentRef.current,
      draftNoteTypeRef.current,
      draftLedgerItemsRef.current
    );
    if (updated && updated.history && updated.history.length > 0) {
      setSelectedVersionId(updated.history[0].id);
      setHistoryNotice("نسخه فعلی با موفقیت ذخیره شد.");
      setTimeout(() => setHistoryNotice(null), 2200);
    }
  };

  const handleRestoreVersion = (version: NoteVersion) => {
    if (!activeNote) return;
    clearTimers();
    const restored = NoteStore.restoreVersion(
      activeNote.id,
      version.id,
      draftTitleRef.current,
      draftContentRef.current,
      draftNoteTypeRef.current,
      draftLedgerItemsRef.current
    );
    if (restored) {
      const nextType: NoteType = normalizeNoteType(restored.note_type);
      const nextLedger = Array.isArray(restored.ledger_items) ? restored.ledger_items : [];
      draftTitleRef.current = restored.title;
      draftContentRef.current = restored.content;
      draftNoteTypeRef.current = nextType;
      draftLedgerItemsRef.current = nextLedger;
      setDraftTitle(restored.title);
      setDraftContent(restored.content);
      setDraftNoteType(nextType);
      setDraftLedgerItems(nextLedger);
      isDirtyRef.current = false;
      setSaveStatus("saved");
      syncManager.setEditingLock("notes", false);
      setIsHistoryOpen(false);
      if (nextType === "text") {
        requestAnimationFrame(() => resizeTextarea());
      }
    }
  };

  const handleCopyNote = () => {
    if (!activeNote) return;
    let fullText = `${draftTitleRef.current}\n\n${draftContentRef.current}`;
    if (draftNoteTypeRef.current === "ledger") {
      const sum = computeLedgerSummary(draftLedgerItemsRef.current);
      const rows = buildLedgerRowsWithBalance(draftLedgerItemsRef.current, { order: "desc" });
      const lines = rows.map(({ item, resolvedDate }) => {
        const sign = item.kind === "income" ? "+" : "−";
        const timePart = extractLedgerItemTime(item.timestamp);
        const dateStamp = timePart
          ? `${toShamsiShort(resolvedDate)} · ${timePart}`
          : toShamsiShort(resolvedDate);
        return `${item.description} | ${sign}${formatToman(item.amount)} (${dateStamp})`;
      });
      fullText = [
        draftTitleRef.current,
        `ورودی: ${formatToman(sum.totalIncome)} | خروجی: ${formatToman(sum.totalExpense)} | تراز: ${formatToman(sum.netBalance, { signed: true })}`,
        ...lines,
      ].join("\n");
    } else if (draftNoteTypeRef.current === "debt") {
      const sum = computeDebtSummary(draftLedgerItemsRef.current);
      const rows = buildLedgerRowsWithBalance(draftLedgerItemsRef.current, { order: "desc" });
      const lines = rows.map(({ item, resolvedDate }) => {
        const mark = item.settled ? "☑" : "☐";
        const kindLabel = item.kind === "income" ? "طلب" : "بدهی";
        const timePart = extractLedgerItemTime(item.timestamp);
        const dateStamp = timePart
          ? `${toShamsiShort(resolvedDate)} · ${timePart}`
          : toShamsiShort(resolvedDate);
        const settledSuffix = item.settled && item.settled_at ? ` | تسویه: ${item.settled_at}` : "";
        return `${mark} ${item.description} | ${kindLabel}: ${formatToman(item.amount)} (${dateStamp}${settledSuffix})`;
      });
      fullText = [
        draftTitleRef.current,
        `طلب باز: ${formatToman(sum.openCredit)} | بدهی باز: ${formatToman(sum.openDebt)} | تراز خالص باز: ${formatToman(sum.openNetBalance, { signed: true })}`,
        ...lines,
      ].join("\n");
    }
    navigator.clipboard.writeText(fullText).then(() => {
      setCopySuccess(true);
      setTimeout(() => setCopySuccess(false), 1500);
    });
  };

  const getWordCount = (str: string) => {
    const clean = str.trim();
    return clean ? clean.split(/\s+/).length : 0;
  };

  // Directory & Tree calculations
  const directCounts = getFolderDirectItemCounts(notes, folders);
  const folderMap = new Map(folders.map((f) => [f.id, f]));
  const treeNodes = buildFolderTreeNodes(folders, expandedFolderIds);
  const fullFolderTree = flattenFolderTree(folders);

  const isAtAllNotes = activeFolderFilter === ALL_NOTES_FILTER;
  const currentFolder = !isAtAllNotes ? folderMap.get(activeFolderFilter) || null : null;
  const currentAncestorFolders = currentFolder
    ? getFolderAncestorIds(currentFolder.id, folders)
        .map((id) => folderMap.get(id))
        .filter((f): f is NoteFolder => Boolean(f))
    : [];
  const parentOfCurrentId = currentFolder
    ? resolveParentFolderId(currentFolder, folders)
    : null;
  const backTargetFilter: NoteFolderFilter = currentFolder
    ? parentOfCurrentId ?? ALL_NOTES_FILTER
    : ALL_NOTES_FILTER;

  const activeFolderLabel = isAtAllNotes
    ? "همه یادداشت‌ها"
    : currentFolder?.name || "همه یادداشت‌ها";

  const activeSortMode = getEffectiveNoteSortMode(activeFolderFilter, folders, rootSortMode);
  const handleChangeSortMode = (nextMode: NoteSortMode) => {
    if (isAtAllNotes) {
      setRootSortMode(nextMode);
      setRootNotesSortMode(nextMode);
    } else if (currentFolder) {
      onChangeFolderSortMode(currentFolder.id, nextMode);
    }
  };

  const activeNoteResolvedFolderId = activeNote
    ? resolveNoteFolderId(activeNote, folders)
    : null;
  const activeNoteFolderName = activeNoteResolvedFolderId
    ? folderMap.get(activeNoteResolvedFolderId)?.name || "همه یادداشت‌ها"
    : "همه یادداشت‌ها";
  const activeNoteFolderPath = activeNoteResolvedFolderId
    ? getFolderPathNames(activeNoteResolvedFolderId, folders).join(" / ")
    : "همه یادداشت‌ها";

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const isSearching = normalizedSearch.length > 0;

  const visibleFolders: NoteFolder[] = isSearching
    ? sortFoldersPinnedFirst(
        folders.filter((f) => f.name.toLowerCase().includes(normalizedSearch))
      )
    : isAtAllNotes
      ? getChildFolders(null, folders)
      : currentFolder
        ? getChildFolders(currentFolder.id, folders)
        : [];

  const filteredNotes: Note[] = isSearching
    ? notes.filter((note) => {
        const titleToMatch = note.id === activeNoteId ? draftTitle : note.title;
        const contentToMatch = note.id === activeNoteId ? draftContent : note.content;
        const ledgerToMatch =
          note.id === activeNoteId ? draftLedgerItems : (note.ledger_items || []);
        const ledgerMatch = ledgerToMatch.some((item) =>
          (item.description || "").toLowerCase().includes(normalizedSearch)
        );
        return (
          titleToMatch.toLowerCase().includes(normalizedSearch) ||
          contentToMatch.toLowerCase().includes(normalizedSearch) ||
          ledgerMatch
        );
      })
    : filterNotesByFolder(notes, activeFolderFilter, folders);

  const visibleNotes: Note[] = sortNotes(filteredNotes, activeSortMode);

  const folderLedgerStats = aggregateFolderLedgers(
    notes,
    folders,
    activeFolderFilter,
    includeSubfolderLedgers
  );
  const folderDebtStats = aggregateFolderDebts(
    notes,
    folders,
    activeFolderFilter,
    includeSubfolderLedgers
  );
  const hasAnyFolderLedger =
    !isSearching &&
    (folderLedgerStats.directLedgerNotesCount > 0 ||
      folderLedgerStats.subfolderLedgerNotesCount > 0);
  const hasAnyFolderDebt =
    !isSearching &&
    (folderDebtStats.directDebtNotesCount > 0 ||
      folderDebtStats.subfolderDebtNotesCount > 0);
  const hasAnySubfolderAccounting =
    folderLedgerStats.hasSubfolderLedgers || folderDebtStats.hasSubfolderDebts;

  const historyVersions = activeNote?.history ?? [];
  const selectedVersion =
    historyVersions.find((v) => v.id === selectedVersionId) || historyVersions[0] || null;

  // Context menu item lookup
  const menuFolder =
    contextMenu?.kind === "folder" ? folderMap.get(contextMenu.id) || null : null;
  const menuNote =
    contextMenu?.kind === "note" ? notes.find((n) => n.id === contextMenu.id) || null : null;

  const { handleTextareaKeyDown } = useNoteShortcuts({
    activeNote,
    draftNoteType,
    interactiveMode,
    isFullscreen,
    isHistoryOpen,
    isTimerModalOpen,
    isShortcutsOpen,
    hasBlockingOverlay: Boolean(
      contextMenu ||
        moveTarget ||
        isFolderPickerOpen ||
        isLedgerCreateMenuOpen ||
        isDebtCreateMenuOpen ||
        isMobileSidebarOpen ||
        isCreatingFolder ||
        renamingFolderId ||
        renamingNoteId
    ),
    textareaRef,
    onEnterEditMode: () => {
      if (!activeNote || draftNoteType !== "text") return;
      if (interactiveMode) {
        switchInteractiveMode(false);
      }
      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (ta) {
          ta.focus({ preventScroll: true });
          const maxLen = ta.value.length;
          const start = Math.max(0, Math.min(maxLen, selectionRef.current.start));
          const end = Math.max(start, Math.min(maxLen, selectionRef.current.end));
          ta.setSelectionRange(start, end);
        }
      });
    },
    onExitEditMode: () => {
      if (!activeNote || draftNoteType !== "text") return;
      flushDraft(true);
      textareaRef.current?.blur();
      if (!interactiveMode) {
        switchInteractiveMode(true);
      }
    },
    onApplyTextareaEdit: applyTextareaEdit,
    onFollowCaret: () => {
      shouldFollowCaretRef.current = true;
    },
    onScrollTextareaEdge: (edge) => {
      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        const container = editorCanvasRef.current;
        if (edge === "top") {
          selectionRef.current = { start: 0, end: 0 };
          if (ta) {
            ta.setSelectionRange(0, 0);
          }
          if (container) {
            container.scrollTop = 0;
          }
        } else {
          const len = ta?.value.length ?? draftContentRef.current.length;
          selectionRef.current = { start: len, end: len };
          if (ta) {
            ta.setSelectionRange(len, len);
          }
          scrollCursorIntoView(len);
          if (container) {
            container.scrollTop = container.scrollHeight;
          }
        }
      });
    },
    onSaveAndSnapshot: () => {
      if (activeNote) {
        flushDraft(true);
        NoteStore.saveSnapshot(
          activeNote.id,
          draftTitleRef.current,
          draftContentRef.current,
          draftNoteTypeRef.current,
          draftLedgerItemsRef.current
        );
        showShortcutToast("ذخیره شد و نسخه در تاریخچه ثبت شد");
      } else {
        flushDraft(true);
        showShortcutToast("تغییرات ذخیره شد");
      }
    },
    onFocusSearch: () => {
      if (activeNote) {
        handleBackToFolder();
      }
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      });
    },
    onOpenOrCreateTodayNote: () => {
      const targetNotes = notes.filter(
        (n) => resolveNoteFolderId(n, folders) === targetFolderId
      );
      const existingToday = targetNotes.find(
        (n) =>
          normalizeNoteType(n.note_type) === "text" &&
          normalizeJalaliDatesInTitle(n.title).trim() === todayShamsiLabel
      );
      if (existingToday) {
        selectNote(existingToday);
        showShortcutToast("یادداشت امروز باز شد");
      } else {
        handleCreateTodayNote();
      }
    },
    onCreateTextNote: handleCreateNote,
    onCreateLedgerNote: () => handleCreateLedgerNote(true),
    onCreateDebtNote: () => handleCreateDebtNote(false),
    onInsertTimestamp: handleInsertTimestamp,
    onToggleSidebar: () => {
      if (typeof window !== "undefined" && window.innerWidth < 768) {
        setIsMobileSidebarOpen((prev) => !prev);
      } else {
        setIsDesktopSidebarOpen((prev) => !prev);
      }
    },
    onToggleHistory: () => {
      if (!activeNote) return;
      if (isHistoryOpen) {
        setIsHistoryOpen(false);
      } else {
        handleOpenHistory();
      }
    },
    onToggleShortcutsModal: () => setIsShortcutsOpen((prev) => !prev),
    onNavigateNotesEdge: (edge) => {
      if (activeNote) {
        const container = editorCanvasRef.current;
        if (!container) return;
        container.scrollTo({
          top: edge === "first" ? 0 : container.scrollHeight,
          behavior: "smooth",
        });
        return;
      }

      if (visibleNotes.length === 0) {
        const container = explorerScrollRef.current;
        if (!container) return;
        container.scrollTo({
          top: edge === "first" ? 0 : container.scrollHeight,
          behavior: "smooth",
        });
        return;
      }

      const targetNote =
        edge === "first" ? visibleNotes[0] : visibleNotes[visibleNotes.length - 1];
      setSelectedListNoteId(targetNote.id);
      requestAnimationFrame(() => {
        if (edge === "first" && explorerScrollRef.current) {
          explorerScrollRef.current.scrollTop = 0;
        }
        const rowEl = noteRowRefs.current.get(targetNote.id);
        rowEl?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      });
    },
    onOpenSelectedListNote: () => {
      if (activeNote || !selectedListNoteId) return false;
      const target = visibleNotes.find((n) => n.id === selectedListNoteId);
      if (!target) return false;
      selectNote(target);
      return true;
    },
    onEscape: () => {
      if (isShortcutsOpen) {
        setIsShortcutsOpen(false);
        return;
      }
      if (contextMenu) {
        setContextMenu(null);
        return;
      }
      if (isLedgerCreateMenuOpen || isDebtCreateMenuOpen) {
        setIsLedgerCreateMenuOpen(false);
        setIsDebtCreateMenuOpen(false);
        return;
      }
      if (moveTarget) {
        setMoveTarget(null);
        return;
      }
      if (isFolderPickerOpen) {
        setIsFolderPickerOpen(false);
        return;
      }
      if (isTimerModalOpen) {
        timerSelectionRef.current = null;
        setIsTimerModalOpen(false);
        return;
      }
      if (isHistoryOpen) {
        setIsHistoryOpen(false);
        return;
      }
      if (isMobileSidebarOpen) {
        setIsMobileSidebarOpen(false);
        return;
      }
      if (isCreatingFolder) {
        handleCancelCreateFolder();
        return;
      }
      if (renamingFolderId) {
        setRenamingFolderId(null);
        setRenamingFolderName("");
        return;
      }
      if (renamingNoteId) {
        setRenamingNoteId(null);
        setRenamingNoteTitle("");
        return;
      }
      if (activeNote) {
        flushDraft(true);
        if (
          document.activeElement instanceof HTMLElement &&
          document.activeElement !== document.body
        ) {
          document.activeElement.blur();
        }
        if (draftNoteType === "text" && !interactiveMode) {
          switchInteractiveMode(true);
          return;
        }
        if (isFullscreen) {
          setIsFullscreen(false);
          return;
        }
        return;
      }
      if (searchQuery) {
        setSearchQuery("");
        if (document.activeElement === searchInputRef.current) {
          searchInputRef.current?.blur();
        }
        return;
      }
      if (selectedListNoteId) {
        setSelectedListNoteId(null);
      }
    },
  });

  return (
    <div className="mx-auto max-w-5xl w-full flex-1 min-h-0 flex flex-col" dir="rtl">
      <div
        className="flex flex-1 min-h-0 overflow-hidden rounded-2xl border"
        style={{ borderColor: borderHairline, backgroundColor: bg }}
      >
        {/* PART 1: NAVIGATION PANE (Folder Tree Sidebar) */}
        <FolderTreeSidebar
          folders={folders}
          treeNodes={treeNodes}
          activeFilter={activeFolderFilter}
          totalNotesCount={notes.length}
          directCountsByFolder={directCounts.byFolder}
          expandedIds={expandedFolderIds}
          onToggleExpand={toggleExpandFolder}
          onSelectFilter={handleSelectFolder}
          onStartCreateFolder={startCreateFolder}
          isCreatingInSidebar={isCreatingFolder && createFolderSource === "sidebar"}
          createParentId={createFolderParentId}
          newFolderName={newFolderName}
          onNewFolderNameChange={setNewFolderName}
          onConfirmCreateFolder={handleConfirmCreateFolder}
          onCancelCreateFolder={handleCancelCreateFolder}
          renamingFolderId={renameFolderSource === "sidebar" ? renamingFolderId : null}
          renamingFolderName={renamingFolderName}
          onRenamingFolderNameChange={setRenamingFolderName}
          onConfirmRenameFolder={handleConfirmRenameFolder}
          onCancelRenameFolder={() => {
            setRenamingFolderId(null);
            setRenamingFolderName("");
          }}
          openMenuKey={contextMenu?.key ?? null}
          onOpenFolderMenu={(key, folder, el) => openMenuAtTrigger(key, "folder", folder.id, el)}
          draggedItem={draggedItem}
          dropTarget={dropTarget}
          onSetDraggedItem={setDraggedItem}
          onSetDropTarget={setDropTarget}
          onClearDrag={clearDragState}
          onMoveNoteToFolder={handleMoveNoteToFolder}
          onMoveFolder={onMoveFolder}
          isMobileOpen={isMobileSidebarOpen}
          onCloseMobile={() => setIsMobileSidebarOpen(false)}
          isDesktopOpen={isDesktopSidebarOpen}
          isDark={isDark}
          fg={fg}
          fgMuted={fgMuted}
          cardBorder={borderHairline}
          inputBg={inputBg}
        />

        {/* PART 2: MAIN PANE (Explorer Browser OR Spacious Editor) */}
        <div
          className={
            isFullscreen && activeNote
              ? "fixed inset-0 z-[45] flex flex-col overflow-hidden"
              : "flex-1 min-w-0 flex flex-col h-full min-h-0 overflow-hidden"
          }
          style={isFullscreen && activeNote ? { backgroundColor: bg } : undefined}
        >
          {/* A. ADDRESS BAR / BREADCRUMB (hidden only in Fullscreen Focus Mode) */}
          {!(isFullscreen && activeNote) && (
            <div
              className="px-3.5 py-2.5 border-b shrink-0 flex items-center gap-2 min-w-0"
              style={{ borderColor: borderHairline, backgroundColor: panelBg }}
            >
              {/* Folder Tree Drawer Trigger (Mobile + Desktop Collapse) */}
              <button
                type="button"
                onClick={() => setIsMobileSidebarOpen(true)}
                className={`md:hidden flex items-center justify-center h-8 w-8 rounded-lg border shrink-0 cursor-pointer transition-colors ${hoverBgClass}`}
                style={{ borderColor: borderHairline, color: fg }}
                title="باز کردن درخت پوشه‌ها"
              >
                <PanelRight className="h-4 w-4" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={() => setIsDesktopSidebarOpen((prev) => !prev)}
                className={`hidden md:flex items-center justify-center h-8 w-8 rounded-lg border shrink-0 cursor-pointer transition-colors ${
                  isDesktopSidebarOpen ? hoverBgClass : activeIndigoChip
                }`}
                style={isDesktopSidebarOpen ? { borderColor: borderHairline, color: fgMuted } : undefined}
                title="باز/بسته کردن پنل پوشه‌ها (Ctrl + \)"
              >
                <PanelRight className="h-4 w-4" strokeWidth={1.75} />
              </button>

              {/* Back to Folder (when note open) OR Up One Level (when inside folder) */}
              {activeNote ? (
                <button
                  type="button"
                  onClick={handleBackToFolder}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold shrink-0 cursor-pointer transition-colors whitespace-nowrap ${hoverBgClass}`}
                  style={{ borderColor: borderHairline, color: fg }}
                  title="بازگشت به لیست پوشه"
                >
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span className="hidden sm:inline">بازگشت به پوشه</span>
                </button>
              ) : (
                !isAtAllNotes && (
                  <button
                    type="button"
                    onClick={() => handleSelectFolder(backTargetFilter)}
                    className={`flex items-center justify-center h-8 w-8 rounded-lg border shrink-0 cursor-pointer transition-colors ${hoverBgClass}`}
                    style={{ borderColor: borderHairline, color: fg }}
                    title="بازگشت به سطح بالاتر"
                  >
                    <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                )
              )}

              {/* Clickable Breadcrumb Trail */}
              <nav
                aria-label="مسیر پوشه"
                className="flex items-center gap-1 text-xs overflow-x-auto min-w-0 flex-1 py-0.5"
              >
                <button
                  type="button"
                  onClick={() => handleSelectFolder(ALL_NOTES_FILTER)}
                  onDragOver={(e) => {
                    if (!draggedItem) return;
                    if (draggedItem.type === "note") {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      setDropTarget({ kind: "root" });
                    } else if (
                      draggedItem.type === "folder" &&
                      canMoveFolderToParent(draggedItem.id, null, folders)
                    ) {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      setDropTarget({ kind: "root" });
                    }
                  }}
                  onDragLeave={() => {
                    if (dropTarget?.kind === "root") {
                      setDropTarget(null);
                    }
                  }}
                  onDrop={(e) => {
                    if (!draggedItem) return;
                    e.preventDefault();
                    e.stopPropagation();
                    if (draggedItem.type === "note") {
                      handleMoveNoteToFolder(draggedItem.id, null);
                    } else if (
                      draggedItem.type === "folder" &&
                      canMoveFolderToParent(draggedItem.id, null, folders)
                    ) {
                      onMoveFolder(draggedItem.id, null);
                    }
                    clearDragState();
                  }}
                  className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg transition-colors cursor-pointer shrink-0 border whitespace-nowrap ${
                    dropTarget?.kind === "root"
                      ? "border-dashed border-indigo-400 bg-indigo-500/15 text-indigo-300 font-semibold"
                      : isAtAllNotes && !activeNote
                        ? `${activeIndigoChip} font-semibold`
                        : `border-transparent ${hoverBgClass}`
                  }`}
                  style={
                    dropTarget?.kind === "root" ||
                    (isAtAllNotes && !activeNote)
                      ? undefined
                      : { color: fgMuted }
                  }
                >
                  <Home className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span>همه یادداشت‌ها</span>
                </button>

                {currentAncestorFolders.map((anc) => {
                  const isAncDrop = dropTarget?.kind === "folder" && dropTarget.id === anc.id;
                  return (
                    <div key={anc.id} className="flex items-center gap-1 min-w-0 shrink-0">
                      <ChevronLeft
                        className="h-3.5 w-3.5 opacity-45 shrink-0"
                        style={{ color: fgMuted }}
                        strokeWidth={1.75}
                      />
                      <button
                        type="button"
                        onClick={() => handleSelectFolder(anc.id)}
                        onDragOver={(e) => {
                          if (!draggedItem) return;
                          if (draggedItem.type === "note") {
                            e.preventDefault();
                            e.dataTransfer.dropEffect = "move";
                            setDropTarget({ kind: "folder", id: anc.id, valid: true });
                          } else if (
                            draggedItem.type === "folder" &&
                            canMoveFolderToParent(draggedItem.id, anc.id, folders)
                          ) {
                            e.preventDefault();
                            e.dataTransfer.dropEffect = "move";
                            setDropTarget({ kind: "folder", id: anc.id, valid: true });
                          }
                        }}
                        onDragLeave={() => {
                          if (dropTarget?.kind === "folder" && dropTarget.id === anc.id) {
                            setDropTarget(null);
                          }
                        }}
                        onDrop={(e) => {
                          if (!draggedItem) return;
                          e.preventDefault();
                          e.stopPropagation();
                          if (draggedItem.type === "note") {
                            handleMoveNoteToFolder(draggedItem.id, anc.id);
                          } else if (
                            draggedItem.type === "folder" &&
                            canMoveFolderToParent(draggedItem.id, anc.id, folders)
                          ) {
                            onMoveFolder(draggedItem.id, anc.id);
                          }
                          clearDragState();
                        }}
                        className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg transition-colors cursor-pointer max-w-[130px] truncate border ${
                          isAncDrop
                            ? "border-dashed border-indigo-400 bg-indigo-500/15 text-indigo-300 font-semibold"
                            : `border-transparent ${hoverBgClass}`
                        }`}
                        style={isAncDrop ? undefined : { color: fgMuted }}
                      >
                        <Folder
                          className="h-3.5 w-3.5 shrink-0 text-indigo-400/80"
                          strokeWidth={1.75}
                        />
                        <span className="truncate">{anc.name}</span>
                      </button>
                    </div>
                  );
                })}

                {currentFolder && (
                  <div className="flex items-center gap-1 min-w-0 shrink-0">
                    <ChevronLeft
                      className="h-3.5 w-3.5 opacity-45 shrink-0"
                      style={{ color: fgMuted }}
                      strokeWidth={1.75}
                    />
                    <button
                      type="button"
                      onClick={() => activeNote && handleBackToFolder()}
                      className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg transition-colors max-w-[160px] truncate ${
                        activeNote
                          ? `${hoverBgClass} cursor-pointer`
                          : `${activeIndigoText} font-semibold cursor-default`
                      }`}
                      style={activeNote ? { color: fgMuted } : undefined}
                    >
                      <FolderOpen
                        className="h-3.5 w-3.5 shrink-0 text-indigo-400"
                        strokeWidth={1.75}
                      />
                      <span className="truncate">{currentFolder.name}</span>
                    </button>
                  </div>
                )}

                {activeNote && (
                  <div className="flex items-center gap-1 min-w-0">
                    <ChevronLeft
                      className="h-3.5 w-3.5 opacity-45 shrink-0"
                      style={{ color: fgMuted }}
                      strokeWidth={1.75}
                    />
                    <span
                      className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg font-semibold truncate max-w-[180px] sm:max-w-[260px] ${activeIndigoText}`}
                    >
                      {draftNoteType === "ledger" ? (
                        <ReceiptText className="h-3.5 w-3.5 shrink-0 text-emerald-500" strokeWidth={1.75} />
                      ) : draftNoteType === "debt" ? (
                        <Scale className="h-3.5 w-3.5 shrink-0 text-amber-500" strokeWidth={1.75} />
                      ) : (
                        <FileText className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                      )}
                      <span className="truncate">{draftTitle || "بدون عنوان"}</span>
                    </span>
                  </div>
                )}
              </nav>
            </div>
          )}

          {/* B. COMMAND BAR (shown ONLY in Folder Browsing Mode) */}
          {!activeNote && (
            <div
              className="px-3.5 py-2.5 border-b shrink-0 flex flex-wrap items-center justify-between gap-2"
              style={{ borderColor: borderHairline }}
            >
              {/* Primary Explorer Actions */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCreateTodayNote}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-[0.99] text-white text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0"
                  title={`ساخت یادداشت با تاریخ امروز (${todayShamsiLabel})`}
                >
                  <CalendarPlus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span>+ یادداشت امروز</span>
                </button>

                <button
                  type="button"
                  onClick={handleCreateNote}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${hoverBgClass}`}
                  style={{ borderColor: borderHairline, color: fg }}
                  title="ساخت یادداشت متنی جدید در این مسیر"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span>+ یادداشت</span>
                </button>

                {/* + دخل و خرج (split button with dated / undated option) */}
                <div className="relative inline-flex items-center" ref={ledgerCreateMenuRef}>
                  <button
                    type="button"
                    onClick={() => handleCreateLedgerNote(true)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-r-xl border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${hoverBgClass}`}
                    style={{ borderColor: borderHairline, color: fg }}
                    title={`ساخت دفتر دخل و خرج امروز (${todayShamsiLabel})`}
                  >
                    <ReceiptText className="h-3.5 w-3.5 shrink-0 text-emerald-500" strokeWidth={1.75} />
                    <span>+ دخل و خرج</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsDebtCreateMenuOpen(false);
                      setIsLedgerCreateMenuOpen((prev) => !prev);
                    }}
                    className={`inline-flex items-center justify-center px-1.5 py-1.5 rounded-l-xl border border-r-0 text-xs transition-colors cursor-pointer shrink-0 ${hoverBgClass}`}
                    style={{ borderColor: borderHairline, color: fgMuted }}
                    title="گزینه‌های ساخت دفتر دخل و خرج"
                  >
                    <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>

                  {isLedgerCreateMenuOpen && (
                    <div
                      className="absolute right-0 top-full mt-1.5 w-56 rounded-xl border shadow-xl z-50 p-1.5 space-y-0.5 text-xs"
                      style={{ backgroundColor: sidebarBg, borderColor: borderHairline }}
                    >
                      <button
                        type="button"
                        onClick={() => handleCreateLedgerNote(true)}
                        className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg ${hoverBgClass} cursor-pointer text-right`}
                        style={{ color: fg }}
                      >
                        <Calendar className="h-3.5 w-3.5 text-emerald-500 shrink-0" strokeWidth={1.75} />
                        <span className="truncate">دخل و خرج امروز ({todayShamsiLabel})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCreateLedgerNote(false)}
                        className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg ${hoverBgClass} cursor-pointer text-right`}
                        style={{ color: fg }}
                      >
                        <ReceiptText className="h-3.5 w-3.5 text-emerald-500 shrink-0" strokeWidth={1.75} />
                        <span className="truncate">دخل و خرج با عنوان آزاد</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* + طلب و بدهی (split button with undated / dated option) */}
                <div className="relative inline-flex items-center" ref={debtCreateMenuRef}>
                  <button
                    type="button"
                    onClick={() => handleCreateDebtNote(false)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-r-xl border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${hoverBgClass}`}
                    style={{ borderColor: borderHairline, color: fg }}
                    title="ساخت دفتر طلب و بدهی (بستانکاری و بدهکاری)"
                  >
                    <Scale className="h-3.5 w-3.5 shrink-0 text-amber-500" strokeWidth={1.75} />
                    <span>+ طلب و بدهی</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsLedgerCreateMenuOpen(false);
                      setIsDebtCreateMenuOpen((prev) => !prev);
                    }}
                    className={`inline-flex items-center justify-center px-1.5 py-1.5 rounded-l-xl border border-r-0 text-xs transition-colors cursor-pointer shrink-0 ${hoverBgClass}`}
                    style={{ borderColor: borderHairline, color: fgMuted }}
                    title="گزینه‌های ساخت دفتر طلب و بدهی"
                  >
                    <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>

                  {isDebtCreateMenuOpen && (
                    <div
                      className="absolute right-0 top-full mt-1.5 w-56 rounded-xl border shadow-xl z-50 p-1.5 space-y-0.5 text-xs"
                      style={{ backgroundColor: sidebarBg, borderColor: borderHairline }}
                    >
                      <button
                        type="button"
                        onClick={() => handleCreateDebtNote(true)}
                        className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg ${hoverBgClass} cursor-pointer text-right`}
                        style={{ color: fg }}
                      >
                        <Calendar className="h-3.5 w-3.5 text-amber-500 shrink-0" strokeWidth={1.75} />
                        <span className="truncate">طلب و بدهی امروز ({todayShamsiLabel})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCreateDebtNote(false)}
                        className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg ${hoverBgClass} cursor-pointer text-right`}
                        style={{ color: fg }}
                      >
                        <Scale className="h-3.5 w-3.5 text-amber-500 shrink-0" strokeWidth={1.75} />
                        <span className="truncate">طلب و بدهی با عنوان آزاد</span>
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => startCreateFolder(targetFolderId, "main")}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${hoverBgClass}`}
                  style={{ borderColor: borderHairline, color: fg }}
                  title={
                    currentFolder
                      ? `ساخت زیرپوشه در «${currentFolder.name}»`
                      : "ساخت پوشه جدید"
                  }
                >
                  <FolderPlus className="h-3.5 w-3.5 shrink-0 text-indigo-400" strokeWidth={1.75} />
                  <span>+ پوشه جدید</span>
                </button>
              </div>

              {/* Search, Sort & View Mode Switcher */}
              <div className="flex flex-wrap items-center gap-2 flex-1 sm:flex-initial justify-end min-w-[220px]">
                <div
                  className="flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-xs border flex-1 sm:w-44 md:w-52"
                  style={{ backgroundColor: inputBg, borderColor: borderHairline }}
                >
                  <Search
                    className="h-3.5 w-3.5 opacity-60 shrink-0"
                    strokeWidth={1.75}
                    style={{ color: fgMuted }}
                  />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setSelectedListNoteId(null);
                    }}
                    placeholder="جستجوی پوشه، متن یا حساب... (Ctrl + K)"
                    className="w-full bg-transparent outline-none text-xs min-w-0"
                    style={{ color: fg }}
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      className="opacity-65 hover:opacity-100 cursor-pointer shrink-0"
                      style={{ color: fgMuted }}
                      title="پاک کردن جستجو"
                    >
                      <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                  )}
                </div>

                {/* Sort Mode Dropdown */}
                <div
                  className="inline-flex items-center gap-1 rounded-xl px-2 py-1 border text-xs shrink-0"
                  style={{ borderColor: borderHairline, backgroundColor: inputBg }}
                  title="مرتب‌سازی یادداشت‌های این پوشه"
                >
                  <ArrowDownUp
                    className="h-3.5 w-3.5 text-indigo-400 shrink-0"
                    strokeWidth={1.75}
                  />
                  <select
                    value={activeSortMode}
                    onChange={(e) => handleChangeSortMode(e.target.value as NoteSortMode)}
                    aria-label="مرتب‌سازی یادداشت‌ها"
                    className="bg-transparent outline-none text-[11px] font-medium cursor-pointer"
                    style={{ color: fg }}
                  >
                    <option value="date_desc" style={{ backgroundColor: sidebarBg, color: fg }}>
                      تاریخ: ۳۰ به ۱
                    </option>
                    <option value="date_asc" style={{ backgroundColor: sidebarBg, color: fg }}>
                      تاریخ: ۱ به ۳۰
                    </option>
                    <option value="updated_desc" style={{ backgroundColor: sidebarBg, color: fg }}>
                      آخرین ویرایش
                    </option>
                    <option value="title_asc" style={{ backgroundColor: sidebarBg, color: fg }}>
                      الفبا
                    </option>
                  </select>
                </div>

                {/* Details List vs Grid Toggle */}
                <div
                  className="flex items-center p-0.5 rounded-xl border shrink-0"
                  style={{ borderColor: borderHairline, backgroundColor: inputBg }}
                  role="group"
                  aria-label="نحوه نمایش"
                >
                  <button
                    type="button"
                    onClick={() => setViewMode("list")}
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                      viewMode === "list"
                        ? isDark
                          ? "bg-indigo-500/20 text-indigo-300"
                          : "bg-indigo-100 text-indigo-700"
                        : hoverBgClass
                    }`}
                    style={viewMode === "list" ? undefined : { color: fgMuted }}
                    title="نمای لیست جزئیات"
                  >
                    <List className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("grid")}
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                      viewMode === "grid"
                        ? isDark
                          ? "bg-indigo-500/20 text-indigo-300"
                          : "bg-indigo-100 text-indigo-700"
                        : hoverBgClass
                    }`}
                    style={viewMode === "grid" ? undefined : { color: fgMuted }}
                    title="نمای کاشی و آیکون"
                  >
                    <LayoutGrid className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setIsShortcutsOpen(true)}
                  className={`p-1.5 rounded-xl border transition-colors cursor-pointer shrink-0 ${hoverBgClass}`}
                  style={{ borderColor: borderHairline, color: fgMuted }}
                  title="راهنمای میانبرهای کیبورد (Ctrl + / یا ?)"
                  aria-label="راهنمای میانبرهای کیبورد"
                >
                  <Keyboard className="h-3.5 w-3.5" strokeWidth={1.75} />
                </button>
              </div>
            </div>
          )}

          {/* C. MAIN WORKSPACE CONTENT */}
          {!activeNote ? (
            /* EXPLORER FOLDER / FILE BROWSING VIEW */
            <div ref={explorerScrollRef} className="flex-1 min-h-0 overflow-y-auto">
              {/* Inline Create Folder Bar (when triggered from Main Pane) */}
              {isCreatingFolder && createFolderSource === "main" && (
                <div
                  className="px-4 py-2.5 border-b"
                  style={{ borderColor: borderHairline }}
                >
                  <div
                    className="flex items-center gap-2 px-3 py-2 rounded-xl border border-indigo-500/40 max-w-md"
                    style={{ backgroundColor: inputBg }}
                  >
                    <FolderPlus className="h-4 w-4 text-indigo-400 shrink-0" strokeWidth={1.75} />
                    <input
                      ref={mainNewFolderInputRef}
                      type="text"
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleConfirmCreateFolder();
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          handleCancelCreateFolder();
                        }
                      }}
                      placeholder={
                        createFolderParentId
                          ? `نام زیرپوشه جدید در «${folderMap.get(createFolderParentId)?.name || ""}»...`
                          : "نام پوشه جدید..."
                      }
                      className="flex-1 min-w-0 bg-transparent outline-none text-xs"
                      style={{ color: fg }}
                    />
                    <button
                      type="button"
                      onClick={handleConfirmCreateFolder}
                      className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold cursor-pointer shrink-0"
                    >
                      ایجاد
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelCreateFolder}
                      className={`p-1 rounded-lg ${hoverBgClass} cursor-pointer shrink-0`}
                      style={{ color: fgMuted }}
                      title="انصراف"
                    >
                      <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              )}

              {/* Conditional Folder-Level Accounting Summary Strips (Model C - Strictly Separated) */}
              {hasAnyFolderLedger && (
                <div
                  className="px-4 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-xs"
                  style={{ borderColor: borderHairline, backgroundColor: cardSurface }}
                >
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: fg }}>
                      <ReceiptText className="h-3.5 w-3.5 text-emerald-500 shrink-0" strokeWidth={1.75} />
                      <span>خلاصه دخل و خرج پوشه</span>
                      <span className="text-[11px] font-mono tabular-nums opacity-65" style={{ color: fgMuted }}>
                        ({toPersianDigits(folderLedgerStats.ledgerNotesCount)} دفتر)
                      </span>
                    </span>

                    <span className="inline-flex items-center gap-1">
                      <span className="text-[11px]" style={{ color: fgMuted }}>ورودی کل:</span>
                      <span dir="ltr" className="font-mono tabular-nums font-bold text-emerald-500">
                        +{formatToman(folderLedgerStats.totalIncome, { includeUnit: false })}
                      </span>
                      <span className="text-[10px]" style={{ color: fgMuted }}>تومان</span>
                    </span>

                    <span className="inline-flex items-center gap-1">
                      <span className="text-[11px]" style={{ color: fgMuted }}>خروجی کل:</span>
                      <span dir="ltr" className="font-mono tabular-nums font-bold text-rose-500">
                        −{formatToman(folderLedgerStats.totalExpense, { includeUnit: false })}
                      </span>
                      <span className="text-[10px]" style={{ color: fgMuted }}>تومان</span>
                    </span>

                    <span className="inline-flex items-center gap-1">
                      <span className="text-[11px]" style={{ color: fgMuted }}>تراز دخل و خرج:</span>
                      <span
                        dir="ltr"
                        className="font-mono tabular-nums font-extrabold"
                        style={{ color: folderLedgerStats.netBalance >= 0 ? "#10b981" : "#f43f5e" }}
                      >
                        {formatToman(folderLedgerStats.netBalance, { signed: true, includeUnit: false })}
                      </span>
                      <span className="text-[10px]" style={{ color: fgMuted }}>تومان</span>
                    </span>
                  </div>

                  {hasAnySubfolderAccounting && (
                    <button
                      type="button"
                      onClick={() => setIncludeSubfolderLedgers((prev) => !prev)}
                      className={`px-2 py-0.5 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${hoverBgClass}`}
                      style={{ borderColor: borderHairline, color: fgMuted }}
                    >
                      {includeSubfolderLedgers ? "همراه با زیرپوشه‌ها" : "فقط این پوشه"}
                    </button>
                  )}
                </div>
              )}

              {hasAnyFolderDebt && (
                <div
                  className="px-4 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-xs"
                  style={{ borderColor: borderHairline, backgroundColor: cardSurface }}
                >
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: fg }}>
                      <Scale className="h-3.5 w-3.5 text-amber-500 shrink-0" strokeWidth={1.75} />
                      <span>خلاصه طلب و بدهی پوشه</span>
                      <span className="text-[11px] font-mono tabular-nums opacity-65" style={{ color: fgMuted }}>
                        ({toPersianDigits(folderDebtStats.debtNotesCount)} دفتر)
                      </span>
                    </span>

                    <span className="inline-flex items-center gap-1">
                      <span className="text-[11px]" style={{ color: fgMuted }}>طلب باز کل:</span>
                      <span dir="ltr" className="font-mono tabular-nums font-bold text-emerald-500">
                        +{formatToman(folderDebtStats.openCredit, { includeUnit: false })}
                      </span>
                      <span className="text-[10px]" style={{ color: fgMuted }}>تومان</span>
                    </span>

                    <span className="inline-flex items-center gap-1">
                      <span className="text-[11px]" style={{ color: fgMuted }}>بدهی باز کل:</span>
                      <span dir="ltr" className="font-mono tabular-nums font-bold text-rose-500">
                        −{formatToman(folderDebtStats.openDebt, { includeUnit: false })}
                      </span>
                      <span className="text-[10px]" style={{ color: fgMuted }}>تومان</span>
                    </span>

                    <span className="inline-flex items-center gap-1">
                      <span className="text-[11px]" style={{ color: fgMuted }}>تراز خالص باز:</span>
                      <span
                        dir="ltr"
                        className="font-mono tabular-nums font-extrabold"
                        style={{ color: folderDebtStats.openNetBalance >= 0 ? "#10b981" : "#f43f5e" }}
                      >
                        {formatToman(folderDebtStats.openNetBalance, { signed: true, includeUnit: false })}
                      </span>
                      <span className="text-[10px]" style={{ color: fgMuted }}>تومان</span>
                    </span>

                    {folderDebtStats.openCount > 0 ? (
                      <span className="inline-flex items-center gap-1 text-amber-500 font-semibold text-[11px] font-mono tabular-nums">
                        {toPersianDigits(folderDebtStats.openCount)} مورد باز
                      </span>
                    ) : folderDebtStats.settledCount > 0 ? (
                      <span className="inline-flex items-center gap-1 text-emerald-500 font-semibold text-[11px]">
                        تسویه‌شده ✓
                      </span>
                    ) : null}
                  </div>

                  {!hasAnyFolderLedger && hasAnySubfolderAccounting && (
                    <button
                      type="button"
                      onClick={() => setIncludeSubfolderLedgers((prev) => !prev)}
                      className={`px-2 py-0.5 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${hoverBgClass}`}
                      style={{ borderColor: borderHairline, color: fgMuted }}
                    >
                      {includeSubfolderLedgers ? "همراه با زیرپوشه‌ها" : "فقط این پوشه"}
                    </button>
                  )}
                </div>
              )}

              {/* Search summary bar */}
              {isSearching && (
                <div
                  className="px-4 py-2 border-b flex items-center justify-between gap-2 text-xs"
                  style={{ borderColor: borderHairline, backgroundColor: cardSurface }}
                >
                  <span style={{ color: fgMuted }}>
                    نتایج جستجو برای «<strong style={{ color: fg }}>{searchQuery}</strong>» ·{" "}
                    <span className="font-mono tabular-nums">
                      {toPersianDigits(visibleFolders.length + visibleNotes.length)}
                    </span>{" "}
                    مورد
                  </span>
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className={`text-[11px] font-semibold cursor-pointer ${activeIndigoText}`}
                  >
                    پاک کردن جستجو
                  </button>
                </div>
              )}

              {/* Empty State */}
              {visibleFolders.length === 0 && visibleNotes.length === 0 ? (
                <div className="h-full min-h-[260px] flex flex-col items-center justify-center p-8 text-center space-y-4">
                  <div
                    className="h-12 w-12 rounded-2xl border flex items-center justify-center"
                    style={{ borderColor: borderHairline, backgroundColor: cardSurface }}
                  >
                    {isSearching ? (
                      <Search className="h-5 w-5 opacity-55" style={{ color: fgMuted }} strokeWidth={1.75} />
                    ) : (
                      <FolderOpen className="h-5 w-5 text-indigo-400" strokeWidth={1.75} />
                    )}
                  </div>
                  <div className="space-y-1 max-w-sm">
                    <h3 className="text-sm font-bold" style={{ color: fg }}>
                      {isSearching
                        ? "موردی مطابق جستجو پیدا نشد"
                        : `پوشه «${activeFolderLabel}» خالی است`}
                    </h3>
                    <p className="text-xs leading-relaxed opacity-75" style={{ color: fgMuted }}>
                      {isSearching
                        ? "عبارت دیگری را امتحان کنید یا جستجو را پاک کنید."
                        : "می‌توانید همین الان یک یادداشت جدید، یادداشت روزانه یا زیرپوشه بسازید."}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {isSearching ? (
                      <button
                        type="button"
                        onClick={() => setSearchQuery("")}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 transition-colors cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                        <span>پاک کردن جستجو</span>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={handleCreateTodayNote}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 transition-colors cursor-pointer"
                        >
                          <CalendarPlus className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>+ یادداشت امروز ({todayShamsiLabel})</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleCreateNote}
                          className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${hoverBgClass}`}
                          style={{ borderColor: borderHairline, color: fg }}
                        >
                          <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>+ یادداشت</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCreateLedgerNote(true)}
                          className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${hoverBgClass}`}
                          style={{ borderColor: borderHairline, color: fg }}
                        >
                          <ReceiptText className="h-3.5 w-3.5 text-emerald-500" strokeWidth={1.75} />
                          <span>+ دخل و خرج</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCreateDebtNote(false)}
                          className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${hoverBgClass}`}
                          style={{ borderColor: borderHairline, color: fg }}
                        >
                          <Scale className="h-3.5 w-3.5 text-amber-500" strokeWidth={1.75} />
                          <span>+ طلب و بدهی</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => startCreateFolder(targetFolderId, "main")}
                          className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${hoverBgClass}`}
                          style={{ borderColor: borderHairline, color: fg }}
                        >
                          <FolderPlus className="h-3.5 w-3.5 text-indigo-400" strokeWidth={1.75} />
                          <span>{currentFolder ? "+ زیرپوشه جدید" : "+ پوشه جدید"}</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ) : viewMode === "list" ? (
                /* DETAILS LIST VIEW (Windows Explorer Details View) */
                <div className="min-w-0">
                  {/* Column Header */}
                  <div
                    className="grid grid-cols-12 items-center gap-2 px-4 py-2 border-b text-[11px] font-semibold sticky top-0 z-10"
                    style={{
                      borderColor: borderHairline,
                      backgroundColor: panelBg,
                      color: fgMuted,
                    }}
                  >
                    <div className="col-span-7 sm:col-span-5">نام</div>
                    <div className="hidden sm:block sm:col-span-4">توضیحات</div>
                    <div className="col-span-4 sm:col-span-2 text-left sm:text-right">آخرین ویرایش</div>
                    <div className="col-span-1 text-left"></div>
                  </div>

                  <div className="divide-y" style={{ borderColor: borderHairline }}>
                    {/* 1. Subfolders First */}
                    {visibleFolders.map((folder) => {
                      const stats = directCounts.byFolder[folder.id] || {
                        notes: 0,
                        subfolders: 0,
                        total: 0,
                      };
                      const isRenaming = renamingFolderId === folder.id && renameFolderSource === "main";
                      const isDraggingThis =
                        draggedItem?.type === "folder" && draggedItem.id === folder.id;
                      const isDropHere =
                        dropTarget?.kind === "folder" && dropTarget.id === folder.id;
                      const menuKey = `main-folder:${folder.id}`;
                      const modDate = toPersianDigits(
                        toShamsiShort(new Date(folder.updated_at || folder.created_at))
                      );
                      const modFull = toShamsi(new Date(folder.updated_at || folder.created_at));

                      const summaryParts: string[] = [];
                      if (stats.subfolders > 0) {
                        summaryParts.push(`${toPersianDigits(stats.subfolders)} زیرپوشه`);
                      }
                      if (stats.notes > 0) {
                        summaryParts.push(`${toPersianDigits(stats.notes)} یادداشت`);
                      }
                      const summaryText =
                        summaryParts.length > 0 ? summaryParts.join(" · ") : "پوشه خالی";

                      return (
                        <div
                          key={folder.id}
                          draggable={!isRenaming}
                          onDragStart={(e) => {
                            if (isRenaming) return;
                            e.stopPropagation();
                            setDraggedItem({ type: "folder", id: folder.id });
                            e.dataTransfer.effectAllowed = "move";
                            e.dataTransfer.setData("text/plain", `folder:${folder.id}`);
                          }}
                          onDragEnd={clearDragState}
                          onDragOver={(e) => {
                            if (!draggedItem) return;
                            if (draggedItem.type === "note") {
                              e.preventDefault();
                              e.dataTransfer.dropEffect = "move";
                              setDropTarget({ kind: "folder", id: folder.id, valid: true });
                            } else if (draggedItem.type === "folder") {
                              if (draggedItem.id === folder.id) return;
                              const valid = canMoveFolderToParent(
                                draggedItem.id,
                                folder.id,
                                folders
                              );
                              if (valid) {
                                e.preventDefault();
                                e.dataTransfer.dropEffect = "move";
                              } else {
                                e.dataTransfer.dropEffect = "none";
                              }
                              setDropTarget({ kind: "folder", id: folder.id, valid });
                            }
                          }}
                          onDragLeave={() => {
                            if (dropTarget?.kind === "folder" && dropTarget.id === folder.id) {
                              setDropTarget(null);
                            }
                          }}
                          onDrop={(e) => {
                            if (!draggedItem) return;
                            e.preventDefault();
                            e.stopPropagation();
                            if (draggedItem.type === "note") {
                              handleMoveNoteToFolder(draggedItem.id, folder.id);
                            } else if (
                              draggedItem.type === "folder" &&
                              canMoveFolderToParent(draggedItem.id, folder.id, folders)
                            ) {
                              onMoveFolder(draggedItem.id, folder.id);
                            }
                            clearDragState();
                          }}
                          onClick={() => !isRenaming && handleSelectFolder(folder.id)}
                          className={`group grid grid-cols-12 items-center gap-2 px-4 py-2.5 text-xs transition-colors cursor-pointer ${
                            isDraggingThis ? "opacity-40" : ""
                          } ${
                            isDropHere
                              ? dropTarget.valid
                                ? "bg-indigo-500/15 text-indigo-300"
                                : "bg-rose-500/10 text-rose-400"
                              : hoverBgClass
                          }`}
                          style={{ borderColor: borderHairline }}
                        >
                          <div className="col-span-7 sm:col-span-5 flex items-center gap-2.5 min-w-0">
                            <Folder
                              className="h-4 w-4 text-indigo-400 fill-indigo-400/15 shrink-0"
                              strokeWidth={1.75}
                            />
                            {isRenaming ? (
                              <div
                                className="flex items-center gap-1 flex-1 min-w-0"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  ref={mainRenameFolderInputRef}
                                  type="text"
                                  value={renamingFolderName}
                                  onChange={(e) => setRenamingFolderName(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      handleConfirmRenameFolder();
                                    } else if (e.key === "Escape") {
                                      e.preventDefault();
                                      setRenamingFolderId(null);
                                      setRenamingFolderName("");
                                    }
                                  }}
                                  className="flex-1 min-w-0 px-2 py-0.5 rounded-lg border border-indigo-500/40 bg-transparent outline-none text-xs"
                                  style={{ color: fg }}
                                />
                                <button
                                  type="button"
                                  onClick={handleConfirmRenameFolder}
                                  className="p-1 rounded-md bg-indigo-600 text-white cursor-pointer"
                                  title="ذخیره"
                                >
                                  <Check className="h-3 w-3" strokeWidth={1.75} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRenamingFolderId(null);
                                    setRenamingFolderName("");
                                  }}
                                  className={`p-1 rounded-md ${hoverBgClass} cursor-pointer`}
                                  style={{ color: fgMuted }}
                                  title="انصراف"
                                >
                                  <X className="h-3 w-3" strokeWidth={1.75} />
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="font-semibold truncate" style={{ color: fg }}>
                                  {folder.name}
                                </span>
                                {folder.is_pinned && (
                                  <Pin
                                    className="h-3 w-3 text-indigo-400 shrink-0"
                                    strokeWidth={1.75}
                                  />
                                )}
                              </div>
                            )}
                          </div>

                          <div
                            className="hidden sm:block sm:col-span-4 text-[11px] truncate opacity-75"
                            style={{ color: fgMuted }}
                          >
                            {summaryText}
                          </div>

                          <div
                            className="col-span-4 sm:col-span-2 text-[11px] font-mono tabular-nums opacity-70 truncate text-left sm:text-right"
                            style={{ color: fgMuted }}
                            title={modFull}
                          >
                            {modDate}
                          </div>

                          <div className="col-span-1 flex items-center justify-end">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openMenuAtTrigger(menuKey, "folder", folder.id, e.currentTarget);
                              }}
                              className={`p-1.5 rounded-lg transition-opacity cursor-pointer ${hoverBgClass} ${
                                contextMenu?.key === menuKey
                                  ? "opacity-100"
                                  : "opacity-80 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100"
                              }`}
                              style={{ color: fgMuted }}
                              title="عملیات پوشه"
                            >
                              <MoreHorizontal className="h-4 w-4" strokeWidth={1.75} />
                            </button>
                          </div>
                        </div>
                      );
                    })}

                    {/* 2. Note Files */}
                    {visibleNotes.map((note) => {
                      const isRenaming = renamingNoteId === note.id;
                      const isDraggingNote =
                        draggedItem?.type === "note" && draggedItem.id === note.id;
                      const nType = normalizeNoteType(note.note_type);
                      const isLedger = nType === "ledger";
                      const isDebt = nType === "debt";
                      const ledgerSummary = isLedger
                        ? computeLedgerSummary(note.ledger_items)
                        : null;
                      const debtSummary = isDebt
                        ? computeDebtSummary(note.ledger_items)
                        : null;
                      const isDebtSettledPill = Boolean(
                        debtSummary &&
                          ((debtSummary.totalCount > 0 && debtSummary.openCount === 0) ||
                            (debtSummary.settledCount >= 1 && debtSummary.openNetBalance === 0))
                      );
                      const stats = getChecklistStats(note.content);
                      const resolvedFid = resolveNoteFolderId(note, folders);
                      const folderLabel = resolvedFid
                        ? folderMap.get(resolvedFid)?.name || "همه یادداشت‌ها"
                        : "همه یادداشت‌ها";
                      const menuKey = `main-note:${note.id}`;
                      const modDate = toPersianDigits(toShamsiShort(new Date(note.updated_at)));
                      const modTime = formatShamsiTime(note.updated_at);
                      const modFull = `${toShamsi(new Date(note.updated_at))} · ${modTime}`;

                      const metaParts: string[] = [];
                      if (isAtAllNotes || isSearching) {
                        metaParts.push(folderLabel);
                      }
                      if (isLedger && ledgerSummary) {
                        metaParts.push("دخل و خرج");
                        metaParts.push(`${toPersianDigits(ledgerSummary.totalCount)} ردیف`);
                      } else if (isDebt && debtSummary) {
                        metaParts.push("طلب و بدهی");
                        metaParts.push(`${toPersianDigits(debtSummary.totalCount)} ردیف`);
                        if (debtSummary.openCount > 0) {
                          metaParts.push(`${toPersianDigits(debtSummary.openCount)} باز`);
                        }
                      } else {
                        if (stats.hasChecklist) {
                          metaParts.push(
                            `چک‌لیست ${toPersianDigits(stats.done)}/${toPersianDigits(stats.total)}`
                          );
                        }
                        metaParts.push(getContentSnippet(note.content, 48));
                      }

                      return (
                        <div
                          key={note.id}
                          ref={(el) => {
                            if (el) {
                              noteRowRefs.current.set(note.id, el);
                            } else {
                              noteRowRefs.current.delete(note.id);
                            }
                          }}
                          draggable={!isRenaming}
                          onDragStart={(e) => {
                            if (isRenaming) return;
                            setDraggedItem({ type: "note", id: note.id });
                            e.dataTransfer.effectAllowed = "move";
                            e.dataTransfer.setData("text/plain", `note:${note.id}`);
                          }}
                          onDragEnd={clearDragState}
                          onClick={() => !isRenaming && selectNote(note)}
                          className={`group grid grid-cols-12 items-center gap-2 px-4 py-2.5 text-xs transition-colors cursor-pointer ${
                            isDraggingNote ? "opacity-40" : ""
                          } ${
                            selectedListNoteId === note.id
                              ? "ring-1 ring-inset ring-indigo-500/60 bg-indigo-500/[0.08]"
                              : hoverBgClass
                          }`}
                          style={{ borderColor: borderHairline }}
                        >
                          <div className="col-span-7 sm:col-span-5 flex items-center gap-2.5 min-w-0">
                            {isLedger ? (
                              <ReceiptText
                                className="h-4 w-4 shrink-0 text-emerald-500"
                                strokeWidth={1.75}
                              />
                            ) : isDebt ? (
                              <Scale
                                className="h-4 w-4 shrink-0 text-amber-500"
                                strokeWidth={1.75}
                              />
                            ) : (
                              <FileText
                                className={`h-4 w-4 shrink-0 ${
                                  note.is_pinned ? "text-indigo-400" : ""
                                }`}
                                style={note.is_pinned ? undefined : { color: fgMuted }}
                                strokeWidth={1.75}
                              />
                            )}
                            {isRenaming ? (
                              <div
                                className="flex items-center gap-1 flex-1 min-w-0"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  ref={mainRenameNoteInputRef}
                                  type="text"
                                  value={renamingNoteTitle}
                                  onChange={(e) => {
                                    const input = e.currentTarget;
                                    const selStart = input.selectionStart;
                                    const selEnd = input.selectionEnd;
                                    const normalized = normalizeJalaliDatesInTitle(input.value);
                                    setRenamingNoteTitle(normalized);
                                    if (normalized !== input.value && selStart !== null && selEnd !== null) {
                                      requestAnimationFrame(() => {
                                        const target = mainRenameNoteInputRef.current ?? input;
                                        if (document.activeElement === target) {
                                          target.setSelectionRange(selStart, selEnd);
                                        }
                                      });
                                    }
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      handleConfirmRenameNote();
                                    } else if (e.key === "Escape") {
                                      e.preventDefault();
                                      setRenamingNoteId(null);
                                      setRenamingNoteTitle("");
                                    }
                                  }}
                                  className="flex-1 min-w-0 px-2 py-0.5 rounded-lg border border-indigo-500/40 bg-transparent outline-none text-xs"
                                  style={{ color: fg }}
                                />
                                <button
                                  type="button"
                                  onClick={handleConfirmRenameNote}
                                  className="p-1 rounded-md bg-indigo-600 text-white cursor-pointer"
                                  title="ذخیره"
                                >
                                  <Check className="h-3 w-3" strokeWidth={1.75} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRenamingNoteId(null);
                                    setRenamingNoteTitle("");
                                  }}
                                  className={`p-1 rounded-md ${hoverBgClass} cursor-pointer`}
                                  style={{ color: fgMuted }}
                                  title="انصراف"
                                >
                                  <X className="h-3 w-3" strokeWidth={1.75} />
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                <span
                                  className={`truncate ${note.is_bold ? "font-bold" : "font-medium"}`}
                                  style={{ color: fg }}
                                >
                                  {normalizeJalaliDatesInTitle(note.title) || "بدون عنوان"}
                                </span>
                                {note.is_pinned && (
                                  <Pin
                                    className="h-3 w-3 text-amber-500 fill-amber-500 shrink-0"
                                    strokeWidth={1.75}
                                  />
                                )}
                                {isLedger && ledgerSummary && (
                                  <span
                                    dir="ltr"
                                    className={`sm:hidden inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums font-bold shrink-0 ${
                                      ledgerSummary.netBalance >= 0
                                        ? "bg-emerald-500/10 text-emerald-500"
                                        : "bg-rose-500/10 text-rose-500"
                                    }`}
                                  >
                                    {formatToman(ledgerSummary.netBalance, { signed: true })}
                                  </span>
                                )}
                                {isDebt && debtSummary && (
                                  isDebtSettledPill ? (
                                    <span className="sm:hidden inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 bg-emerald-500/10 text-emerald-500">
                                      تسویه‌شده ✓
                                    </span>
                                  ) : (
                                    <span
                                      dir="ltr"
                                      className={`sm:hidden inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums font-bold shrink-0 ${
                                        debtSummary.openNetBalance >= 0
                                          ? "bg-emerald-500/10 text-emerald-500"
                                          : "bg-rose-500/10 text-rose-500"
                                      }`}
                                    >
                                      {formatToman(debtSummary.openNetBalance, { signed: true })}
                                    </span>
                                  )
                                )}
                              </div>
                            )}
                          </div>

                          <div
                            className="hidden sm:flex sm:col-span-4 items-center gap-2 text-[11px] min-w-0"
                            style={{ color: fgMuted }}
                          >
                            {isLedger && ledgerSummary && (
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono tabular-nums font-bold shrink-0 ${
                                  ledgerSummary.netBalance >= 0
                                    ? "bg-emerald-500/10 text-emerald-500"
                                    : "bg-rose-500/10 text-rose-500"
                                }`}
                              >
                                <span className="font-sans font-medium text-[10px] opacity-80">تراز:</span>
                                <span dir="ltr">
                                  {formatToman(ledgerSummary.netBalance, { signed: true })}
                                </span>
                              </span>
                            )}
                            {isDebt && debtSummary && (
                              isDebtSettledPill ? (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-semibold shrink-0 bg-emerald-500/10 text-emerald-500">
                                  تسویه‌شده ✓
                                </span>
                              ) : (
                                <span
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono tabular-nums font-bold shrink-0 ${
                                    debtSummary.openNetBalance >= 0
                                      ? "bg-emerald-500/10 text-emerald-500"
                                      : "bg-rose-500/10 text-rose-500"
                                  }`}
                                >
                                  <span className="font-sans font-medium text-[10px] opacity-80">باز:</span>
                                  <span dir="ltr">
                                    {formatToman(debtSummary.openNetBalance, { signed: true })}
                                  </span>
                                </span>
                              )
                            )}
                            <span className="truncate opacity-75">
                              {metaParts.join(" · ")}
                            </span>
                          </div>

                          <div
                            className="col-span-4 sm:col-span-2 text-[11px] font-mono tabular-nums opacity-70 truncate text-left sm:text-right"
                            style={{ color: fgMuted }}
                            title={modFull}
                          >
                            {modDate}
                            <span className="hidden lg:inline opacity-75"> · {modTime}</span>
                          </div>

                          <div className="col-span-1 flex items-center justify-end">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openMenuAtTrigger(menuKey, "note", note.id, e.currentTarget);
                              }}
                              className={`p-1.5 rounded-lg transition-opacity cursor-pointer ${hoverBgClass} ${
                                contextMenu?.key === menuKey
                                  ? "opacity-100"
                                  : "opacity-80 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100"
                              }`}
                              style={{ color: fgMuted }}
                              title="عملیات یادداشت"
                            >
                              <MoreHorizontal className="h-4 w-4" strokeWidth={1.75} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                /* GRID / TILE VIEW (Windows Explorer Icons View) */
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 p-4">
                  {/* 1. Subfolder Tiles */}
                  {visibleFolders.map((folder) => {
                    const stats = directCounts.byFolder[folder.id] || {
                      notes: 0,
                      subfolders: 0,
                      total: 0,
                    };
                    const isRenaming = renamingFolderId === folder.id && renameFolderSource === "main";
                    const isDraggingThis =
                      draggedItem?.type === "folder" && draggedItem.id === folder.id;
                    const isDropHere =
                      dropTarget?.kind === "folder" && dropTarget.id === folder.id;
                    const menuKey = `main-folder:${folder.id}`;
                    const modDate = toPersianDigits(
                      toShamsiShort(new Date(folder.updated_at || folder.created_at))
                    );

                    return (
                      <div
                        key={folder.id}
                        draggable={!isRenaming}
                        onDragStart={(e) => {
                          if (isRenaming) return;
                          e.stopPropagation();
                          setDraggedItem({ type: "folder", id: folder.id });
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", `folder:${folder.id}`);
                        }}
                        onDragEnd={clearDragState}
                        onDragOver={(e) => {
                          if (!draggedItem) return;
                          if (draggedItem.type === "note") {
                            e.preventDefault();
                            e.dataTransfer.dropEffect = "move";
                            setDropTarget({ kind: "folder", id: folder.id, valid: true });
                          } else if (draggedItem.type === "folder") {
                            if (draggedItem.id === folder.id) return;
                            const valid = canMoveFolderToParent(draggedItem.id, folder.id, folders);
                            if (valid) {
                              e.preventDefault();
                              e.dataTransfer.dropEffect = "move";
                            } else {
                              e.dataTransfer.dropEffect = "none";
                            }
                            setDropTarget({ kind: "folder", id: folder.id, valid });
                          }
                        }}
                        onDragLeave={() => {
                          if (dropTarget?.kind === "folder" && dropTarget.id === folder.id) {
                            setDropTarget(null);
                          }
                        }}
                        onDrop={(e) => {
                          if (!draggedItem) return;
                          e.preventDefault();
                          e.stopPropagation();
                          if (draggedItem.type === "note") {
                            handleMoveNoteToFolder(draggedItem.id, folder.id);
                          } else if (
                            draggedItem.type === "folder" &&
                            canMoveFolderToParent(draggedItem.id, folder.id, folders)
                          ) {
                            onMoveFolder(draggedItem.id, folder.id);
                          }
                          clearDragState();
                        }}
                        onClick={() => !isRenaming && handleSelectFolder(folder.id)}
                        className={`group rounded-xl border p-3.5 flex flex-col justify-between gap-3 transition-colors cursor-pointer min-h-[124px] ${
                          isDraggingThis ? "opacity-40" : ""
                        } ${
                          isDropHere
                            ? dropTarget.valid
                              ? "border-dashed border-indigo-400 bg-indigo-500/15"
                              : "border-dashed border-rose-500/60 bg-rose-500/10"
                            : hoverBgClass
                        }`}
                        style={{
                          borderColor: isDropHere ? undefined : borderHairline,
                          backgroundColor: isDropHere ? undefined : cardSurface,
                        }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <Folder
                            className="h-7 w-7 text-indigo-400 fill-indigo-400/15 shrink-0"
                            strokeWidth={1.75}
                          />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openMenuAtTrigger(menuKey, "folder", folder.id, e.currentTarget);
                            }}
                            className={`p-1 rounded-lg transition-opacity cursor-pointer ${hoverBgClass} ${
                              contextMenu?.key === menuKey
                                ? "opacity-100"
                                : "opacity-80 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100"
                            }`}
                            style={{ color: fgMuted }}
                            title="عملیات پوشه"
                          >
                            <MoreHorizontal className="h-4 w-4" strokeWidth={1.75} />
                          </button>
                        </div>

                        <div className="space-y-1 min-w-0">
                          {isRenaming ? (
                            <div
                              className="flex items-center gap-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                ref={mainRenameFolderInputRef}
                                type="text"
                                value={renamingFolderName}
                                onChange={(e) => setRenamingFolderName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    handleConfirmRenameFolder();
                                  } else if (e.key === "Escape") {
                                    e.preventDefault();
                                    setRenamingFolderId(null);
                                    setRenamingFolderName("");
                                  }
                                }}
                                className="flex-1 min-w-0 px-2 py-0.5 rounded-lg border border-indigo-500/40 bg-transparent outline-none text-xs"
                                style={{ color: fg }}
                              />
                              <button
                                type="button"
                                onClick={handleConfirmRenameFolder}
                                className="p-1 rounded-md bg-indigo-600 text-white cursor-pointer"
                              >
                                <Check className="h-3 w-3" strokeWidth={1.75} />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5 min-w-0">
                              <div className="text-xs font-bold truncate" style={{ color: fg }}>
                                {folder.name}
                              </div>
                              {folder.is_pinned && (
                                <Pin
                                  className="h-3 w-3 text-indigo-400 shrink-0"
                                  strokeWidth={1.75}
                                />
                              )}
                            </div>
                          )}

                          <div
                            className="flex items-center justify-between gap-2 text-[11px] opacity-75"
                            style={{ color: fgMuted }}
                          >
                            <span className="truncate font-mono tabular-nums">
                              {toPersianDigits(stats.total)} مورد
                            </span>
                            <span className="font-mono tabular-nums shrink-0">{modDate}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {/* 2. Note Tiles */}
                  {visibleNotes.map((note) => {
                    const isRenaming = renamingNoteId === note.id;
                    const isDraggingNote =
                      draggedItem?.type === "note" && draggedItem.id === note.id;
                    const nType = normalizeNoteType(note.note_type);
                    const isLedger = nType === "ledger";
                    const isDebt = nType === "debt";
                    const ledgerSummary = isLedger
                      ? computeLedgerSummary(note.ledger_items)
                      : null;
                    const debtSummary = isDebt
                      ? computeDebtSummary(note.ledger_items)
                      : null;
                    const isDebtSettledPill = Boolean(
                      debtSummary &&
                        ((debtSummary.totalCount > 0 && debtSummary.openCount === 0) ||
                          (debtSummary.settledCount >= 1 && debtSummary.openNetBalance === 0))
                    );
                    const stats = getChecklistStats(note.content);
                    const menuKey = `main-note:${note.id}`;
                    const modDate = toPersianDigits(toShamsiShort(new Date(note.updated_at)));
                    const snippet =
                      isLedger && ledgerSummary
                        ? `دخل و خرج · ${toPersianDigits(ledgerSummary.totalCount)} ردیف`
                        : isDebt && debtSummary
                          ? `طلب و بدهی · ${toPersianDigits(debtSummary.totalCount)} ردیف`
                          : stats.hasChecklist
                            ? `چک‌لیست ${toPersianDigits(stats.done)}/${toPersianDigits(stats.total)}`
                            : getContentSnippet(note.content, 36);

                    return (
                      <div
                        key={note.id}
                        ref={(el) => {
                          if (el) {
                            noteRowRefs.current.set(note.id, el);
                          } else {
                            noteRowRefs.current.delete(note.id);
                          }
                        }}
                        draggable={!isRenaming}
                        onDragStart={(e) => {
                          if (isRenaming) return;
                          setDraggedItem({ type: "note", id: note.id });
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", `note:${note.id}`);
                        }}
                        onDragEnd={clearDragState}
                        onClick={() => !isRenaming && selectNote(note)}
                        className={`group rounded-xl border p-3.5 flex flex-col justify-between gap-3 transition-colors cursor-pointer min-h-[124px] ${
                          isDraggingNote ? "opacity-40" : ""
                        } ${
                          selectedListNoteId === note.id
                            ? "ring-1 ring-indigo-500/70 bg-indigo-500/[0.08]"
                            : hoverBgClass
                        }`}
                        style={{
                          borderColor:
                            selectedListNoteId === note.id ? "rgba(99,102,241,0.55)" : borderHairline,
                          backgroundColor:
                            selectedListNoteId === note.id ? undefined : cardSurface,
                        }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            {isLedger ? (
                              <ReceiptText
                                className="h-7 w-7 shrink-0 text-emerald-500"
                                strokeWidth={1.75}
                              />
                            ) : isDebt ? (
                              <Scale
                                className="h-7 w-7 shrink-0 text-amber-500"
                                strokeWidth={1.75}
                              />
                            ) : (
                              <FileText
                                className={`h-7 w-7 shrink-0 ${
                                  note.is_pinned ? "text-indigo-400" : ""
                                }`}
                                style={note.is_pinned ? undefined : { color: fgMuted }}
                                strokeWidth={1.75}
                              />
                            )}
                            {note.is_pinned && (
                              <Pin
                                className="h-3.5 w-3.5 text-amber-500 fill-amber-500 shrink-0"
                                strokeWidth={1.75}
                              />
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openMenuAtTrigger(menuKey, "note", note.id, e.currentTarget);
                            }}
                            className={`p-1 rounded-lg transition-opacity cursor-pointer ${hoverBgClass} ${
                              contextMenu?.key === menuKey
                                ? "opacity-100"
                                : "opacity-80 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100"
                            }`}
                            style={{ color: fgMuted }}
                            title="عملیات یادداشت"
                          >
                            <MoreHorizontal className="h-4 w-4" strokeWidth={1.75} />
                          </button>
                        </div>

                        <div className="space-y-1 min-w-0">
                          {isRenaming ? (
                            <div
                              className="flex items-center gap-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                ref={mainRenameNoteInputRef}
                                type="text"
                                value={renamingNoteTitle}
                                onChange={(e) => {
                                  const input = e.currentTarget;
                                  const selStart = input.selectionStart;
                                  const selEnd = input.selectionEnd;
                                  const normalized = normalizeJalaliDatesInTitle(input.value);
                                  setRenamingNoteTitle(normalized);
                                  if (normalized !== input.value && selStart !== null && selEnd !== null) {
                                    requestAnimationFrame(() => {
                                      const target = mainRenameNoteInputRef.current ?? input;
                                      if (document.activeElement === target) {
                                        target.setSelectionRange(selStart, selEnd);
                                      }
                                    });
                                  }
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    handleConfirmRenameNote();
                                  } else if (e.key === "Escape") {
                                    e.preventDefault();
                                    setRenamingNoteId(null);
                                    setRenamingNoteTitle("");
                                  }
                                }}
                                className="flex-1 min-w-0 px-2 py-0.5 rounded-lg border border-indigo-500/40 bg-transparent outline-none text-xs"
                                style={{ color: fg }}
                              />
                              <button
                                type="button"
                                onClick={handleConfirmRenameNote}
                                className="p-1 rounded-md bg-indigo-600 text-white cursor-pointer"
                              >
                                <Check className="h-3 w-3" strokeWidth={1.75} />
                              </button>
                            </div>
                          ) : (
                            <div className="text-xs font-bold truncate" style={{ color: fg }}>
                              {normalizeJalaliDatesInTitle(note.title) || "بدون عنوان"}
                            </div>
                          )}

                          {isLedger && ledgerSummary && (
                            <div
                              dir="ltr"
                              className={`text-[11px] font-mono tabular-nums font-bold truncate text-right ${
                                ledgerSummary.netBalance >= 0 ? "text-emerald-500" : "text-rose-500"
                              }`}
                            >
                              {formatToman(ledgerSummary.netBalance, { signed: true })}
                            </div>
                          )}

                          {isDebt && debtSummary && (
                            isDebtSettledPill ? (
                              <div className="text-[11px] font-semibold text-emerald-500 truncate">
                                تسویه‌شده ✓
                              </div>
                            ) : (
                              <div
                                dir="ltr"
                                className={`text-[11px] font-mono tabular-nums font-bold truncate text-right ${
                                  debtSummary.openNetBalance >= 0 ? "text-emerald-500" : "text-rose-500"
                                }`}
                              >
                                {formatToman(debtSummary.openNetBalance, { signed: true })}
                              </div>
                            )
                          )}

                          <div
                            className="flex items-center justify-between gap-2 text-[11px] opacity-75"
                            style={{ color: fgMuted }}
                          >
                            <span className="truncate">{snippet}</span>
                            <span className="font-mono tabular-nums shrink-0">{modDate}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* SPACIOUS ZEN EDITOR VIEW */
            <>
              {/* Editor Toolbar */}
              <div
                className="px-4 py-2.5 flex items-center justify-between gap-2 border-b shrink-0 flex-wrap"
                style={{ borderColor: borderHairline }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {isFullscreen && (
                    <div className="flex items-center gap-2 text-xs font-semibold min-w-0">
                      <Notebook className="h-4 w-4 text-indigo-400 shrink-0" strokeWidth={1.75} />
                      <span className="truncate max-w-[140px] sm:max-w-xs" style={{ color: fg }}>
                        {draftTitle || "بدون عنوان"}
                      </span>
                    </div>
                  )}

                  {/* Quick Folder Selector / Mover */}
                  <div className="relative" ref={folderPickerRef}>
                    <button
                      type="button"
                      onClick={() => setIsFolderPickerOpen((prev) => !prev)}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer max-w-[180px] ${
                        activeNoteResolvedFolderId ? activeIndigoChip : hoverBgClass
                      }`}
                      style={
                        activeNoteResolvedFolderId
                          ? undefined
                          : {
                              borderColor: borderHairline,
                              backgroundColor: inputBg,
                              color: fgMuted,
                            }
                      }
                      title={`مسیر پوشه: ${activeNoteFolderPath} (کلیک برای تغییر پوشه)`}
                    >
                      {activeNoteResolvedFolderId ? (
                        <Folder className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                      ) : (
                        <FolderOpen className="h-3.5 w-3.5 shrink-0 text-indigo-400" strokeWidth={1.75} />
                      )}
                      <span className="truncate">{activeNoteFolderName}</span>
                      <ChevronDown className="h-3 w-3 shrink-0 opacity-75" strokeWidth={1.75} />
                    </button>

                    <AnimatePresence>
                      {isFolderPickerOpen && (
                        <motion.div
                          initial={{ opacity: 0, y: 6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: 4 }}
                          transition={{ duration: 0.14 }}
                          className="absolute right-0 top-full mt-1.5 w-60 rounded-xl border shadow-xl z-50 p-1.5 space-y-0.5 max-h-64 overflow-y-auto"
                          style={{ backgroundColor: sidebarBg, borderColor: borderHairline }}
                        >
                          <div className="px-2 py-1 text-[10px] font-semibold" style={{ color: fgMuted }}>
                            تغییر پوشه یادداشت:
                          </div>
                          <button
                            type="button"
                            onClick={() => handleMoveActiveNoteFolder(null)}
                            className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                              activeNoteResolvedFolderId === null
                                ? `${activeIndigoChip} font-semibold`
                                : hoverBgClass
                            }`}
                            style={activeNoteResolvedFolderId === null ? undefined : { color: fg }}
                          >
                            <span className="flex items-center gap-2 truncate">
                              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-indigo-400" strokeWidth={1.75} />
                              <span className="truncate">همه یادداشت‌ها (پیش‌فرض)</span>
                            </span>
                            {activeNoteResolvedFolderId === null && (
                              <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                            )}
                          </button>

                          {fullFolderTree.map((node) => {
                            const selected = activeNoteResolvedFolderId === node.folder.id;
                            return (
                              <button
                                key={node.folder.id}
                                type="button"
                                onClick={() => handleMoveActiveNoteFolder(node.folder.id)}
                                className={`w-full flex items-center justify-between gap-2 py-1.5 pl-2.5 rounded-lg text-xs transition-colors cursor-pointer ${
                                  selected ? `${activeIndigoChip} font-semibold` : hoverBgClass
                                }`}
                                style={{
                                  ...(selected ? undefined : { color: fg }),
                                  paddingRight: `${10 + node.depth * 14}px`,
                                }}
                                title={node.pathNames.join(" / ")}
                              >
                                <span className="flex items-center gap-1.5 truncate">
                                  {node.hasChildren ? (
                                    <FolderOpen
                                      className="h-3.5 w-3.5 shrink-0 text-indigo-400"
                                      strokeWidth={1.75}
                                    />
                                  ) : (
                                    <Folder
                                      className="h-3.5 w-3.5 shrink-0 text-indigo-400/85"
                                      strokeWidth={1.75}
                                    />
                                  )}
                                  <span className="truncate">{node.folder.name}</span>
                                </span>
                                {selected && <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />}
                              </button>
                            );
                          })}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>

                {/* Immutable Type Indicator & Actions */}
                <div className="flex items-center gap-1 sm:gap-1.5 mr-auto flex-wrap">
                  {/* Static Read-Only Note Type Badge (locked after creation) */}
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold shrink-0 select-none cursor-default ${
                      draftNoteType === "debt"
                        ? isDark
                          ? "border-amber-500/30 bg-amber-500/12 text-amber-400"
                          : "border-amber-300 bg-amber-50 text-amber-700"
                        : draftNoteType === "ledger"
                          ? isDark
                            ? "border-emerald-500/30 bg-emerald-500/12 text-emerald-400"
                            : "border-emerald-300 bg-emerald-50 text-emerald-700"
                          : isDark
                            ? "border-indigo-500/30 bg-indigo-500/12 text-indigo-300"
                            : "border-indigo-200 bg-indigo-50 text-indigo-700"
                    }`}
                    title="نوع یادداشت پس از ایجاد ثابت است"
                  >
                    {draftNoteType === "debt" ? (
                      <>
                        <Scale className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                        <span>طلب و بدهی</span>
                      </>
                    ) : draftNoteType === "ledger" ? (
                      <>
                        <ReceiptText className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                        <span>دخل و خرج</span>
                      </>
                    ) : (
                      <>
                        <FileText className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                        <span>متن</span>
                      </>
                    )}
                  </span>

                  {draftNoteType === "text" && (
                    <>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={handleInsertTimestamp}
                        className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all hover:bg-amber-500/15 text-amber-500 cursor-pointer border border-amber-500/30"
                        title="درج تاریخ و ساعت فعلی در موقعیت مکان‌نما"
                      >
                        <Clock className="h-3.5 w-3.5" strokeWidth={1.75} />
                        <span className="hidden sm:inline text-[11px]">زمان فعلی</span>
                      </button>

                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={handleOpenTimerModal}
                        className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer border ${
                          isDark
                            ? "hover:bg-indigo-500/15 text-indigo-300 border-indigo-500/30"
                            : "hover:bg-indigo-50 text-indigo-700 border-indigo-200"
                        }`}
                        title="درج تایمر شمارش معکوس در موقعیت مکان‌نما"
                      >
                        <Timer className="h-3.5 w-3.5" strokeWidth={1.75} />
                        <span className="hidden sm:inline text-[11px]">تایمر</span>
                      </button>

                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={handleInsertChecklist}
                        className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all hover:bg-amber-500/15 text-amber-500 cursor-pointer border border-amber-500/30"
                        title="درج سطر چک‌لیست جدید"
                      >
                        <ListTodo className="h-3.5 w-3.5" strokeWidth={1.75} />
                        <span className="hidden sm:inline text-[11px]">چک‌لیست</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => switchInteractiveMode(!interactiveMode)}
                        className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer border ${
                          interactiveMode
                            ? "bg-amber-500 text-white border-amber-500"
                            : `${hoverBgClass} text-amber-500`
                        }`}
                        style={interactiveMode ? undefined : { borderColor: borderHairline }}
                        title={interactiveMode ? "بازگشت به ویرایشگر متنی" : "حالت مطالعه و تیک‌زدن چک‌لیست"}
                      >
                        {interactiveMode ? (
                          <Edit3 className="h-3.5 w-3.5" strokeWidth={1.75} />
                        ) : (
                          <CheckSquare className="h-3.5 w-3.5" strokeWidth={1.75} />
                        )}
                        <span className="hidden sm:inline text-[11px]">
                          {interactiveMode ? "ویرایش" : "تیک‌زدن"}
                        </span>
                      </button>
                    </>
                  )}

                  <div
                    className="h-4 w-[1px] mx-0.5"
                    style={{ backgroundColor: borderHairline }}
                  />

                  <button
                    type="button"
                    onClick={handleOpenHistory}
                    className={`relative p-1.5 rounded-lg transition-colors cursor-pointer ${hoverBgClass} flex items-center gap-1`}
                    style={{ color: historyVersions.length > 0 ? "#f59e0b" : fgMuted }}
                    title="تاریخچه تغییرات و بازگردانی نسخه‌ها"
                  >
                    <History className="h-4 w-4" strokeWidth={1.75} />
                    {historyVersions.length > 0 && (
                      <span className="text-[10px] font-mono tabular-nums font-bold px-1 rounded bg-amber-500/15 text-amber-500">
                        {toPersianDigits(historyVersions.length)}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsFullscreen((prev) => !prev)}
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                      isFullscreen ? "bg-indigo-500/15 text-indigo-400" : hoverBgClass
                    }`}
                    style={{ color: isFullscreen ? "#818cf8" : fgMuted }}
                    title={isFullscreen ? "خروج از حالت تمام‌صفحه" : "حالت تمرکز تمام‌صفحه"}
                  >
                    {isFullscreen ? (
                      <Minimize2 className="h-4 w-4" strokeWidth={1.75} />
                    ) : (
                      <Maximize2 className="h-4 w-4" strokeWidth={1.75} />
                    )}
                  </button>

                  {draftNoteType === "text" && (
                    <button
                      type="button"
                      onClick={() => {
                        flushDraft(true);
                        onUpdate(activeNote.id, { is_bold: !activeNote.is_bold });
                      }}
                      className={`p-1.5 rounded-lg transition-colors cursor-pointer ${hoverBgClass}`}
                      style={{ color: activeNote.is_bold ? "#f59e0b" : fgMuted }}
                      title={activeNote.is_bold ? "حذف حالت بولد" : "حالت بولد یادداشت"}
                    >
                      <Bold className="h-4 w-4" strokeWidth={1.75} />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      flushDraft(true);
                      onUpdate(activeNote.id, { is_pinned: !activeNote.is_pinned });
                    }}
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer ${hoverBgClass}`}
                    style={{ color: activeNote.is_pinned ? "#f59e0b" : fgMuted }}
                    title={activeNote.is_pinned ? "برداشتن پین" : "پین کردن یادداشت"}
                  >
                    <Pin
                      className={`h-4 w-4 ${activeNote.is_pinned ? "fill-amber-500 text-amber-500" : ""}`}
                      strokeWidth={1.75}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyNote}
                    className={`p-1.5 rounded-lg ${hoverBgClass} transition-colors cursor-pointer`}
                    style={{ color: copySuccess ? "#10b981" : fgMuted }}
                    title={
                      draftNoteType === "ledger"
                        ? "کپی خلاصه و ردیف‌های دخل و خرج"
                        : draftNoteType === "debt"
                          ? "کپی خلاصه و ردیف‌های طلب و بدهی"
                          : "کپی متن"
                    }
                  >
                    {copySuccess ? (
                      <Check className="h-4 w-4 text-emerald-400" strokeWidth={1.75} />
                    ) : (
                      <Copy className="h-4 w-4" strokeWidth={1.75} />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsShortcutsOpen(true)}
                    className={`p-1.5 rounded-lg ${hoverBgClass} transition-colors cursor-pointer`}
                    style={{ color: fgMuted }}
                    title="راهنمای میانبرهای کیبورد (Ctrl + / یا ?)"
                    aria-label="راهنمای میانبرهای کیبورد"
                  >
                    <Keyboard className="h-4 w-4" strokeWidth={1.75} />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      flushDraft(true);
                      onDelete(activeNote.id);
                    }}
                    className="p-1.5 rounded-lg hover:bg-rose-500/10 text-rose-400 transition-colors cursor-pointer"
                    title="حذف یادداشت"
                  >
                    <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                </div>
              </div>

              {/* Editor Canvas */}
              <div
                ref={editorCanvasRef}
                className={`flex-1 min-h-0 overflow-y-auto ${
                  isFullscreen ? "px-5 py-6 sm:px-10 sm:py-8" : "p-5 sm:p-6"
                }`}
              >
                {draftNoteType === "ledger" || draftNoteType === "debt" ? (
                  <NoteLedgerEditor
                    noteId={activeNote.id}
                    noteType={draftNoteType}
                    draftTitle={draftTitle}
                    onTitleChange={updateDraftTitle}
                    onTitleBlur={() => flushDraft(false)}
                    items={draftLedgerItems}
                    onItemsChangeImmediate={commitLedgerItemsImmediate}
                    onItemsChangeDraft={updateDraftLedgerItems}
                    onFlush={() => flushDraft(false)}
                    onEditingLockChange={handleLedgerInlineEditingLockChange}
                    isFullscreen={isFullscreen}
                    isDark={isDark}
                    fg={fg}
                    fgMuted={fgMuted}
                    inputBg={inputBg}
                    borderHairline={borderHairline}
                    cardSurface={cardSurface}
                    hoverBgClass={hoverBgClass}
                    panelBg={panelBg}
                  />
                ) : (
                <div
                  className={
                    isFullscreen
                      ? "max-w-3xl mx-auto w-full flex flex-col space-y-4 pb-16"
                      : "max-w-3xl mx-auto w-full flex flex-col space-y-4 pb-10"
                  }
                >
                  <input
                    type="text"
                    dir="rtl"
                    value={draftTitle}
                    onChange={(e) => {
                      const input = e.currentTarget;
                      const selStart = input.selectionStart;
                      const selEnd = input.selectionEnd;
                      const normalized = normalizeJalaliDatesInTitle(input.value);
                      updateDraftTitle(normalized);
                      if (normalized !== input.value && selStart !== null && selEnd !== null) {
                        requestAnimationFrame(() => {
                          if (document.activeElement === input) {
                            input.setSelectionRange(selStart, selEnd);
                          }
                        });
                      }
                    }}
                    onKeyUp={(e) => {
                      if (e.currentTarget.dir !== "rtl") {
                        e.currentTarget.dir = "rtl";
                      }
                    }}
                    onBlur={() => flushDraft(false)}
                    placeholder="عنوان یادداشت..."
                    className={`w-full bg-transparent font-bold outline-none border-b pb-2.5 tracking-tight ${
                      isFullscreen ? "text-xl" : "text-lg"
                    }`}
                    style={{ color: fg, borderColor: borderHairline }}
                  />

                  {!interactiveMode ? (
                    <>
                      {checklistStats.hasChecklist && (
                        <div
                          onClick={() => switchInteractiveMode(true)}
                          className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs cursor-pointer hover:bg-amber-500/15 transition-colors"
                        >
                          <div className="flex items-center gap-2">
                            <CheckSquare className="h-4 w-4 text-amber-500" strokeWidth={1.75} />
                            <span className="font-semibold text-amber-500">
                              چک‌لیست: {toPersianDigits(checklistStats.done)} از{" "}
                              {toPersianDigits(checklistStats.total)} مورد تیک خورده است
                            </span>
                          </div>
                          <span className="text-[11px] text-amber-500 font-bold underline">
                            حالت تیک‌زدن ←
                          </span>
                        </div>
                      )}

                      <div className="relative w-full shrink-0">
                        <div
                          ref={mirrorRef}
                          aria-hidden="true"
                          dir="rtl"
                          className={`pointer-events-none invisible absolute inset-x-0 top-0 -z-10 whitespace-pre-wrap break-words text-sm leading-relaxed ${
                            activeNote.is_bold ? "font-bold" : ""
                          }`}
                        />
                        <textarea
                          ref={textareaRef}
                          dir="rtl"
                          value={draftContent}
                          onChange={(e) => {
                            shouldFollowCaretRef.current = true;
                            const target = e.target;
                            if (target.dir !== "rtl") {
                              target.dir = "rtl";
                            }
                            selectionRef.current = {
                              start: target.selectionStart ?? target.value.length,
                              end: target.selectionEnd ?? target.value.length,
                            };
                            updateDraftContent(target.value);
                          }}
                          onSelect={syncSelectionFromTextarea}
                          onKeyUp={(e) => {
                            if (e.currentTarget.dir !== "rtl") {
                              e.currentTarget.dir = "rtl";
                            }
                            syncSelectionFromTextarea();
                          }}
                          onClick={syncSelectionFromTextarea}
                          onBlur={() => {
                            syncSelectionFromTextarea();
                            flushDraft(false);
                          }}
                          onKeyDown={handleTextareaKeyDown}
                          placeholder="شروع به تایپ کنید..."
                          rows={10}
                          className={`w-full block bg-transparent resize-none outline-none overflow-hidden text-sm leading-relaxed ${
                            isFullscreen ? "min-h-[380px]" : "min-h-[280px]"
                          } ${activeNote.is_bold ? "font-bold" : ""}`}
                          style={{ color: fg }}
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs">
                        <div className="flex items-center gap-2">
                          <CheckSquare className="h-4 w-4 text-amber-500" strokeWidth={1.75} />
                          <span className="font-semibold text-amber-500">
                            {checklistStats.hasChecklist
                              ? `پیشرفت چک‌لیست: ${toPersianDigits(checklistStats.done)} از ${toPersianDigits(checklistStats.total)} (${toPersianDigits(
                                  Math.round((checklistStats.done / (checklistStats.total || 1)) * 100)
                                )}٪)`
                              : "حالت مطالعه تعاملی و نمایش گرافیکی تاریخ‌ها"}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => switchInteractiveMode(false)}
                          className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 text-white font-bold text-[11px] transition-colors hover:bg-amber-600 cursor-pointer"
                        >
                          <Edit3 className="h-3 w-3" strokeWidth={1.75} />
                          <span>ویرایش متن</span>
                        </button>
                      </div>

                      <div
                        ref={interactiveListRef}
                        className={`flex-1 space-y-1.5 leading-relaxed text-sm ${
                          activeNote.is_bold ? "font-bold" : ""
                        }`}
                        style={{ color: fg }}
                      >
                        {draftContent
                          .split("\n")
                          .map((line, idx) => renderMarkdownBlockLine(line, idx, { interactive: true }))}
                      </div>
                    </>
                  )}
                </div>
                )}
              </div>

              {/* Editor Status Footer */}
              <div
                className="px-5 py-2 border-t flex items-center justify-between text-[11px] shrink-0 gap-2"
                style={{ borderColor: borderHairline, backgroundColor: panelBg }}
              >
                <div className="flex items-center gap-3">
                  <span className="font-mono tabular-nums" style={{ color: fgMuted }}>
                    {draftNoteType === "ledger" || draftNoteType === "debt"
                      ? `${toPersianDigits(draftLedgerItems.length)} ردیف`
                      : `${toPersianDigits(getWordCount(draftContent))} کلمه`}
                  </span>
                  {saveStatus === "typing" ? (
                    <span className="inline-flex items-center gap-1 text-amber-500 font-medium">
                      <Lock className="h-3 w-3" strokeWidth={1.75} />
                      <span>در حال نوشتن · قفل همگام‌سازی</span>
                    </span>
                  ) : saveStatus === "saving" ? (
                    <span className="text-amber-500 font-medium">در حال ذخیره...</span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-emerald-500 font-medium">
                      <Check className="h-3 w-3" strokeWidth={1.75} />
                      <span>ذخیره شد</span>
                    </span>
                  )}
                </div>

                <div
                  className="flex items-center gap-1.5 font-mono tabular-nums opacity-75"
                  style={{ color: fgMuted }}
                >
                  <Calendar className="h-3 w-3" strokeWidth={1.75} />
                  <span>
                    {toPersianDigits(toShamsiShort(new Date(activeNote.updated_at)))} ·{" "}
                    {formatShamsiTime(activeNote.updated_at)}
                  </span>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* FLOATING CONTEXT MENU FOR FOLDERS & NOTES */}
      {contextMenu && (menuFolder || menuNote) && (
        <div
          ref={contextMenuRef}
          dir="rtl"
          style={{
            top: contextMenu.top,
            left: contextMenu.left,
            backgroundColor: sidebarBg,
            borderColor: borderHairline,
          }}
          className="fixed z-50 w-44 rounded-xl border shadow-2xl p-1.5 space-y-0.5 text-xs"
        >
          {menuFolder && (
            <>
              <button
                type="button"
                onClick={() => handleSelectFolder(menuFolder.id)}
                className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg ${hoverBgClass} cursor-pointer text-right`}
                style={{ color: fg }}
              >
                <FolderOpen className="h-3.5 w-3.5 text-indigo-400 shrink-0" strokeWidth={1.75} />
                <span>باز کردن</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  startCreateFolder(
                    menuFolder.id,
                    contextMenu.key.startsWith("tree-") ? "sidebar" : "main"
                  )
                }
                className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg ${hoverBgClass} cursor-pointer text-right`}
                style={{ color: fg }}
              >
                <FolderPlus className="h-3.5 w-3.5 text-indigo-400 shrink-0" strokeWidth={1.75} />
                <span>ساخت زیرپوشه</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  handleStartRenameFolder(
                    menuFolder,
                    contextMenu.key.startsWith("tree-") ? "sidebar" : "main"
                  )
                }
                className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg ${hoverBgClass} cursor-pointer text-right`}
                style={{ color: fg }}
              >
                <Pencil className="h-3.5 w-3.5 shrink-0" style={{ color: fgMuted }} strokeWidth={1.75} />
                <span>تغییر نام</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  onTogglePinFolder(menuFolder.id);
                }}
                className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg ${hoverBgClass} cursor-pointer text-right`}
                style={{ color: fg }}
              >
                {menuFolder.is_pinned ? (
                  <>
                    <PinOff className="h-3.5 w-3.5 text-indigo-400 shrink-0" strokeWidth={1.75} />
                    <span>برداشتن سنجاق</span>
                  </>
                ) : (
                  <>
                    <Pin className="h-3.5 w-3.5 text-indigo-400 shrink-0" strokeWidth={1.75} />
                    <span>سنجاق کردن</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  setMoveTarget({
                    type: "folder",
                    id: menuFolder.id,
                    name: menuFolder.name,
                    currentParentId: resolveParentFolderId(menuFolder, folders),
                  });
                }}
                className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg ${hoverBgClass} cursor-pointer text-right`}
                style={{ color: fg }}
              >
                <FolderInput className="h-3.5 w-3.5 shrink-0" style={{ color: fgMuted }} strokeWidth={1.75} />
                <span>انتقال به پوشه...</span>
              </button>
              <div className="my-1 border-t" style={{ borderColor: borderHairline }} />
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  onDeleteFolder(menuFolder.id);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-rose-500/15 text-rose-400 cursor-pointer text-right"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>حذف پوشه</span>
              </button>
            </>
          )}

          {menuNote && (
            <>
              <button
                type="button"
                onClick={() => selectNote(menuNote)}
                className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg ${hoverBgClass} cursor-pointer text-right`}
                style={{ color: fg }}
              >
                <FileText className="h-3.5 w-3.5 text-indigo-400 shrink-0" strokeWidth={1.75} />
                <span>باز کردن</span>
              </button>
              <button
                type="button"
                onClick={() => handleStartRenameNote(menuNote)}
                className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg ${hoverBgClass} cursor-pointer text-right`}
                style={{ color: fg }}
              >
                <Pencil className="h-3.5 w-3.5 shrink-0" style={{ color: fgMuted }} strokeWidth={1.75} />
                <span>تغییر نام</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  onUpdate(menuNote.id, { is_pinned: !menuNote.is_pinned });
                }}
                className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg ${hoverBgClass} cursor-pointer text-right`}
                style={{ color: fg }}
              >
                <Pin
                  className={`h-3.5 w-3.5 shrink-0 ${menuNote.is_pinned ? "text-amber-500 fill-amber-500" : ""}`}
                  style={menuNote.is_pinned ? undefined : { color: fgMuted }}
                  strokeWidth={1.75}
                />
                <span>{menuNote.is_pinned ? "برداشتن پین" : "پین کردن"}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  setMoveTarget({
                    type: "note",
                    id: menuNote.id,
                    title: menuNote.title,
                    currentFolderId: resolveNoteFolderId(menuNote, folders),
                  });
                }}
                className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg ${hoverBgClass} cursor-pointer text-right`}
                style={{ color: fg }}
              >
                <FolderInput className="h-3.5 w-3.5 shrink-0" style={{ color: fgMuted }} strokeWidth={1.75} />
                <span>انتقال به پوشه...</span>
              </button>
              <div className="my-1 border-t" style={{ borderColor: borderHairline }} />
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  flushDraft(true);
                  onDelete(menuNote.id);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-rose-500/15 text-rose-400 cursor-pointer text-right"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>حذف یادداشت</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* MOVE NOTE / FOLDER MODAL */}
      <MoveItemModal
        target={moveTarget}
        folders={folders}
        onClose={() => setMoveTarget(null)}
        onConfirmMoveNote={handleMoveNoteToFolder}
        onConfirmMoveFolder={onMoveFolder}
        isDark={isDark}
        bg={bg}
        fg={fg}
        fgMuted={fgMuted}
        cardBorder={borderHairline}
      />

      {/* VERSION HISTORY MODAL */}
      {isHistoryOpen && activeNote && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
          dir="rtl"
          onClick={() => setIsHistoryOpen(false)}
        >
          <div
            className="w-full max-w-3xl max-h-[85vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden"
            style={{ backgroundColor: bg, borderColor: borderHairline }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="px-5 py-3.5 border-b flex items-center justify-between gap-3"
              style={{ borderColor: borderHairline }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-8 w-8 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-500 shrink-0">
                  <History className="h-4 w-4" strokeWidth={1.75} />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold truncate" style={{ color: fg }}>
                    تاریخچه تغییرات یادداشت
                  </h3>
                  <p className="text-[11px] truncate opacity-70" style={{ color: fgMuted }}>
                    {draftTitle || "بدون عنوان"}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleSaveSnapshotNow}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-500 border border-amber-500/30 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>ذخیره نسخه الان</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsHistoryOpen(false)}
                  className={`p-1.5 rounded-lg ${hoverBgClass} transition-colors cursor-pointer`}
                  style={{ color: fgMuted }}
                  title="بستن"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
            </div>

            {historyNotice && (
              <div className="px-5 py-2 bg-emerald-500/10 border-b border-emerald-500/20 text-emerald-400 text-xs font-medium">
                {historyNotice}
              </div>
            )}

            {historyVersions.length === 0 ? (
              <div className="p-10 flex flex-col items-center justify-center text-center space-y-3">
                <History className="h-10 w-10 opacity-25" style={{ color: fgMuted }} strokeWidth={1.75} />
                <p className="text-sm font-semibold" style={{ color: fg }}>
                  هنوز نسخه‌ای در تاریخچه ثبت نشده است
                </p>
                <p className="text-xs max-w-md leading-relaxed opacity-75" style={{ color: fgMuted }}>
                  هنگام ویرایش‌های مداوم به صورت خودکار نسخه پشتیبان ثبت می‌شود. همچنین می‌توانید همین الان یک نسخه از وضعیت فعلی ذخیره کنید.
                </p>
              </div>
            ) : (
              <div className="flex-1 grid grid-cols-1 md:grid-cols-12 min-h-[340px] overflow-hidden">
                <div
                  className="md:col-span-4 border-b md:border-b-0 md:border-l overflow-y-auto divide-y max-h-48 md:max-h-full"
                  style={{ borderColor: borderHairline }}
                >
                  {historyVersions.map((version, index) => {
                    const isSelected = selectedVersion?.id === version.id;
                    const dateStr = toPersianDigits(toShamsiShort(new Date(version.saved_at)));
                    const timeStr = formatShamsiTime(version.saved_at);
                    const vType = normalizeNoteType(version.note_type);
                    const vItemCount = Array.isArray(version.ledger_items)
                      ? version.ledger_items.length
                      : 0;
                    const countLabel =
                      vType === "ledger" || vType === "debt"
                        ? `${toPersianDigits(vItemCount)} ردیف`
                        : `${toPersianDigits(getWordCount(version.content))} کلمه`;
                    const snippet =
                      vType === "ledger"
                        ? `دفتر دخل و خرج (${toPersianDigits(vItemCount)} ردیف)`
                        : vType === "debt"
                          ? `دفتر طلب و بدهی (${toPersianDigits(vItemCount)} ردیف)`
                          : version.content.trim()
                            ? version.content.trim().substring(0, 48) +
                              (version.content.length > 48 ? "..." : "")
                            : "بدون متن";

                    return (
                      <button
                        key={version.id}
                        type="button"
                        onClick={() => setSelectedVersionId(version.id)}
                        className="w-full text-right p-3.5 transition-colors cursor-pointer block border-r-2"
                        style={{
                          borderRightColor: isSelected ? "#f59e0b" : "transparent",
                          backgroundColor: isSelected ? "rgba(245,158,11,0.08)" : "transparent",
                        }}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-bold" style={{ color: isSelected ? "#f59e0b" : fg }}>
                            {index === 0
                              ? "آخرین نسخه ثبت‌شده"
                              : `نسخه ${toPersianDigits(historyVersions.length - index)}`}
                          </span>
                          <span className="font-mono tabular-nums opacity-70" style={{ color: fgMuted }}>
                            {timeStr}
                          </span>
                        </div>
                        <div
                          className="flex items-center justify-between gap-2 mt-1 text-[10px] font-mono tabular-nums opacity-65"
                          style={{ color: fgMuted }}
                        >
                          <span>{dateStr}</span>
                          <span>{countLabel}</span>
                        </div>
                        <p className="text-[11px] truncate mt-1.5 opacity-75" style={{ color: fgMuted }}>
                          {snippet}
                        </p>
                      </button>
                    );
                  })}
                </div>

                <div className="md:col-span-8 flex flex-col overflow-hidden">
                  {selectedVersion && (
                    <>
                      <div
                        className="px-5 py-3 border-b flex items-center justify-between gap-3"
                        style={{ borderColor: borderHairline }}
                      >
                        <div className="min-w-0">
                          <h4 className="text-sm font-bold truncate" style={{ color: fg }}>
                            {selectedVersion.title || "بدون عنوان"}
                          </h4>
                          <span
                            className="text-[11px] font-mono tabular-nums opacity-70"
                            style={{ color: fgMuted }}
                          >
                            {toPersianDigits(toShamsiShort(new Date(selectedVersion.saved_at)))} ·{" "}
                            {formatShamsiTime(selectedVersion.saved_at)} ·{" "}
                            {normalizeNoteType(selectedVersion.note_type) !== "text"
                              ? `${toPersianDigits(selectedVersion.ledger_items?.length || 0)} ردیف`
                              : `${toPersianDigits(getWordCount(selectedVersion.content))} کلمه`}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleRestoreVersion(selectedVersion)}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
                        >
                          <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>بازگردانی این نسخه</span>
                        </button>
                      </div>

                      <div
                        className="flex-1 overflow-y-auto p-5 space-y-1.5 text-sm leading-relaxed"
                        style={{ color: fg }}
                      >
                        {selectedVersion.note_type === "ledger" ||
                        selectedVersion.note_type === "debt" ? (
                          <div className="space-y-3">
                            {(() => {
                              const vIsDebt = selectedVersion.note_type === "debt";
                              const vItems = Array.isArray(selectedVersion.ledger_items)
                                ? selectedVersion.ledger_items
                                : [];
                              const vLedgerSummary = computeLedgerSummary(vItems);
                              const vDebtSummary = computeDebtSummary(vItems);
                              return (
                                <>
                                  {vIsDebt ? (
                                    <div
                                      className="flex flex-wrap items-center gap-4 px-3 py-2 rounded-xl border text-xs"
                                      style={{ borderColor: borderHairline, backgroundColor: cardSurface }}
                                    >
                                      <span className="text-emerald-500 font-mono tabular-nums font-bold">
                                        طلب باز: +{formatToman(vDebtSummary.openCredit)}
                                      </span>
                                      <span className="text-rose-500 font-mono tabular-nums font-bold">
                                        بدهی باز: −{formatToman(vDebtSummary.openDebt)}
                                      </span>
                                      <span
                                        className="font-mono tabular-nums font-extrabold"
                                        style={{ color: vDebtSummary.openNetBalance >= 0 ? "#10b981" : "#f43f5e" }}
                                      >
                                        تراز باز: {formatToman(vDebtSummary.openNetBalance, { signed: true })}
                                      </span>
                                    </div>
                                  ) : (
                                    <div
                                      className="flex flex-wrap items-center gap-4 px-3 py-2 rounded-xl border text-xs"
                                      style={{ borderColor: borderHairline, backgroundColor: cardSurface }}
                                    >
                                      <span className="text-emerald-500 font-mono tabular-nums font-bold">
                                        ورودی: +{formatToman(vLedgerSummary.totalIncome)}
                                      </span>
                                      <span className="text-rose-500 font-mono tabular-nums font-bold">
                                        خروجی: −{formatToman(vLedgerSummary.totalExpense)}
                                      </span>
                                      <span
                                        className="font-mono tabular-nums font-extrabold"
                                        style={{ color: vLedgerSummary.netBalance >= 0 ? "#10b981" : "#f43f5e" }}
                                      >
                                        تراز: {formatToman(vLedgerSummary.netBalance, { signed: true })}
                                      </span>
                                    </div>
                                  )}
                                  {vItems.length === 0 ? (
                                    <p className="text-xs opacity-60" style={{ color: fgMuted }}>
                                      این نسخه بدون ردیف است.
                                    </p>
                                  ) : (
                                    <div className="divide-y rounded-xl border" style={{ borderColor: borderHairline }}>
                                      {buildLedgerRowsWithBalance(vItems, { order: "desc" }).map(({ item: it, resolvedDate }) => (
                                        <div
                                          key={it.id}
                                          className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                                          style={{ borderColor: borderHairline }}
                                        >
                                          <span className={vIsDebt && it.settled ? "line-through opacity-60" : ""}>
                                            {vIsDebt ? (it.settled ? "☑ " : "☐ ") : ""}
                                            {it.description}
                                          </span>
                                          <div className="flex items-center gap-2 shrink-0">
                                            <span
                                              className="text-[10px] font-mono tabular-nums opacity-65"
                                              style={{ color: fgMuted }}
                                            >
                                              {toShamsiShort(resolvedDate)}
                                            </span>
                                            <span
                                              dir="ltr"
                                              className={`font-mono tabular-nums font-bold ${
                                                it.kind === "income" ? "text-emerald-500" : "text-rose-500"
                                              }`}
                                            >
                                              {vIsDebt
                                                ? `${it.kind === "income" ? "طلب" : "بدهی"}: ${formatToman(it.amount)}`
                                                : `${it.kind === "income" ? "+" : "−"}${formatToman(it.amount)}`}
                                            </span>
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </>
                              );
                            })()}
                          </div>
                        ) : selectedVersion.content ? (
                          selectedVersion.content
                            .split("\n")
                            .map((line, idx) =>
                              renderMarkdownBlockLine(line, idx, { interactive: false })
                            )
                        ) : (
                          <p className="text-xs opacity-60" style={{ color: fgMuted }}>
                            این نسخه بدون متن است.
                          </p>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* NOTE INLINE TIMER MODAL */}
      <NoteTimerModal
        isOpen={isTimerModalOpen}
        onClose={() => {
          timerSelectionRef.current = null;
          setIsTimerModalOpen(false);
        }}
        onConfirm={handleConfirmNoteTimer}
      />

      {/* KEYBOARD SHORTCUTS CHEATSHEET MODAL */}
      <NoteShortcutsModal
        isOpen={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
        isDark={isDark}
        fg={fg}
        fgMuted={fgMuted}
        borderHairline={borderHairline}
        hoverBgClass={hoverBgClass}
      />

      {/* SUBTLE SHORTCUT TOAST */}
      <AnimatePresence>
        {shortcutToast && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.15 }}
            className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[60] pointer-events-none"
            dir="rtl"
          >
            <div
              className="flex items-center gap-2 px-3.5 py-2 rounded-xl border shadow-xl text-xs font-medium whitespace-nowrap"
              style={{
                backgroundColor: isDark ? "#111114" : "#ffffff",
                borderColor: borderHairline,
                color: fg,
              }}
            >
              <Check className="h-3.5 w-3.5 text-emerald-500 shrink-0" strokeWidth={1.75} />
              <span>{shortcutToast}</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
