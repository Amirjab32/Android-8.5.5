import test from "node:test";
import assert from "node:assert/strict";
import type { Note } from "./store";
import {
  MAX_NOTE_TIMER_DAYS,
  NOTE_TIMERS_FIRED_KEY,
  calculateTargetMs,
  checkAndTriggerExpiredNoteTimers,
  createNoteTimerToken,
  extractNoteTimers,
  formatRemainingNoteTimer,
  formatShamsiTargetDateTime,
  getFiredNoteTimers,
  getNoteTimerNotificationId,
} from "./noteTimers";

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

test("createNoteTimerToken & calculateTargetMs accurately compute 180-day (6-month) and multi-year timers", () => {
  const baseMs = Date.UTC(2026, 10, 1, 8, 30, 0); // 2026-11-01T08:30:00Z
  const sixMonthsMs = 180 * 24 * 60 * 60 * 1000;

  assert.equal(calculateTargetMs(180, 0, 0, baseMs), baseMs + sixMonthsMs);

  const created = createNoteTimerToken({
    days: 180,
    hours: 4,
    minutes: 25,
    nowMs: baseMs,
    id: "nt_six_months",
  });

  const expectedOffsetMs = ((180 * 24 + 4) * 60 + 25) * 60 * 1000;
  assert.equal(created.targetMs, baseMs + expectedOffsetMs);
  assert.equal(
    created.token,
    `⏳[timer:nt_six_months|${baseMs + expectedOffsetMs}|180d4h25m]`
  );

  // Clamps days to MAX_NOTE_TIMER_DAYS (3650)
  const clamped = createNoteTimerToken({
    days: 9999,
    hours: 0,
    minutes: 0,
    nowMs: baseMs,
    id: "nt_max",
  });
  assert.equal(clamped.days, MAX_NOTE_TIMER_DAYS);
  assert.equal(
    clamped.targetMs,
    baseMs + MAX_NOTE_TIMER_DAYS * 24 * 60 * 60 * 1000
  );
});

test("extractNoteTimers parses multiple inline timers alongside timestamps and markdown", () => {
  const baseMs = 1_800_000_000_000;
  const t1 = createNoteTimerToken({
    days: 0,
    hours: 2,
    minutes: 15,
    nowMs: baseMs,
    id: "nt_first",
  });
  const t2 = createNoteTimerToken({
    days: 180,
    hours: 0,
    minutes: 0,
    nowMs: baseMs,
    id: "nt_second",
  });

  const content = [
    "یادداشت مطالعه 🕒 [۱۴۰۵/۰۸/۱۰ | ۱۰:۰۰] قبل از آزمون",
    `شروع پروژه ${t1.token} و تحویل نهایی ${t2.token} در همان خط`,
  ].join("\n");

  const extracted = extractNoteTimers(content);
  assert.equal(extracted.length, 2);

  assert.equal(extracted[0].id, "nt_first");
  assert.equal(extracted[0].targetMs, t1.targetMs);
  assert.equal(extracted[0].days, 0);
  assert.equal(extracted[0].hours, 2);
  assert.equal(extracted[0].minutes, 15);
  assert.equal(extracted[0].raw, t1.token);

  assert.equal(extracted[1].id, "nt_second");
  assert.equal(extracted[1].targetMs, t2.targetMs);
  assert.equal(extracted[1].days, 180);
  assert.equal(extracted[1].hours, 0);
  assert.equal(extracted[1].minutes, 0);
  assert.equal(extracted[1].raw, t2.token);
});

test("formatRemainingNoteTimer formats long-term (>1d), short-term (<1d), and expired states in Persian digits", () => {
  const nowMs = 1_800_000_000_000;

  // 180 days, 3 hours, 7 minutes remaining -> "۱۸۰ روز و ۰۳:۰۷"
  const longTarget = nowMs + ((180 * 24 + 3) * 60 + 7) * 60 * 1000;
  const longFmt = formatRemainingNoteTimer(longTarget, nowMs);
  assert.equal(longFmt.expired, false);
  assert.equal(longFmt.isLongTerm, true);
  assert.equal(longFmt.text, "۱۸۰ روز و ۰۳:۰۷");

  // 5 hours, 9 minutes, 4 seconds remaining -> "۰۵:۰۹:۰۴"
  const shortTarget = nowMs + (5 * 3600 + 9 * 60 + 4) * 1000;
  const shortFmt = formatRemainingNoteTimer(shortTarget, nowMs);
  assert.equal(shortFmt.expired, false);
  assert.equal(shortFmt.isLongTerm, false);
  assert.equal(shortFmt.text, "۰۵:۰۹:۰۴");

  // Expired at exact targetMs or past targetMs -> "زمان تمام شد"
  const exactExpired = formatRemainingNoteTimer(nowMs, nowMs);
  assert.equal(exactExpired.expired, true);
  assert.equal(exactExpired.text, "زمان تمام شد");

  const pastExpired = formatRemainingNoteTimer(nowMs - 5000, nowMs);
  assert.equal(pastExpired.expired, true);
  assert.equal(pastExpired.text, "زمان تمام شد");
});

test("checkAndTriggerExpiredNoteTimers fires expired timers once and prevents duplicate triggers via localStorage", () => {
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;

  const baseMs = 1_800_000_000_000;
  const expiredTimer = createNoteTimerToken({
    days: 0,
    hours: 0,
    minutes: 10,
    nowMs: baseMs - 20 * 60 * 1000,
    id: "nt_expired_1",
  });
  const futureSixMonthTimer = createNoteTimerToken({
    days: 180,
    hours: 0,
    minutes: 0,
    nowMs: baseMs,
    id: "nt_future_180d",
  });

  const notes: Note[] = [
    {
      id: "note-1",
      title: "پیگیری قرارداد",
      content: `موعد اول ${expiredTimer.token} و موعد شش ماهه ${futureSixMonthTimer.token}`,
      created_date: "2026-11-01",
      updated_at: baseMs,
    },
  ];

  const firstRunEvents: string[] = [];
  const firstResult = checkAndTriggerExpiredNoteTimers({
    notes,
    nowMs: baseMs,
    onTrigger: (evt) => firstRunEvents.push(evt.timer.id),
  });

  assert.equal(firstResult.length, 1);
  assert.deepEqual(firstRunEvents, ["nt_expired_1"]);
  assert.ok(mockStorage.getItem(NOTE_TIMERS_FIRED_KEY));
  assert.ok(getFiredNoteTimers()["nt_expired_1"]);

  // Second scan at later time (still before 180d) must NOT re-fire nt_expired_1
  const secondRunEvents: string[] = [];
  const secondResult = checkAndTriggerExpiredNoteTimers({
    notes,
    nowMs: baseMs + 60 * 1000,
    onTrigger: (evt) => secondRunEvents.push(evt.timer.id),
  });
  assert.equal(secondResult.length, 0);
  assert.deepEqual(secondRunEvents, []);

  // Scan after 180 days fires nt_future_180d exactly once
  const thirdRunEvents: string[] = [];
  const thirdResult = checkAndTriggerExpiredNoteTimers({
    notes,
    nowMs: futureSixMonthTimer.targetMs + 1000,
    onTrigger: (evt) => thirdRunEvents.push(evt.timer.id),
  });
  assert.equal(thirdResult.length, 1);
  assert.deepEqual(thirdRunEvents, ["nt_future_180d"]);
});

test("getNoteTimerNotificationId returns deterministic positive 32-bit int >= 1,000,000 and formatShamsiTargetDateTime outputs Persian date/time", () => {
  const idA1 = getNoteTimerNotificationId("nt_abc_123");
  const idA2 = getNoteTimerNotificationId("nt_abc_123");
  const idB = getNoteTimerNotificationId("nt_xyz_999");

  assert.equal(idA1, idA2);
  assert.notEqual(idA1, idB);
  assert.ok(idA1 >= 1_000_000 && idA1 <= 2_147_483_647);
  assert.ok(idB >= 1_000_000 && idB <= 2_147_483_647);

  const formatted = formatShamsiTargetDateTime(Date.UTC(2026, 10, 1, 10, 0, 0));
  assert.ok(formatted.includes("ساعت"));
  assert.ok(/[۰-۹]/.test(formatted));
});
