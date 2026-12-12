import type { Note } from "./store";
import { toPersianDigits, toShamsi } from "./shamsi";

export const NOTE_TIMERS_FIRED_KEY = "focusflow_note_timers_fired";
export const MAX_NOTE_TIMER_DAYS = 3650;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_FIRED_HISTORY = 500;

export interface NoteTimerToken {
  raw: string;
  id: string;
  targetMs: number;
  days: number;
  hours: number;
  minutes: number;
  index: number;
  length: number;
}

export interface CreateNoteTimerInput {
  days: number;
  hours: number;
  minutes: number;
  nowMs?: number;
  id?: string;
}

export interface CreatedNoteTimer {
  token: string;
  id: string;
  targetMs: number;
  days: number;
  hours: number;
  minutes: number;
}

export interface FormattedNoteTimerRemaining {
  expired: boolean;
  isLongTerm: boolean;
  text: string;
  remainingMs: number;
}

export interface ExpiredNoteTimerEvent {
  noteId: string;
  noteTitle: string;
  timer: NoteTimerToken;
}

function sanitizeNonNegativeInt(value: number, max?: number): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 0) return 0;
  if (max !== undefined && n > max) return max;
  return n;
}

export function generateNoteTimerId(nowMs: number = Date.now()): string {
  const timePart = Math.max(0, Math.floor(nowMs)).toString(36);
  const randPart = Math.random().toString(36).slice(2, 7);
  return `nt_${timePart}_${randPart}`;
}

export function calculateTargetMs(
  days: number,
  hours: number,
  minutes: number,
  nowMs: number = Date.now()
): number {
  const safeDays = sanitizeNonNegativeInt(days, MAX_NOTE_TIMER_DAYS);
  const safeHours = sanitizeNonNegativeInt(hours);
  const safeMinutes = sanitizeNonNegativeInt(minutes);
  const totalMinutes = (safeDays * 24 + safeHours) * 60 + safeMinutes;
  return nowMs + totalMinutes * 60 * 1000;
}

export function createNoteTimerToken(input: CreateNoteTimerInput): CreatedNoteTimer {
  const nowMs = input.nowMs ?? Date.now();
  const days = sanitizeNonNegativeInt(input.days, MAX_NOTE_TIMER_DAYS);
  const hours = sanitizeNonNegativeInt(input.hours);
  const minutes = sanitizeNonNegativeInt(input.minutes);
  const id = (input.id && /^[a-zA-Z0-9_-]+$/.test(input.id) ? input.id : generateNoteTimerId(nowMs));
  const targetMs = calculateTargetMs(days, hours, minutes, nowMs);
  const token = `⏳[timer:${id}|${targetMs}|${days}d${hours}h${minutes}m]`;
  return { token, id, targetMs, days, hours, minutes };
}

export function extractNoteTimers(content: string): NoteTimerToken[] {
  if (!content) return [];
  const regex = /⏳\s*\[timer:([a-zA-Z0-9_-]+)\|(\d+)\|(\d+)d(\d+)h(\d+)m\]/g;
  const results: NoteTimerToken[] = [];
  let match: RegExpExecArray | null;

  while ((match = regex.exec(content)) !== null) {
    const targetMs = Number(match[2]);
    const days = Number(match[3]);
    const hours = Number(match[4]);
    const minutes = Number(match[5]);
    if (!Number.isFinite(targetMs) || targetMs <= 0) continue;

    results.push({
      raw: match[0],
      id: match[1],
      targetMs,
      days: Number.isFinite(days) ? days : 0,
      hours: Number.isFinite(hours) ? hours : 0,
      minutes: Number.isFinite(minutes) ? minutes : 0,
      index: match.index,
      length: match[0].length,
    });
  }

  return results;
}

export function formatRemainingNoteTimer(
  targetMs: number,
  nowMs: number = Date.now()
): FormattedNoteTimerRemaining {
  const diffMs = targetMs - nowMs;
  if (!Number.isFinite(diffMs) || diffMs <= 0) {
    return {
      expired: true,
      isLongTerm: false,
      text: "زمان تمام شد",
      remainingMs: 0,
    };
  }

  const pad = (n: number) => String(n).padStart(2, "0");

  if (diffMs >= DAY_MS) {
    const totalMinutes = Math.floor(diffMs / 60000);
    const days = Math.floor(totalMinutes / (24 * 60));
    const remMinutes = totalMinutes % (24 * 60);
    const hours = Math.floor(remMinutes / 60);
    const minutes = remMinutes % 60;
    return {
      expired: false,
      isLongTerm: true,
      text: toPersianDigits(`${days} روز و ${pad(hours)}:${pad(minutes)}`),
      remainingMs: diffMs,
    };
  }

  const totalSeconds = Math.min(86399, Math.max(1, Math.ceil(diffMs / 1000)));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  return {
    expired: false,
    isLongTerm: false,
    text: toPersianDigits(`${pad(hours)}:${pad(minutes)}:${pad(seconds)}`),
    remainingMs: diffMs,
  };
}

export function formatShamsiTargetDateTime(targetMs: number): string {
  const d = new Date(targetMs);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  const dateStr = toShamsi(d);
  const timeStr = toPersianDigits(`${pad(d.getHours())}:${pad(d.getMinutes())}`);
  return `${dateStr} — ساعت ${timeStr}`;
}

export function formatDurationLabel(days: number, hours: number, minutes: number): string {
  const parts: string[] = [];
  if (days > 0) parts.push(`${toPersianDigits(days)} روز`);
  if (hours > 0) parts.push(`${toPersianDigits(hours)} ساعت`);
  if (minutes > 0) parts.push(`${toPersianDigits(minutes)} دقیقه`);
  return parts.join(" و ");
}

/**
 * Deterministic positive 32-bit integer notification ID in [1_000_000, 1_900_999_999]
 * so it stays well within signed 32-bit int bounds and outside habit/task/srs/calendar IDs (< 999000).
 */
export function getNoteTimerNotificationId(timerId: string): number {
  let hash = 2166136261;
  for (let i = 0; i < timerId.length; i++) {
    hash ^= timerId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const positive = hash >>> 0;
  return 1_000_000 + (positive % 1_900_000_000);
}

export function getFiredNoteTimers(): Record<string, number> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(NOTE_TIMERS_FIRED_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const normalized: Record<string, number> = {};
      for (const id of parsed) {
        if (typeof id === "string" && id) normalized[id] = 1;
      }
      return normalized;
    }
    if (parsed && typeof parsed === "object") {
      const normalized: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof k === "string" && k) {
          const ts = Number(v);
          normalized[k] = Number.isFinite(ts) && ts > 0 ? ts : 1;
        }
      }
      return normalized;
    }
    return {};
  } catch {
    return {};
  }
}

function saveFiredNoteTimers(map: Record<string, number>): void {
  if (typeof localStorage === "undefined") return;
  try {
    const entries = Object.entries(map);
    if (entries.length > MAX_FIRED_HISTORY) {
      entries.sort((a, b) => a[1] - b[1]);
      const trimmed = entries.slice(entries.length - MAX_FIRED_HISTORY);
      localStorage.setItem(NOTE_TIMERS_FIRED_KEY, JSON.stringify(Object.fromEntries(trimmed)));
      return;
    }
    localStorage.setItem(NOTE_TIMERS_FIRED_KEY, JSON.stringify(map));
  } catch (err) {
    console.error("Failed to persist fired note timers:", err);
  }
}

export function isNoteTimerFired(timerId: string): boolean {
  const fired = getFiredNoteTimers();
  return Boolean(fired[timerId]);
}

export function markNoteTimerFired(timerId: string, firedAtMs: number = Date.now()): void {
  if (!timerId) return;
  const fired = getFiredNoteTimers();
  if (fired[timerId]) return;
  fired[timerId] = firedAtMs;
  saveFiredNoteTimers(fired);
}

export function checkAndTriggerExpiredNoteTimers(options: {
  notes: Note[];
  nowMs?: number;
  onTrigger?: (event: ExpiredNoteTimerEvent) => void;
}): ExpiredNoteTimerEvent[] {
  const nowMs = options.nowMs ?? Date.now();
  const fired = getFiredNoteTimers();
  const triggered: ExpiredNoteTimerEvent[] = [];
  let changed = false;

  for (const note of options.notes) {
    if (!note?.content) continue;
    const timers = extractNoteTimers(note.content);
    for (const timer of timers) {
      if (timer.targetMs > nowMs) continue;
      if (fired[timer.id]) continue;

      fired[timer.id] = nowMs;
      changed = true;
      const event: ExpiredNoteTimerEvent = {
        noteId: note.id,
        noteTitle: note.title || "",
        timer,
      };
      triggered.push(event);
    }
  }

  if (changed) {
    saveFiredNoteTimers(fired);
  }

  if (options.onTrigger) {
    for (const event of triggered) {
      options.onTrigger(event);
    }
  }

  return triggered;
}
