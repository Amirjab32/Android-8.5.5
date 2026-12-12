import test from "node:test";
import assert from "node:assert/strict";
import {
  XIAOMI_MELODY_NOTES,
  getActiveRingtoneResourceCounts,
  getRingtoneSessionToken,
  startCallRingtone,
  stopCallRingtone,
} from "./callAudio";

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

interface MockOscillatorRecord {
  type: OscillatorType;
  started: boolean;
  stopped: boolean;
  disconnected: boolean;
}

function installMockAudioEnv() {
  const createdOscillators: MockOscillatorRecord[] = [];
  const createdFilters: Array<{ type: BiquadFilterType; freq: number }> = [];

  class MockAudioParam {
    value = 0;
    calls: Array<{ method: string; args: number[] }> = [];
    setValueAtTime(val: number, time: number) {
      this.value = val;
      this.calls.push({ method: "setValueAtTime", args: [val, time] });
      return this;
    }
    linearRampToValueAtTime(val: number, time: number) {
      this.value = val;
      this.calls.push({ method: "linearRampToValueAtTime", args: [val, time] });
      return this;
    }
    exponentialRampToValueAtTime(val: number, time: number) {
      this.value = val;
      this.calls.push({ method: "exponentialRampToValueAtTime", args: [val, time] });
      return this;
    }
    cancelScheduledValues(time: number) {
      this.calls.push({ method: "cancelScheduledValues", args: [time] });
      return this;
    }
  }

  class MockAudioContext {
    currentTime = 1.0;
    state: AudioContextState = "running";
    destination = {};
    resume() {
      this.state = "running";
      return Promise.resolve();
    }
    createOscillator() {
      const rec: MockOscillatorRecord = {
        type: "sine",
        started: false,
        stopped: false,
        disconnected: false,
      };
      createdOscillators.push(rec);
      const osc = {
        _type: "sine" as OscillatorType,
        get type() {
          return this._type;
        },
        set type(v: OscillatorType) {
          this._type = v;
          rec.type = v;
        },
        frequency: new MockAudioParam(),
        onended: null as (() => void) | null,
        connect() {
          return this;
        },
        disconnect() {
          rec.disconnected = true;
        },
        start() {
          rec.started = true;
        },
        stop() {
          rec.stopped = true;
        },
      };
      return osc;
    }
    createGain() {
      return {
        gain: new MockAudioParam(),
        connect() {
          return this;
        },
        disconnect() {},
      };
    }
    createBiquadFilter() {
      const filterRec = { type: "lowpass" as BiquadFilterType, freq: 0 };
      createdFilters.push(filterRec);
      const freqParam = new MockAudioParam();
      const origSet = freqParam.setValueAtTime.bind(freqParam);
      freqParam.setValueAtTime = (val: number, time: number) => {
        filterRec.freq = val;
        return origSet(val, time);
      };
      return {
        get type() {
          return filterRec.type;
        },
        set type(v: BiquadFilterType) {
          filterRec.type = v;
        },
        frequency: freqParam,
        Q: new MockAudioParam(),
        connect() {
          return this;
        },
        disconnect() {},
      };
    }
  }

  (globalThis as any).window = {
    AudioContext: MockAudioContext,
  };

  return { createdOscillators, createdFilters };
}

const mockAudioEnv = installMockAudioEnv();

function resetMockAudioEnv() {
  mockAudioEnv.createdOscillators.length = 0;
  mockAudioEnv.createdFilters.length = 0;
}

test("Bug 1 fix: stopCallRingtone increments generation token, aborts fast-answer calls, and cleans all resources", async () => {
  const storage = createMockLocalStorage();
  (globalThis as any).localStorage = storage;
  resetMockAudioEnv();

  try {
    // Simulate call answered BEFORE startCallRingtone starts
    storage.setItem(
      "focusflow_active_call_session",
      JSON.stringify({ callId: "c1", stepStatus: "active_step" })
    );

    const tokenBefore = getRingtoneSessionToken();
    await startCallRingtone(undefined, { mode: "xiaomi" });
    assert.ok(getRingtoneSessionToken() > tokenBefore);

    // Must NOT create any oscillators, intervals, or timeouts when already answered
    assert.deepEqual(getActiveRingtoneResourceCounts(), {
      oscillators: 0,
      nodes: 0,
      audioElements: 0,
      intervals: 0,
      timeouts: 0,
    });

    // Simulate ringing -> StrictMode mount/unmount/remount -> quick answer
    storage.setItem(
      "focusflow_active_call_session",
      JSON.stringify({ callId: "c1", stepStatus: "ringing" })
    );
    await startCallRingtone(undefined, { mode: "xiaomi" });
    const activeDuringRing = getActiveRingtoneResourceCounts();
    assert.ok(activeDuringRing.oscillators > 0);
    assert.ok(activeDuringRing.timeouts > 0);

    // User clicks answer -> stopCallRingtone must clear 100% of active nodes & timers
    stopCallRingtone();
    assert.deepEqual(getActiveRingtoneResourceCounts(), {
      oscillators: 0,
      nodes: 0,
      audioElements: 0,
      intervals: 0,
      timeouts: 0,
    });
  } finally {
    stopCallRingtone();
  }
});

test("Bug 1 fix: async race never starts zombie ringtone after quick answer", async () => {
  const storage = createMockLocalStorage();
  (globalThis as any).localStorage = storage;
  resetMockAudioEnv();

  try {
    storage.setItem(
      "focusflow_active_call_session",
      JSON.stringify({ callId: "c2", stepStatus: "ringing" })
    );

    let stillRinging = true;
    const p = startCallRingtone(undefined, {
      mode: "xiaomi",
      isStillRinging: () => stillRinging,
    });
    stillRinging = false;
    stopCallRingtone();
    await p;

    assert.deepEqual(getActiveRingtoneResourceCounts(), {
      oscillators: 0,
      nodes: 0,
      audioElements: 0,
      intervals: 0,
      timeouts: 0,
    });
  } finally {
    stopCallRingtone();
  }
});

test("Bug 2 fix: Xiaomi marimba melody uses only sine/triangle with ~2200Hz lowpass and smooth ADSR decay", async () => {
  const storage = createMockLocalStorage();
  (globalThis as any).localStorage = storage;
  resetMockAudioEnv();

  try {
    storage.setItem(
      "focusflow_active_call_session",
      JSON.stringify({ callId: "c3", stepStatus: "ringing" })
    );

    await startCallRingtone(undefined, { mode: "xiaomi" });

    assert.ok(mockAudioEnv.createdOscillators.length > 0);
    for (const osc of mockAudioEnv.createdOscillators) {
      assert.ok(
        osc.type === "sine" || osc.type === "triangle",
        `Unexpected harsh oscillator type: ${osc.type}`
      );
      assert.equal(osc.started, true);
    }

    assert.ok(mockAudioEnv.createdFilters.some((f) => f.type === "lowpass" && f.freq === 2200));

    for (const note of XIAOMI_MELODY_NOTES) {
      assert.ok(note.decaySec >= 0.25 && note.decaySec <= 0.45);
    }

    stopCallRingtone();
    for (const osc of mockAudioEnv.createdOscillators) {
      assert.equal(osc.stopped, true);
      assert.equal(osc.disconnected, true);
    }
  } finally {
    stopCallRingtone();
  }
});
