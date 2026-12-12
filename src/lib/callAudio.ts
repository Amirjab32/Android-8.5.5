import { Capacitor, registerPlugin } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { AppSettingsService, CallRingtoneMode } from "./appSettings";

const CALL_AUDIO_DB_NAME = "focusflow_call_audio_db";
const CALL_AUDIO_STORE_NAME = "call_audio_files";
const CALL_AUDIO_DB_VERSION = 1;
const FS_AUDIO_DIR = "focusflow_call_audio";
const ACTIVE_CALL_SESSION_STORAGE_KEY = "focusflow_active_call_session";

interface CallRingtoneNativePlugin {
  play: () => Promise<{ started?: boolean; reason?: string }>;
  stop: () => Promise<{ stopped?: boolean }>;
}

const CallRingtoneNative = registerPlugin<CallRingtoneNativePlugin>("CallRingtone");

export interface LocalCallAudioRecord {
  ref: string;
  label: string;
  mimeType: string;
  dataUrl: string;
  updatedAt: number;
}

export interface StartCallRingtoneOptions {
  mode?: CallRingtoneMode;
  isStillRinging?: () => boolean;
  requireRingingStatus?: boolean;
}

export interface XiaomiMelodyNote {
  freq: number;
  offsetSec: number;
  decaySec: number;
  velocity: number;
}

// Gentle Xiaomi-inspired marimba/bell pentatonic melody (warm mid-register, phrase pause & rest)
export const XIAOMI_MELODY_NOTES: ReadonlyArray<XiaomiMelodyNote> = [
  // Phrase A
  { freq: 659.25, offsetSec: 0.0, decaySec: 0.30, velocity: 0.85 }, // E5
  { freq: 783.99, offsetSec: 0.19, decaySec: 0.30, velocity: 0.90 }, // G5
  { freq: 880.0, offsetSec: 0.38, decaySec: 0.34, velocity: 0.95 }, // A5
  { freq: 783.99, offsetSec: 0.58, decaySec: 0.38, velocity: 0.80 }, // G5
  // Phrase B (after ~0.2s breath)
  { freq: 659.25, offsetSec: 0.96, decaySec: 0.28, velocity: 0.85 }, // E5
  { freq: 587.33, offsetSec: 1.15, decaySec: 0.28, velocity: 0.85 }, // D5
  { freq: 783.99, offsetSec: 1.34, decaySec: 0.32, velocity: 0.92 }, // G5
  { freq: 659.25, offsetSec: 1.55, decaySec: 0.40, velocity: 0.88 }, // E5
];

const XIAOMI_CYCLE_MS = 3350;
const XIAOMI_LOWPASS_HZ = 2200;

const objectUrlCache = new Map<string, string>();
let sharedAudioCtx: AudioContext | null = null;

// Central ringtone lifecycle & generation token registries
let ringSessionToken = 0;
const activeOscillators = new Set<OscillatorNode>();
const activeAudioNodes = new Set<AudioNode>();
const activeAudioElements = new Set<HTMLAudioElement>();
const activeRingIntervals = new Set<ReturnType<typeof setInterval>>();
const activeRingTimeouts = new Set<ReturnType<typeof setTimeout>>();

export function getRingtoneSessionToken(): number {
  return ringSessionToken;
}

export function getActiveRingtoneResourceCounts(): {
  oscillators: number;
  nodes: number;
  audioElements: number;
  intervals: number;
  timeouts: number;
} {
  return {
    oscillators: activeOscillators.size,
    nodes: activeAudioNodes.size,
    audioElements: activeAudioElements.size,
    intervals: activeRingIntervals.size,
    timeouts: activeRingTimeouts.size,
  };
}

function sanitizeRefForFilename(ref: string): string {
  return ref.replace(/[^a-zA-Z0-9_-]/g, "_");
}

function openCallAudioDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const request = indexedDB.open(CALL_AUDIO_DB_NAME, CALL_AUDIO_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(CALL_AUDIO_STORE_NAME)) {
        db.createObjectStore(CALL_AUDIO_STORE_NAME, { keyPath: "ref" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idbGetAudio(ref: string): Promise<LocalCallAudioRecord | null> {
  try {
    const db = await openCallAudioDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(CALL_AUDIO_STORE_NAME, "readonly");
      const store = tx.objectStore(CALL_AUDIO_STORE_NAME);
      const req = store.get(ref);
      req.onsuccess = () => resolve((req.result as LocalCallAudioRecord) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbPutAudio(record: LocalCallAudioRecord): Promise<void> {
  try {
    const db = await openCallAudioDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CALL_AUDIO_STORE_NAME, "readwrite");
      const store = tx.objectStore(CALL_AUDIO_STORE_NAME);
      const req = store.put(record);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // ignore IDB errors
  }
}

async function idbDeleteAudio(ref: string): Promise<void> {
  try {
    const db = await openCallAudioDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CALL_AUDIO_STORE_NAME, "readwrite");
      const store = tx.objectStore(CALL_AUDIO_STORE_NAME);
      const req = store.delete(ref);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // ignore IDB errors
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Failed to encode audio"));
      }
    };
    reader.onerror = () => reject(reader.error || new Error("FileReader error"));
    reader.readAsDataURL(blob);
  });
}

function parseDataUrl(dataUrl: string): { mimeType: string; base64: string } {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (match) {
    return { mimeType: match[1] || "audio/webm", base64: match[2] };
  }
  return { mimeType: "audio/webm", base64: dataUrl };
}

function base64ToBlobUrl(base64: string, mimeType: string): string {
  const byteChars = atob(base64);
  const byteNumbers = new Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) {
    byteNumbers[i] = byteChars.charCodeAt(i);
  }
  const byteArray = new Uint8Array(byteNumbers);
  const blob = new Blob([byteArray], { type: mimeType || "audio/webm" });
  return URL.createObjectURL(blob);
}

export function generateLocalAudioRef(): string {
  return `call_audio_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export async function saveLocalCallAudio(
  ref: string,
  input: Blob | string,
  label: string
): Promise<{ ref: string; label: string }> {
  const cleanRef = ref.trim() || generateLocalAudioRef();
  const cleanLabel = label.trim() || "صدای ضبط‌شده";
  const dataUrl = typeof input === "string" ? input : await blobToDataUrl(input);
  const { mimeType, base64 } = parseDataUrl(dataUrl);

  const record: LocalCallAudioRecord = {
    ref: cleanRef,
    label: cleanLabel,
    mimeType,
    dataUrl,
    updatedAt: Date.now(),
  };

  await idbPutAudio(record);

  if (Capacitor.isNativePlatform()) {
    try {
      await Filesystem.mkdir({
        path: FS_AUDIO_DIR,
        directory: Directory.Data,
        recursive: true,
      }).catch(() => {});

      const safe = sanitizeRefForFilename(cleanRef);
      await Filesystem.writeFile({
        path: `${FS_AUDIO_DIR}/${safe}.bin`,
        data: base64,
        directory: Directory.Data,
      });
      await Filesystem.writeFile({
        path: `${FS_AUDIO_DIR}/${safe}.meta.json`,
        data: JSON.stringify({
          ref: cleanRef,
          label: cleanLabel,
          mimeType,
          updatedAt: record.updatedAt,
        }),
        directory: Directory.Data,
        encoding: Encoding.UTF8,
      });
    } catch (err) {
      console.warn("Filesystem call audio write failed, IDB backup retained:", err);
    }
  }

  const prevCached = objectUrlCache.get(cleanRef);
  if (prevCached) {
    URL.revokeObjectURL(prevCached);
    objectUrlCache.delete(cleanRef);
  }

  return { ref: cleanRef, label: cleanLabel };
}

export async function getLocalCallAudioPlayableUrl(ref?: string): Promise<string | null> {
  if (!ref || !ref.trim()) return null;
  const cleanRef = ref.trim();

  const cached = objectUrlCache.get(cleanRef);
  if (cached) return cached;

  // 1. Prefer native Filesystem on Android (survives APK updates / WebView cache resets)
  if (Capacitor.isNativePlatform()) {
    try {
      const safe = sanitizeRefForFilename(cleanRef);
      const binRes = await Filesystem.readFile({
        path: `${FS_AUDIO_DIR}/${safe}.bin`,
        directory: Directory.Data,
      });
      if (typeof binRes.data === "string" && binRes.data.length > 0) {
        let mimeType = "audio/webm";
        let label = "فایل صوتی محلی";
        try {
          const metaRes = await Filesystem.readFile({
            path: `${FS_AUDIO_DIR}/${safe}.meta.json`,
            directory: Directory.Data,
            encoding: Encoding.UTF8,
          });
          if (typeof metaRes.data === "string") {
            const parsedMeta = JSON.parse(metaRes.data);
            if (parsedMeta?.mimeType) mimeType = parsedMeta.mimeType;
            if (parsedMeta?.label) label = parsedMeta.label;
          }
        } catch {
          // use defaults
        }
        const blobUrl = base64ToBlobUrl(binRes.data, mimeType);
        objectUrlCache.set(cleanRef, blobUrl);
        // Backfill IndexedDB quietly if cleared
        const idbExisting = await idbGetAudio(cleanRef);
        if (!idbExisting) {
          await idbPutAudio({
            ref: cleanRef,
            label,
            mimeType,
            dataUrl: `data:${mimeType};base64,${binRes.data}`,
            updatedAt: Date.now(),
          });
        }
        return blobUrl;
      }
    } catch {
      // Fallback to IndexedDB below
    }
  }

  // 2. Fallback to IndexedDB
  const rec = await idbGetAudio(cleanRef);
  if (rec?.dataUrl) {
    try {
      const { mimeType, base64 } = parseDataUrl(rec.dataUrl);
      const blobUrl = base64ToBlobUrl(base64, mimeType);
      objectUrlCache.set(cleanRef, blobUrl);
      return blobUrl;
    } catch {
      return rec.dataUrl;
    }
  }

  return null;
}

export async function hasLocalCallAudio(ref?: string): Promise<boolean> {
  if (!ref || !ref.trim()) return false;
  const cleanRef = ref.trim();

  if (Capacitor.isNativePlatform()) {
    try {
      const safe = sanitizeRefForFilename(cleanRef);
      const stat = await Filesystem.stat({
        path: `${FS_AUDIO_DIR}/${safe}.bin`,
        directory: Directory.Data,
      });
      if (stat && stat.size > 0) return true;
    } catch {
      // check IDB
    }
  }

  const rec = await idbGetAudio(cleanRef);
  return Boolean(rec && rec.dataUrl);
}

export async function listLocalAudioStatuses(
  refs: ReadonlyArray<string | undefined>
): Promise<Record<string, boolean>> {
  const unique = Array.from(
    new Set(refs.filter((r): r is string => typeof r === "string" && r.trim().length > 0))
  );
  const result: Record<string, boolean> = {};
  await Promise.all(
    unique.map(async (r) => {
      result[r] = await hasLocalCallAudio(r);
    })
  );
  return result;
}

export async function deleteLocalCallAudio(ref?: string): Promise<void> {
  if (!ref || !ref.trim()) return;
  const cleanRef = ref.trim();

  const cached = objectUrlCache.get(cleanRef);
  if (cached) {
    URL.revokeObjectURL(cached);
    objectUrlCache.delete(cleanRef);
  }

  await idbDeleteAudio(cleanRef);

  if (Capacitor.isNativePlatform()) {
    try {
      const safe = sanitizeRefForFilename(cleanRef);
      await Filesystem.deleteFile({
        path: `${FS_AUDIO_DIR}/${safe}.bin`,
        directory: Directory.Data,
      }).catch(() => {});
      await Filesystem.deleteFile({
        path: `${FS_AUDIO_DIR}/${safe}.meta.json`,
        directory: Directory.Data,
      }).catch(() => {});
    } catch {
      // ignore delete errors
    }
  }
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === "suspended") {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

const SKIP_BLIP_REGEX = /^[\s.,،؛:!؟?\-–—…()[\]{}«»"'`~@#$%^&*+=/\\|<>]$/;

/**
 * Indie/horror-game style typewriter dialogue pulse tick.
 * Skips whitespace and punctuation; modulates pitch subtly per character.
 */
export function playDialogueBlipTick(char: string): void {
  if (!char || SKIP_BLIP_REGEX.test(char)) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    const code = char.charCodeAt(0);
    // Low/mid-band eerie pitch variation in 140Hz - 225Hz
    const baseFreq = 145 + (code % 17) * 4.5 + (Math.random() * 12 - 6);

    osc.type = "triangle";
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(95, baseFreq * 0.82), now + 0.036);

    filter.type = "lowpass";
    filter.frequency.setValueAtTime(920, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.085, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.038);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.042);
  } catch {
    // ignore Web Audio failure
  }
}

function isAndroidNativePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
  } catch {
    return false;
  }
}

function isActiveCallSessionRingingInStorage(): boolean {
  if (typeof localStorage === "undefined") return true;
  try {
    const raw = localStorage.getItem(ACTIVE_CALL_SESSION_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { stepStatus?: string; snoozedUntil?: number };
    if (!parsed || typeof parsed !== "object") return false;
    if (typeof parsed.snoozedUntil === "number" && parsed.snoozedUntil > 0) return false;
    return parsed.stepStatus === "ringing";
  } catch {
    return false;
  }
}

function cleanupSingleAudioElement(audio: HTMLAudioElement): void {
  try {
    audio.onended = null;
    audio.onerror = null;
    audio.onplay = null;
    audio.pause();
    audio.currentTime = 0;
  } catch {
    // ignore
  }
  activeAudioElements.delete(audio);
}

async function stopNativeSystemRingtone(): Promise<void> {
  if (!isAndroidNativePlatform()) return;
  try {
    await CallRingtoneNative.stop();
  } catch {
    // ignore if plugin unavailable
  }
}

function playXiaomiRingPhrase(
  ctx: AudioContext,
  isValid: () => boolean
): boolean {
  if (!isValid()) return false;

  try {
    const now = ctx.currentTime + 0.015;
    const lowpass = ctx.createBiquadFilter();
    lowpass.type = "lowpass";
    lowpass.frequency.setValueAtTime(XIAOMI_LOWPASS_HZ, now);
    lowpass.Q.setValueAtTime(0.7, now);

    const phraseGain = ctx.createGain();
    phraseGain.gain.setValueAtTime(0.85, now);

    lowpass.connect(phraseGain);
    phraseGain.connect(ctx.destination);
    activeAudioNodes.add(lowpass);
    activeAudioNodes.add(phraseGain);

    for (const note of XIAOMI_MELODY_NOTES) {
      if (!isValid()) {
        stopCallRingtone();
        return false;
      }

      const start = now + note.offsetSec;
      const attackEnd = start + 0.010; // 10ms soft attack eliminates clicks/pops
      const decayEnd = start + note.decaySec;

      const oscFundamental = ctx.createOscillator();
      const oscWarmth = ctx.createOscillator();
      const oscShimmer = ctx.createOscillator();
      const noteGain = ctx.createGain();
      const warmthGain = ctx.createGain();
      const shimmerGain = ctx.createGain();

      // Strictly soft sine + small triangle mix (never square or sawtooth)
      oscFundamental.type = "sine";
      oscFundamental.frequency.setValueAtTime(note.freq, start);

      oscWarmth.type = "triangle";
      oscWarmth.frequency.setValueAtTime(note.freq, start);

      oscShimmer.type = "sine";
      oscShimmer.frequency.setValueAtTime(note.freq * 2, start);

      const peak = 0.22 * note.velocity;
      noteGain.gain.setValueAtTime(0.0001, start);
      noteGain.gain.linearRampToValueAtTime(peak, attackEnd);
      noteGain.gain.exponentialRampToValueAtTime(peak * 0.36, start + note.decaySec * 0.42);
      noteGain.gain.exponentialRampToValueAtTime(0.0001, decayEnd);

      warmthGain.gain.setValueAtTime(0.22, start);
      shimmerGain.gain.setValueAtTime(0.18, start);

      oscFundamental.connect(noteGain);
      oscWarmth.connect(warmthGain);
      warmthGain.connect(noteGain);
      oscShimmer.connect(shimmerGain);
      shimmerGain.connect(noteGain);

      noteGain.connect(lowpass);

      activeOscillators.add(oscFundamental);
      activeOscillators.add(oscWarmth);
      activeOscillators.add(oscShimmer);
      activeAudioNodes.add(noteGain);
      activeAudioNodes.add(warmthGain);
      activeAudioNodes.add(shimmerGain);

      const cleanupNote = () => {
        activeOscillators.delete(oscFundamental);
        activeOscillators.delete(oscWarmth);
        activeOscillators.delete(oscShimmer);
        activeAudioNodes.delete(noteGain);
        activeAudioNodes.delete(warmthGain);
        activeAudioNodes.delete(shimmerGain);
        try {
          oscFundamental.disconnect();
          oscWarmth.disconnect();
          oscShimmer.disconnect();
          noteGain.disconnect();
          warmthGain.disconnect();
          shimmerGain.disconnect();
        } catch {
          // ignore
        }
      };

      oscFundamental.onended = cleanupNote;

      oscFundamental.start(start);
      oscWarmth.start(start);
      oscShimmer.start(start);
      const stopAt = decayEnd + 0.02;
      oscFundamental.stop(stopAt);
      oscWarmth.stop(stopAt);
      oscShimmer.stop(stopAt);
    }

    const phraseCleanupTimer = setTimeout(() => {
      activeRingTimeouts.delete(phraseCleanupTimer);
      activeAudioNodes.delete(lowpass);
      activeAudioNodes.delete(phraseGain);
      try {
        lowpass.disconnect();
        phraseGain.disconnect();
      } catch {
        // ignore
      }
    }, Math.ceil((1.95 + 0.15) * 1000));
    activeRingTimeouts.add(phraseCleanupTimer);

    return true;
  } catch {
    return false;
  }
}

function startXiaomiRingtoneLoop(isValid: () => boolean): void {
  if (!isValid()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  if (ctx.state === "suspended") {
    ctx.resume().then(() => {
      if (!isValid()) {
        stopCallRingtone();
      }
    }).catch(() => {});
  }

  const runCycle = () => {
    if (!isValid()) {
      stopCallRingtone();
      return;
    }
    const activeCtx = getAudioContext();
    if (!activeCtx || !isValid()) return;

    playXiaomiRingPhrase(activeCtx, isValid);

    if (!isValid()) {
      stopCallRingtone();
      return;
    }

    const nextTimer = setTimeout(() => {
      activeRingTimeouts.delete(nextTimer);
      if (!isValid()) {
        stopCallRingtone();
        return;
      }
      runCycle();
    }, XIAOMI_CYCLE_MS);
    activeRingTimeouts.add(nextTimer);
  };

  runCycle();
}

export async function startCallRingtone(
  ringtoneLocalRef?: string,
  options?: StartCallRingtoneOptions
): Promise<void> {
  stopCallRingtone();
  const sessionToken = ringSessionToken;

  const isValid = (): boolean => {
    if (sessionToken !== ringSessionToken) return false;
    if (options?.isStillRinging) {
      try {
        if (!options.isStillRinging()) return false;
      } catch {
        return false;
      }
    } else if (options?.requireRingingStatus !== false) {
      if (!isActiveCallSessionRingingInStorage()) return false;
    }
    return true;
  };

  if (!isValid()) return;

  const mode: CallRingtoneMode =
    options?.mode ?? AppSettingsService.get().callRingtoneMode ?? "system";

  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate([380, 220, 380]);
    } catch {}
    const vibId = setInterval(() => {
      if (!isValid()) {
        stopCallRingtone();
        return;
      }
      try {
        navigator.vibrate([380, 220, 380]);
      } catch {}
    }, 2400);
    activeRingIntervals.add(vibId);
  }

  // 1. Real Android Device Ringtone via Capacitor Native CallRingtonePlugin
  if (mode === "system" && isAndroidNativePlatform()) {
    try {
      const res = await CallRingtoneNative.play();
      if (!isValid()) {
        void stopNativeSystemRingtone();
        return;
      }
      if (res?.started) {
        return;
      }
    } catch {
      if (!isValid()) return;
    }
  }

  // 2. Local recorded/uploaded audio file (when mode is "local")
  if (mode === "local" && ringtoneLocalRef) {
    const audioSrc = await getLocalCallAudioPlayableUrl(ringtoneLocalRef);
    if (!isValid()) return;

    if (audioSrc && typeof Audio !== "undefined") {
      const audio = new Audio(audioSrc);
      audio.loop = true;
      audio.volume = 1.0;
      activeAudioElements.add(audio);

      try {
        await audio.play();
        if (!isValid()) {
          cleanupSingleAudioElement(audio);
          return;
        }
        return;
      } catch {
        cleanupSingleAudioElement(audio);
        if (!isValid()) return;
      }
    }
  }

  // 3. Gentle Xiaomi Marimba Web Audio melody (for "xiaomi" mode and safe fallback)
  if (!isValid()) return;
  startXiaomiRingtoneLoop(isValid);
}

export function stopCallRingtone(): void {
  ringSessionToken += 1;

  void stopNativeSystemRingtone();

  for (const id of activeRingIntervals) {
    clearInterval(id);
  }
  activeRingIntervals.clear();

  for (const id of activeRingTimeouts) {
    clearTimeout(id);
  }
  activeRingTimeouts.clear();

  for (const osc of activeOscillators) {
    try {
      osc.onended = null;
      osc.stop();
    } catch {
      // ignore if already stopped
    }
    try {
      osc.disconnect();
    } catch {
      // ignore
    }
  }
  activeOscillators.clear();

  for (const node of activeAudioNodes) {
    try {
      if ("gain" in node && typeof (node as GainNode).gain?.cancelScheduledValues === "function") {
        const g = (node as GainNode).gain;
        const t = sharedAudioCtx?.currentTime ?? 0;
        g.cancelScheduledValues(t);
        g.setValueAtTime(0, t);
      }
    } catch {
      // ignore
    }
    try {
      node.disconnect();
    } catch {
      // ignore
    }
  }
  activeAudioNodes.clear();

  for (const audio of Array.from(activeAudioElements)) {
    cleanupSingleAudioElement(audio);
  }
  activeAudioElements.clear();

  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(0);
    } catch {}
  }
}

export interface MicRecorderSession {
  stop: () => Promise<Blob>;
  cancel: () => void;
}

export async function startMicrophoneRecording(): Promise<MicRecorderSession> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== "function"
  ) {
    throw new Error("ضبط صدا روی این دستگاه یا مرورگر پشتیبانی نمی‌شود.");
  }

  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const preferredTypes = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  const chosenMime =
    typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function"
      ? preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || ""
      : "";

  const recorder = chosenMime
    ? new MediaRecorder(stream, { mimeType: chosenMime })
    : new MediaRecorder(stream);

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  recorder.start(200);

  const cleanupTracks = () => {
    try {
      stream.getTracks().forEach((tr) => tr.stop());
    } catch {}
  };

  return {
    stop: () =>
      new Promise<Blob>((resolve, reject) => {
        if (recorder.state === "inactive") {
          cleanupTracks();
          resolve(new Blob(chunks, { type: recorder.mimeType || "audio/webm" }));
          return;
        }
        recorder.onstop = () => {
          cleanupTracks();
          const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
          if (blob.size === 0) {
            reject(new Error("فایل صوتی ضبط‌شده خالی بود."));
          } else {
            resolve(blob);
          }
        };
        recorder.onerror = () => {
          cleanupTracks();
          reject(new Error("خطا در ضبط صدا با میکروفون."));
        };
        recorder.stop();
      }),
    cancel: () => {
      try {
        if (recorder.state !== "inactive") recorder.stop();
      } catch {}
      cleanupTracks();
    },
  };
}
