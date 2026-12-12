import test from "node:test";
import assert from "node:assert/strict";
import {
  Habit,
  HabitStore,
  buildUpdatedHabitSchedule,
  calculateHabitStreak,
  computeHabitPeriodStats,
  getHabitWeekdaysForDate,
  getModuleMtimes,
  getUtcWeekdayFromIsoDate,
  isHabitScheduledForDate,
  normalizeHabitWeekdays,
} from "./store";
import { isHabitReminderActiveForDate } from "./notifications";
import {
  applyExternalAiPatch,
  buildMonthlyAiArchive,
  formatHabitCurrentShamsiMonthLine,
  parseExternalAiPatch,
} from "./geminiAssistant";
import { buildMergedDatabase } from "./sync";
import { addDays, jalaliToGregorian } from "./shamsi";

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

function resetStorage() {
  (globalThis as any).localStorage = createMockLocalStorage();
}

test("UTC weekday calculation avoids timezone off-by-one shifts", () => {
  const cases: Array<[string, number]> = [
    ["2026-03-21", 6], // Saturday
    ["2026-03-22", 0], // Sunday (US/EU DST boundary week)
    ["2026-03-29", 0], // Sunday (EU DST switch day)
    ["2026-10-25", 0], // Sunday (EU DST fall-back day)
    ["2026-11-01", 0], // Sunday (US DST fall-back day)
    ["2026-12-31", 4], // Thursday (year boundary)
    ["2027-01-01", 5], // Friday (year boundary)
  ];

  for (const [iso, expected] of cases) {
    const [y, m, d] = iso.split("-").map(Number);
    const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    assert.equal(utcDay, expected);
    assert.equal(getUtcWeekdayFromIsoDate(iso), expected);
  }

  assert.equal(getUtcWeekdayFromIsoDate("invalid-date"), null);
  assert.equal(getUtcWeekdayFromIsoDate("2026-02-30"), null);
  assert.deepEqual(normalizeHabitWeekdays(undefined), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(normalizeHabitWeekdays([]), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(normalizeHabitWeekdays([6, 1, 3, 6]), [1, 3, 6]);
});

test("Mid-month schedule change computes exact 100% completion across both periods without erasing prior ticks", () => {
  resetStorage();

  // Shamsi Mehr 1405 (30 days): 1405-07-01 .. 1405-07-30
  const monthDates: string[] = [];
  for (let day = 1; day <= 30; day++) {
    monthDates.push(jalaliToGregorian(1405, 7, day));
  }
  const day16 = monthDates[15];

  // Phase 1 (days 1..15): 2x/week (Saturday=6, Tuesday=2)
  const habit = HabitStore.create({
    name: "مرور زیست",
    color: "#6366f1",
    completed_dates: [],
    target_weekdays: [6, 2],
  });

  const phase1Scheduled = monthDates
    .slice(0, 15)
    .filter((d) => isHabitScheduledForDate(habit, d));
  assert.ok(phase1Scheduled.length >= 4);

  HabitStore.update(habit.id, { completed_dates: phase1Scheduled });

  // Phase 2 (from day 16 onward): 3x/week (Saturday=6, Monday=1, Wednesday=3)
  const updated = HabitStore.update(
    habit.id,
    { target_weekdays: [6, 1, 3] },
    { effectiveDate: day16 }
  );
  assert.ok(updated);
  assert.deepEqual(updated.target_weekdays, [1, 3, 6]);
  assert.deepEqual(updated.schedule_history, [
    { effective_from: "1970-01-01", weekdays: [2, 6] },
    { effective_from: day16, weekdays: [1, 3, 6] },
  ]);
  // Prior ticks must be preserved untouched
  assert.deepEqual(updated.completed_dates, phase1Scheduled);

  // Check historical lookup vs new lookup
  assert.deepEqual(getHabitWeekdaysForDate(updated, monthDates[0]), [2, 6]);
  assert.deepEqual(getHabitWeekdaysForDate(updated, day16), [1, 3, 6]);

  const phase2Scheduled = monthDates
    .slice(15)
    .filter((d) => isHabitScheduledForDate(updated, d));
  assert.ok(phase2Scheduled.length >= 6);

  const completedFullMonth = HabitStore.update(updated.id, {
    completed_dates: [...phase1Scheduled, ...phase2Scheduled],
  });
  assert.ok(completedFullMonth);

  const stats = computeHabitPeriodStats(completedFullMonth, monthDates);
  assert.equal(stats.scheduledCount, phase1Scheduled.length + phase2Scheduled.length);
  assert.equal(stats.doneScheduledCount, stats.scheduledCount);
  assert.equal(stats.missedScheduledCount, 0);
  assert.equal(stats.bonusDoneCount, 0);
  assert.equal(stats.percentage, 100);

  // Bonus completion on a rest day must NOT mask a missed scheduled day (no moral licensing)
  const restDayInPhase2 = monthDates
    .slice(15)
    .find((d) => !isHabitScheduledForDate(completedFullMonth, d))!;
  const withMissedAndBonus: Habit = {
    ...completedFullMonth,
    allow_bonus_days: true,
    completed_dates: [
      ...phase1Scheduled,
      ...phase2Scheduled.slice(0, -1), // miss 1 scheduled day
      restDayInPhase2, // log 1 bonus rest day
    ],
  };
  const bonusStats = computeHabitPeriodStats(withMissedAndBonus, monthDates);
  assert.equal(bonusStats.missedScheduledCount, 1);
  assert.equal(bonusStats.bonusDoneCount, 1);
  assert.ok(bonusStats.percentage < 100);
});

test("Streak skips unscheduled rest days without breaking, yet still breaks on missed scheduled days", () => {
  // Schedule: Saturday (6) and Wednesday (3)
  const habit: Pick<Habit, "target_weekdays" | "schedule_history"> = {
    target_weekdays: [3, 6],
  };

  // Dates:
  // 2026-10-03 = Sat (6) ✓
  // 2026-10-07 = Wed (3) ✓
  // 2026-10-10 = Sat (6) ✓
  // 2026-10-14 = Wed (3) ✓
  // 2026-10-15 = Thu (4) (rest day, reference date)
  const completed = ["2026-10-03", "2026-10-07", "2026-10-10", "2026-10-14"];
  const streakOnRestDay = calculateHabitStreak(completed, habit, "2026-10-15");
  assert.equal(streakOnRestDay.streakCount, 4);

  // Reference is Saturday 2026-10-17 (scheduled today, not yet checked -> today grace keeps 4)
  const streakBeforeTodayCheck = calculateHabitStreak(completed, habit, "2026-10-17");
  assert.equal(streakBeforeTodayCheck.streakCount, 4);

  // Checking today bumps streak to 5
  const streakAfterTodayCheck = calculateHabitStreak(
    [...completed, "2026-10-17"],
    habit,
    "2026-10-17"
  );
  assert.equal(streakAfterTodayCheck.streakCount, 5);

  // Missing 2026-10-10 (scheduled Saturday) breaks streak before 2026-10-14,
  // even if a bonus rest day 2026-10-11 (Sunday) was checked
  const brokenWithBonus = calculateHabitStreak(
    ["2026-10-03", "2026-10-07", "2026-10-11", "2026-10-14"],
    habit,
    "2026-10-15"
  );
  assert.equal(brokenWithBonus.streakCount, 1);
});

test("Replacing same-day schedule history entry keeps sorted unique effective_from entries", () => {
  const prev: Pick<Habit, "target_weekdays" | "schedule_history"> = {
    target_weekdays: [0, 1, 2, 3, 4, 5, 6],
  };
  const step1 = buildUpdatedHabitSchedule(prev, [6, 1], "2026-10-10");
  assert.deepEqual(step1.schedule_history, [
    { effective_from: "1970-01-01", weekdays: [0, 1, 2, 3, 4, 5, 6] },
    { effective_from: "2026-10-10", weekdays: [1, 6] },
  ]);

  // Another edit on the same day replaces 2026-10-10 rather than duplicating it
  const step2 = buildUpdatedHabitSchedule(step1, [6, 2, 4], "2026-10-10");
  assert.deepEqual(step2.schedule_history, [
    { effective_from: "1970-01-01", weekdays: [0, 1, 2, 3, 4, 5, 6] },
    { effective_from: "2026-10-10", weekdays: [2, 4, 6] },
  ]);
});

test("Notification filter suppresses reminders on non-scheduled rest days", () => {
  const habit: Habit = {
    id: "h1",
    name: "ورزش",
    color: "#10b981",
    completed_dates: [],
    created_date: "2026-10-01",
    target_weekdays: [6, 1, 3], // Sat, Mon, Wed
    reminder_enabled: true,
    reminder_time: "08:30",
    reminder_days: [0, 1, 2, 3, 4, 5, 6],
  };

  assert.equal(isHabitReminderActiveForDate(habit, "2026-10-03"), true); // Sat (scheduled)
  assert.equal(isHabitReminderActiveForDate(habit, "2026-10-04"), false); // Sun (rest day)
  assert.equal(isHabitReminderActiveForDate(habit, "2026-10-05"), true); // Mon (scheduled)
  assert.equal(isHabitReminderActiveForDate(habit, "2026-10-06"), false); // Tue (rest day)

  // Also respects narrower reminder_days subset
  const narrowed: Habit = { ...habit, reminder_days: [6, 3] };
  assert.equal(isHabitReminderActiveForDate(narrowed, "2026-10-05"), false); // Mon scheduled in habit, muted in reminder_days
  assert.equal(isHabitReminderActiveForDate(narrowed, "2026-10-07"), true); // Wed in both
});

test("AI briefing, monthly archive, and focusflow_patch_v2 manage_habits parse/apply handle target_weekdays and allow_bonus_days", async () => {
  resetStorage();

  // Check formatHabitCurrentShamsiMonthLine for non-daily habit with bonus & rest markers
  // 1405-07-01 = 2026-09-23 (Wed=3), 1405-07-02 = 2026-09-24 (Thu=4), 1405-07-03 = 2026-09-25 (Fri=5)
  const day1 = jalaliToGregorian(1405, 7, 1); // Wed (3)
  const day2 = jalaliToGregorian(1405, 7, 2); // Thu (4)
  const day3 = jalaliToGregorian(1405, 7, 3); // Fri (5)
  const habit = HabitStore.create({
    name: "تست هوش",
    color: "#6366f1",
    target_weekdays: [3, 5], // Wed, Fri
    allow_bonus_days: true,
    completed_dates: [day1, day2], // Wed scheduled ✓, Thu rest bonus +, Fri scheduled ✗
  });

  const line = formatHabitCurrentShamsiMonthLine(habit, undefined, day3);
  assert.ok(line.includes("01✓"));
  assert.ok(line.includes("02+"));
  assert.ok(line.includes("03✗"));
  assert.ok(line.includes("ماهانه: 1/2 (50%) (+1 اضافه)"));
  assert.ok(line.includes("bonus=true"));

  // Check buildMonthlyAiArchive for 1405-07
  const archive = buildMonthlyAiArchive(1405, 7);
  assert.ok(archive.includes("تست هوش"));
  assert.ok(archive.includes("(+1 اضافه)"));
  assert.ok(archive.includes("روز موظف"));

  // Parse and apply focusflow_patch_v2 manage_habits with target_weekdays & allow_bonus_days
  const patchJson = JSON.stringify({
    format: "focusflow_patch_v2",
    summary: "تنظیم برنامه هفتگی عادت‌ها",
    manage_habits: [
      {
        op: "add",
        name: "خلاصه‌برداری هفتگی",
        color: "#10b981",
        target_weekdays: [6, 1, 3],
        allow_bonus_days: true,
        reminder_time: "19:00",
        reminder_enabled: true,
      },
      {
        op: "update",
        habitId: habit.id,
        target_weekdays: [6, 2, 4],
        allow_bonus_days: false,
      },
      {
        op: "delete",
        habitId: "system-habit-stay-in-study",
      },
    ],
  });

  const parsed = parseExternalAiPatch("```json\n" + patchJson + "\n```");
  assert.equal(parsed.ok, true);
  assert.equal(parsed.preview.manageHabits.length, 3);
  assert.equal(parsed.preview.manageHabits[0].valid, true);
  assert.deepEqual(parsed.preview.manageHabits[0].item.target_weekdays, [1, 3, 6]);
  assert.equal(parsed.preview.manageHabits[0].item.allow_bonus_days, true);
  assert.equal(parsed.preview.manageHabits[2].valid, false);
  assert.equal(parsed.preview.manageHabits[2].isSystemProtected, true);

  const applied = await applyExternalAiPatch(parsed.patch!, {
    manageHabits: true,
    allowHabitDeletes: true,
  });
  assert.equal(applied.habitsChanged, 2);

  const allAfter = HabitStore.list();
  const created = allAfter.find((h) => h.name === "خلاصه‌برداری هفتگی");
  assert.ok(created);
  assert.deepEqual(created.target_weekdays, [1, 3, 6]);
  assert.equal(created.allow_bonus_days, true);

  const edited = allAfter.find((h) => h.id === habit.id);
  assert.ok(edited);
  assert.deepEqual(edited.target_weekdays, [2, 4, 6]);
  assert.equal(edited.allow_bonus_days, false);
  assert.ok(edited.schedule_history && edited.schedule_history.length >= 2);
  assert.ok(allAfter.some((h) => h.id === "system-habit-stay-in-study"));

  const mtimes = getModuleMtimes();
  assert.ok((mtimes["focusflow_habits"] || 0) > 0);
});

test("buildMergedDatabase merges habit target_weekdays, schedule_history, and date_mtimes across devices", () => {
  const t1 = Date.UTC(2026, 9, 5, 10, 0, 0);
  const t2 = Date.UTC(2026, 9, 10, 12, 0, 0);
  const dayA = addDays("2026-10-03", 0); // Sat
  const dayB = addDays("2026-10-07", 0); // Wed

  const localDb = {
    _last_modified: t1,
    _module_mtimes: { focusflow_habits: t1 },
    focusflow_habits: [
      {
        id: "h-sync",
        name: "زبان انگلیسی",
        color: "#6366f1",
        completed_dates: [dayA],
        created_date: "2026-10-01",
        target_weekdays: [6],
        schedule_history: [{ effective_from: "1970-01-01", weekdays: [6] }],
        date_mtimes: { [dayA]: { checked: true, updated_at: t1 } },
        updated_at: t1,
      },
    ],
  };

  const remoteDb = {
    _last_modified: t2,
    _module_mtimes: { focusflow_habits: t2 },
    focusflow_habits: [
      {
        id: "h-sync",
        name: "زبان انگلیسی",
        color: "#6366f1",
        completed_dates: [dayB],
        created_date: "2026-10-01",
        target_weekdays: [3, 6],
        allow_bonus_days: true,
        schedule_history: [
          { effective_from: "1970-01-01", weekdays: [6] },
          { effective_from: "2026-10-06", weekdays: [3, 6] },
        ],
        date_mtimes: { [dayB]: { checked: true, updated_at: t2 } },
        updated_at: t2,
      },
    ],
  };

  const merged = buildMergedDatabase(localDb as any, remoteDb as any);
  const mergedHabit = merged.focusflow_habits.find((h: Habit) => h.id === "h-sync");
  assert.ok(mergedHabit);
  assert.deepEqual(mergedHabit.target_weekdays, [3, 6]);
  assert.equal(mergedHabit.allow_bonus_days, true);
  assert.deepEqual(mergedHabit.schedule_history, [
    { effective_from: "1970-01-01", weekdays: [6] },
    { effective_from: "2026-10-06", weekdays: [3, 6] },
  ]);
  assert.deepEqual(mergedHabit.completed_dates.sort(), [dayA, dayB].sort());
});
