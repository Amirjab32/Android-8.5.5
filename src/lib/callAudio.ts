import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";

const CALL_AUDIO_DB_NAME = "focusflow_call_audio_db";
const CALL_AUDIO_STORE_NAME = "call_audio_files";
const CALL_AUDIO_DB_VERSION = 1;
const FS_AUDIO_DIR = "focusflow_call_audio";

export interface LocalCallAudioRecord {
  ref: string;
  label: string;
  mimeType: string;
  dataUrl: string;
  updatedAt: number;
}

const objectUrlCache = new Map<string, string>();
let sharedAudioCtx: AudioContext | null = null;
let activeRingAudioEl: HTMLAudioElement | null = null;
let activeRingIntervalId: ReturnType<typeof setInterval> | null = null;
let activeVibrateIntervalId: ReturnType<typeof setInterval> | null = null;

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

function playSynthRingBurst(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    for (let i = 0; i < 2; i++) {
      const start = now + i * 0.28;
      const oscA = ctx.createOscillator();
      const oscB = ctx.createOscillator();
      const gain = ctx.createGain();
      oscA.type = "sine";
      oscB.type = "triangle";
      oscA.frequency.setValueAtTime(440, start);
      oscB.frequency.setValueAtTime(523.25, start);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.14, start + 0.02);
      gain.gain.setValueAtTime(0.14, start + 0.16);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.24);

      oscA.connect(gain);
      oscB.connect(gain);
      gain.connect(ctx.destination);
      oscA.start(start);
      oscB.start(start);
      oscA.stop(start + 0.25);
      oscB.stop(start + 0.25);
    }
  } catch {
    // ignore synth errors
  }
}

export async function startCallRingtone(ringtoneLocalRef?: string): Promise<void> {
  stopCallRingtone();

  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate([450, 250, 450]);
    } catch {}
    activeVibrateIntervalId = setInterval(() => {
      try {
        navigator.vibrate([450, 250, 450]);
      } catch {}
    }, 2400);
  }

  let audioSrc: string | null = null;
  if (ringtoneLocalRef) {
    audioSrc = await getLocalCallAudioPlayableUrl(ringtoneLocalRef);
  }
  if (!audioSrc) {
    audioSrc = "/sounds/urgent.mp3";
  }

  try {
    const audio = new Audio(audioSrc);
    audio.loop = true;
    audio.volume = 1.0;
    activeRingAudioEl = audio;
    await audio.play();
    return;
  } catch {
    activeRingAudioEl = null;
  }

  // Web Audio fallback if Audio element autoplay is blocked or missing
  playSynthRingBurst();
  activeRingIntervalId = setInterval(playSynthRingBurst, 2200);
}

export function stopCallRingtone(): void {
  if (activeRingAudioEl) {
    try {
      activeRingAudioEl.pause();
      activeRingAudioEl.currentTime = 0;
    } catch {}
    activeRingAudioEl = null;
  }
  if (activeRingIntervalId) {
    clearInterval(activeRingIntervalId);
    activeRingIntervalId = null;
  }
  if (activeVibrateIntervalId) {
    clearInterval(activeVibrateIntervalId);
    activeVibrateIntervalId = null;
  }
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
