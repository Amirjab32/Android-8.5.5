import { DAY_NAMES, MONTH_NAMES, gregorianToJalali, toPersianDigits } from "./shamsi";
import { markLocalModified } from "./store";

export type TaharatStatus = "pak" | "janabat";

export interface TaharatInterval {
  id: string;
  status: TaharatStatus;
  startedAt: number;
  endedAt: number;
}

export interface TaharatState {
  currentStatus: TaharatStatus;
  currentStartedAt: number;
  history: TaharatInterval[];
  updatedAt: number;
}

export interface TaharatStatusStats {
  count: number;
  totalMs: number;
  avgMs: number;
  maxMs: number;
}

export interface TaharatStats {
  pak: TaharatStatusStats;
  janabat: TaharatStatusStats;
  totalTransitions: number;
}

export const TAHARAT_STATE_KEY = "focusflow_taharat_state";
export const TAHARAT_CHANGED_EVENT = "focusflow-taharat-changed";

function generateIntervalId(): string {
  return `tah_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function isTaharatStatus(value: unknown): value is TaharatStatus {
  return value === "pak" || value === "janabat";
}

function sanitizeInterval(raw: unknown): TaharatInterval | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (!isTaharatStatus(obj.status)) return null;
  const startedAt = Number(obj.startedAt);
  const endedAt = Number(obj.endedAt);
  if (!Number.isFinite(startedAt) || startedAt <= 0) return null;
  if (!Number.isFinite(endedAt) || endedAt < startedAt) return null;
  const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : `tah_${startedAt}_${endedAt}_${obj.status}`;
  return {
    id,
    status: obj.status,
    startedAt,
    endedAt,
  };
}

export function sortHistoryNewestFirst(history: TaharatInterval[]): TaharatInterval[] {
  return [...history].sort((a, b) => {
    if (b.startedAt !== a.startedAt) return b.startedAt - a.startedAt;
    return b.endedAt - a.endedAt;
  });
}

export function normalizeTaharatState(raw: unknown, fallbackNow: number = Date.now()): TaharatState {
  if (!raw || typeof raw !== "object") {
    return {
      currentStatus: "pak",
      currentStartedAt: fallbackNow,
      history: [],
      updatedAt: 0,
    };
  }

  const obj = raw as Record<string, unknown>;
  const currentStatus: TaharatStatus = isTaharatStatus(obj.currentStatus) ? obj.currentStatus : "pak";
  const rawStartedAt = Number(obj.currentStartedAt);
  const currentStartedAt = Number.isFinite(rawStartedAt) && rawStartedAt > 0 ? rawStartedAt : fallbackNow;
  const rawUpdatedAt = Number(obj.updatedAt);
  const updatedAt = Number.isFinite(rawUpdatedAt) && rawUpdatedAt >= 0 ? rawUpdatedAt : 0;

  const rawHistory = Array.isArray(obj.history) ? obj.history : [];
  const seenIds = new Set<string>();
  const seenSpans = new Set<string>();
  const history: TaharatInterval[] = [];

  for (const item of rawHistory) {
    const clean = sanitizeInterval(item);
    if (!clean) continue;
    const spanKey = `${clean.status}_${clean.startedAt}_${clean.endedAt}`;
    if (seenIds.has(clean.id) || seenSpans.has(spanKey)) continue;
    seenIds.add(clean.id);
    seenSpans.add(spanKey);
    history.push(clean);
  }

  return {
    currentStatus,
    currentStartedAt,
    history: sortHistoryNewestFirst(history),
    updatedAt,
  };
}

export function mergeTaharatStates(localRaw: unknown, serverRaw: unknown): TaharatState {
  const local = normalizeTaharatState(localRaw);
  const server = normalizeTaharatState(serverRaw);

  const combined = normalizeTaharatState({
    currentStatus: server.updatedAt > local.updatedAt ? server.currentStatus : local.currentStatus,
    currentStartedAt: server.updatedAt > local.updatedAt ? server.currentStartedAt : local.currentStartedAt,
    updatedAt: Math.max(local.updatedAt, server.updatedAt),
    history: [...local.history, ...server.history],
  });

  if (server.updatedAt === local.updatedAt && server.currentStartedAt > local.currentStartedAt) {
    return {
      ...combined,
      currentStatus: server.currentStatus,
      currentStartedAt: server.currentStartedAt,
    };
  }

  return combined;
}

function dispatchTaharatEvents(state: TaharatState, silent: boolean = false): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(TAHARAT_CHANGED_EVENT, { detail: state }));
  if (!silent) {
    window.dispatchEvent(new CustomEvent("focusflow-data-changed", { detail: { key: TAHARAT_STATE_KEY } }));
  }
}

export const TaharatStore = {
  getState(): TaharatState {
    const now = Date.now();
    if (typeof localStorage === "undefined") {
      return normalizeTaharatState(null, now);
    }

    try {
      const raw = localStorage.getItem(TAHARAT_STATE_KEY);
      if (!raw) {
        const initial = normalizeTaharatState(null, now);
        localStorage.setItem(TAHARAT_STATE_KEY, JSON.stringify(initial));
        return initial;
      }

      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Object.keys(parsed).length === 0) {
        const initial = normalizeTaharatState(null, now);
        localStorage.setItem(TAHARAT_STATE_KEY, JSON.stringify(initial));
        return initial;
      }

      const normalized = normalizeTaharatState(parsed, now);
      return normalized;
    } catch {
      const initial = normalizeTaharatState(null, now);
      try {
        localStorage.setItem(TAHARAT_STATE_KEY, JSON.stringify(initial));
      } catch {}
      return initial;
    }
  },

  getCurrentStatus(): TaharatStatus {
    return this.getState().currentStatus;
  },

  switchStatus(nextStatus: TaharatStatus, now: number = Date.now()): { changed: boolean; state: TaharatState } {
    const current = this.getState();
    if (current.currentStatus === nextStatus) {
      return { changed: false, state: current };
    }

    const safeNow = Math.max(now, current.currentStartedAt);
    const closedInterval: TaharatInterval = {
      id: generateIntervalId(),
      status: current.currentStatus,
      startedAt: current.currentStartedAt,
      endedAt: safeNow,
    };

    const nextState: TaharatState = {
      currentStatus: nextStatus,
      currentStartedAt: safeNow,
      history: sortHistoryNewestFirst([closedInterval, ...current.history]),
      updatedAt: safeNow,
    };

    if (typeof localStorage !== "undefined") {
      localStorage.setItem(TAHARAT_STATE_KEY, JSON.stringify(nextState));
      markLocalModified(TAHARAT_STATE_KEY);
    }

    dispatchTaharatEvents(nextState, false);
    return { changed: true, state: nextState };
  },
};

export function formatShamsiDateTime(timestampMs: number): {
  dateText: string;
  shortDateText: string;
  timeText: string;
  timeWithSecondsText: string;
  fullText: string;
} {
  const date = new Date(timestampMs);
  const [jy, jm, jd] = gregorianToJalali(date.getFullYear(), date.getMonth() + 1, date.getDate());
  const dayName = DAY_NAMES[date.getDay()];
  const monthName = MONTH_NAMES[jm - 1];
  const pad = (n: number) => String(n).padStart(2, "0");

  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  const ss = pad(date.getSeconds());

  const dateText = `${dayName}، ${toPersianDigits(jd)} ${monthName} ${toPersianDigits(jy)}`;
  const shortDateText = toPersianDigits(`${jy}/${pad(jm)}/${pad(jd)}`);
  const timeText = toPersianDigits(`${hh}:${mm}`);
  const timeWithSecondsText = toPersianDigits(`${hh}:${mm}:${ss}`);

  return {
    dateText,
    shortDateText,
    timeText,
    timeWithSecondsText,
    fullText: `${toPersianDigits(jd)} ${monthName} ${toPersianDigits(jy)} · ساعت ${timeText}`,
  };
}

export function formatDurationPersian(ms: number, includeSeconds: boolean = true): string {
  const safeMs = Math.max(0, ms);
  const totalSeconds = Math.floor(safeMs / 1000);

  if (totalSeconds < 60) {
    return `${toPersianDigits(totalSeconds)} ثانیه`;
  }

  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts: string[] = [];
  if (days > 0) parts.push(`${toPersianDigits(days)} روز`);
  if (hours > 0) parts.push(`${toPersianDigits(hours)} ساعت`);
  if (minutes > 0) parts.push(`${toPersianDigits(minutes)} دقیقه`);
  if (includeSeconds && days === 0 && hours === 0 && seconds > 0) {
    parts.push(`${toPersianDigits(seconds)} ثانیه`);
  }

  if (parts.length === 0) {
    return `${toPersianDigits(0)} دقیقه`;
  }

  return parts.join(" و ");
}

export function formatLiveClock(ms: number): string {
  const safeMs = Math.max(0, ms);
  const totalSeconds = Math.floor(safeMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");

  const clock = toPersianDigits(`${pad(hours)}:${pad(minutes)}:${pad(seconds)}`);
  if (days > 0) {
    return `${toPersianDigits(days)} روز · ${clock}`;
  }
  return clock;
}

export function computeTaharatStats(state: TaharatState, now: number = Date.now()): TaharatStats {
  const buckets: Record<TaharatStatus, number[]> = {
    pak: [],
    janabat: [],
  };

  for (const item of state.history) {
    buckets[item.status].push(Math.max(0, item.endedAt - item.startedAt));
  }

  // Include active ongoing interval in live statistics
  buckets[state.currentStatus].push(Math.max(0, now - state.currentStartedAt));

  const summarize = (durations: number[]): TaharatStatusStats => {
    if (durations.length === 0) {
      return { count: 0, totalMs: 0, avgMs: 0, maxMs: 0 };
    }
    const totalMs = durations.reduce((sum, val) => sum + val, 0);
    const maxMs = durations.reduce((max, val) => Math.max(max, val), 0);
    return {
      count: durations.length,
      totalMs,
      avgMs: Math.round(totalMs / durations.length),
      maxMs,
    };
  };

  return {
    pak: summarize(buckets.pak),
    janabat: summarize(buckets.janabat),
    totalTransitions: state.history.length,
  };
}

export function triggerTaharatHaptic(targetStatus?: TaharatStatus): void {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      if (targetStatus === "janabat") {
        navigator.vibrate([22, 32, 16]);
      } else {
        navigator.vibrate(16);
      }
    }
  } catch {
    // Ignore unsupported platforms
  }
}
