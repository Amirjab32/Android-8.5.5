import test from "node:test";
import assert from "node:assert/strict";
import {
  TAHARAT_STATE_KEY,
  TaharatStore,
  computeTaharatStats,
  mergeTaharatStates,
  normalizeTaharatState,
} from "./taharat";
import { exportDatabase, importDatabase } from "./store";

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

test("TaharatStore initializes on first run with pak status and zero history", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  const state = TaharatStore.getState();
  assert.equal(state.currentStatus, "pak");
  assert.equal(state.history.length, 0);
  assert.equal(state.updatedAt, 0);
  assert.ok(state.currentStartedAt > 0);
  assert.ok(mockStorage.getItem(TAHARAT_STATE_KEY));
});

test("TaharatStore records transitions newest-first and ignores redundant clicks on active state", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  const t0 = 1_700_000_000_000;
  mockStorage.setItem(
    TAHARAT_STATE_KEY,
    JSON.stringify({
      currentStatus: "pak",
      currentStartedAt: t0,
      history: [],
      updatedAt: 0,
    })
  );

  // Clicking already active pak is a no-op
  const noop = TaharatStore.switchStatus("pak", t0 + 5_000);
  assert.equal(noop.changed, false);
  assert.equal(noop.state.history.length, 0);

  // Switch pak -> janabat at t1
  const t1 = t0 + 3_600_000; // +1 hour
  const r1 = TaharatStore.switchStatus("janabat", t1);
  assert.equal(r1.changed, true);
  assert.equal(r1.state.currentStatus, "janabat");
  assert.equal(r1.state.currentStartedAt, t1);
  assert.equal(r1.state.history.length, 1);
  assert.equal(r1.state.history[0].status, "pak");
  assert.equal(r1.state.history[0].startedAt, t0);
  assert.equal(r1.state.history[0].endedAt, t1);

  // Switch janabat -> pak at t2
  const t2 = t1 + 1_800_000; // +30 minutes
  const r2 = TaharatStore.switchStatus("pak", t2);
  assert.equal(r2.changed, true);
  assert.equal(r2.state.currentStatus, "pak");
  assert.equal(r2.state.currentStartedAt, t2);
  assert.equal(r2.state.history.length, 2);

  // Sorted newest-first
  assert.equal(r2.state.history[0].status, "janabat");
  assert.equal(r2.state.history[0].startedAt, t1);
  assert.equal(r2.state.history[0].endedAt, t2);
  assert.equal(r2.state.history[1].status, "pak");
  assert.equal(r2.state.history[1].startedAt, t0);
  assert.equal(r2.state.history[1].endedAt, t1);
});

test("computeTaharatStats calculates totals, averages, and max durations accurately", () => {
  const t0 = 1_700_000_000_000;
  const state = normalizeTaharatState({
    currentStatus: "pak",
    currentStartedAt: t0 + 9_000_000,
    updatedAt: t0 + 9_000_000,
    history: [
      { id: "i2", status: "janabat", startedAt: t0 + 6_000_000, endedAt: t0 + 9_000_000 }, // 3000s
      { id: "i1", status: "pak", startedAt: t0, endedAt: t0 + 6_000_000 }, // 6000s
    ],
  });

  const stats = computeTaharatStats(state, t0 + 11_000_000); // active pak = 2000s
  assert.equal(stats.totalTransitions, 2);
  assert.equal(stats.pak.count, 2);
  assert.equal(stats.pak.totalMs, 8_000_000);
  assert.equal(stats.pak.avgMs, 4_000_000);
  assert.equal(stats.pak.maxMs, 6_000_000);

  assert.equal(stats.janabat.count, 1);
  assert.equal(stats.janabat.totalMs, 3_000_000);
  assert.equal(stats.janabat.avgMs, 3_000_000);
  assert.equal(stats.janabat.maxMs, 3_000_000);
});

test("mergeTaharatStates and exportDatabase/importDatabase preserve Taharat history", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  const t0 = 1_700_000_000_000;
  const local = {
    currentStatus: "janabat",
    currentStartedAt: t0 + 2_000_000,
    updatedAt: t0 + 2_000_000,
    history: [{ id: "a", status: "pak", startedAt: t0, endedAt: t0 + 1_000_000 }],
  };
  const server = {
    currentStatus: "pak",
    currentStartedAt: t0 + 5_000_000,
    updatedAt: t0 + 5_000_000,
    history: [
      { id: "a", status: "pak", startedAt: t0, endedAt: t0 + 1_000_000 },
      { id: "b", status: "janabat", startedAt: t0 + 1_000_000, endedAt: t0 + 5_000_000 },
    ],
  };

  const merged = mergeTaharatStates(local, server);
  assert.equal(merged.currentStatus, "pak");
  assert.equal(merged.history.length, 2);
  assert.equal(merged.history[0].id, "b");

  mockStorage.setItem(TAHARAT_STATE_KEY, JSON.stringify(merged));
  const exported = exportDatabase();
  mockStorage.clear();

  const ok = importDatabase(exported, true);
  assert.equal(ok, true);
  const restored = TaharatStore.getState();
  assert.equal(restored.currentStatus, "pak");
  assert.equal(restored.history.length, 2);
});
