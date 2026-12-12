import test from "node:test";
import assert from "node:assert/strict";
import {
  AI_PATCH_REF_MAP_KEY,
  AI_PATCH_REF_TTL_MS,
  applyExternalAiPatch,
  buildExternalAiBriefing,
  buildMonthlyAiArchive,
  extractAllPatchJsonCandidates,
  formatHabitCurrentShamsiMonthLine,
  getPersistedPatchRefMap,
  mergeExternalAiPatches,
  parseExternalAiPatch,
  savePersistedPatchRefEntries,
} from "./geminiAssistant";
import { AppSettingsService } from "./appSettings";
import {
  CallScenarioStore,
  HabitGroupStore,
  HabitStore,
  MotivationStore,
  NoteFolderStore,
  NoteStore,
  PlannerPresetStore,
  PlannerStore,
  RecurringActivityStore,
  TaskStore,
  TimelineEntryStore,
  TopicStore,
  getDeletedItems,
} from "./store";
import { addDays, getGregorianToday, gregorianToJalali, jalaliToGregorian } from "./shamsi";
import { TAHARAT_STATE_KEY, TaharatStore } from "./taharat";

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
  const mockStorage = createMockLocalStorage();
  (globalThis as any).localStorage = mockStorage;
  return mockStorage;
}

test("extractAllPatchJsonCandidates and mergeExternalAiPatches handle multi-block and raw JSON outputs", () => {
  resetStorage();
  const today = getGregorianToday();
  const tomorrow = addDays(today, 1);

  const rawText = [
    "این هم بخش اول پچ شما:",
    "```json",
    JSON.stringify({
      format: "focusflow_patch_v2",
      summary: "بخش اول: ساخت تسک",
      create_tasks: [
        { client_ref: "math_1", title: "مرور حد و پیوستگی", priority: "high", scheduled_date: today },
      ],
      update_planner: [
        {
          date: today,
          slots: [
            { entryId: "slot-1", time_slot: "08:00 - 09:30", plan_main: "90", plan_rest: "15", subject: "قدیمی" },
          ],
        },
      ],
    }),
    "```",
    "و بخش دوم بدون فنس:",
    JSON.stringify({
      format: "focusflow_patch_v2",
      summary: "بخش دوم: پلنر و انگیزه",
      update_planner: [
        {
          date: today,
          slots: [
            {
              entryId: "slot-1",
              time_slot: "08:00 - 09:30",
              plan_main: "90",
              plan_rest: "15",
              subject: "به‌روزرسانی‌شده",
              task_id: "@ref:math_1",
            },
            {
              time_slot: "10:00 - 11:30",
              plan_main: "90",
              plan_rest: "15",
              subject: "فیزیک",
            },
          ],
        },
        {
          date: tomorrow,
          slots: [{ time_slot: "08:00 - 09:30", plan_main: "90", plan_rest: "15", subject: "فردا" }],
        },
      ],
      update_motivation: {
        add_memories: [
          { title: "قول جدید", description: "شروع به موقع" },
          { title: "قول جدید", description: "شروع به موقع" },
        ],
      },
    }),
  ].join("\n\n");

  const candidates = extractAllPatchJsonCandidates(rawText);
  assert.equal(candidates.length, 2);

  const merged = mergeExternalAiPatches(candidates);
  assert.equal(merged.format, "focusflow_patch_v2");
  assert.equal(merged.create_tasks.length, 1);
  assert.equal(merged.update_planner.length, 2);
  // slot-1 should be replaced rather than duplicated
  assert.equal(merged.update_planner[0].slots.length, 2);
  assert.equal(merged.update_planner[0].slots[0].subject, "به‌روزرسانی‌شده");
  assert.equal(merged.update_planner[0].slots[0].task_id, "@ref:math_1");
  // duplicate add_memories should be deduplicated
  assert.equal(merged.update_motivation.add_memories.length, 1);
});

test("create_tasks resolves activity_name case-insensitively and client_ref works both inline and across separate patch applies with TTL", async () => {
  resetStorage();
  const today = getGregorianToday();
  const tomorrow = addDays(today, 1);

  const act = RecurringActivityStore.create({ name: "Math Study", color: "#6366f1" });

  // Part 1 applied separately
  const part1Parsed = parseExternalAiPatch(
    JSON.stringify({
      format: "focusflow_patch_v2",
      create_tasks: [
        {
          client_ref: "ref_part1",
          title: "حل تست مشتق",
          priority: "high",
          scheduled_date: today,
          tags: ["#ریاضی", "تست"],
          activity_name: "math study",
          description: "[ ] سری اول\n[x] مرور فرمول",
        },
      ],
    })
  );
  assert.equal(part1Parsed.ok, true);
  assert.equal(part1Parsed.preview.createTasks[0].resolvedActivityId, act.id);

  const apply1 = await applyExternalAiPatch(part1Parsed.patch!);
  assert.equal(apply1.tasksCreated, 1);
  const createdTaskId = apply1.createdTaskRefMap?.ref_part1;
  assert.ok(createdTaskId);

  const createdTask = TaskStore.list().find((t) => t.id === createdTaskId);
  assert.ok(createdTask);
  assert.equal(createdTask.activity_id, act.id);
  assert.deepEqual(createdTask.tags, ["ریاضی", "تست"]);

  // Verify persisted ref map in localStorage works for Part 2 applied later
  const persisted = getPersistedPatchRefMap();
  assert.equal(persisted.ref_part1, createdTaskId);

  const part2Parsed = parseExternalAiPatch(
    JSON.stringify({
      format: "focusflow_patch_v2",
      update_planner: [
        {
          date: tomorrow,
          slots: [
            {
              time_slot: "08:00 - 09:30",
              plan_main: "90",
              plan_rest: "15",
              subject: "مشتق",
              task_id: "@ref:ref_part1",
            },
          ],
        },
      ],
    })
  );
  assert.equal(part2Parsed.ok, true);
  assert.equal(part2Parsed.preview.plannerDays[0].slotRefResolutions?.[0]?.found, true);
  assert.equal(part2Parsed.preview.plannerDays[0].slotRefResolutions?.[0]?.resolvedTitle, "حل تست مشتق");

  const apply2 = await applyExternalAiPatch(part2Parsed.patch!);
  assert.equal(apply2.plannerSlotsUpdated, 1);
  const tomorrowSlots = PlannerStore.listByDate(tomorrow);
  assert.ok(tomorrowSlots.some((s) => s.task_id === createdTaskId && s.subject === "مشتق"));

  // Test TTL pruning
  const now = Date.now();
  savePersistedPatchRefEntries({ temp_ref: "task_123" }, now);
  assert.equal(getPersistedPatchRefMap(now + AI_PATCH_REF_TTL_MS - 1000).temp_ref, "task_123");
  assert.equal(getPersistedPatchRefMap(now + AI_PATCH_REF_TTL_MS + 1000).temp_ref, undefined);
  assert.ok(localStorage.getItem(AI_PATCH_REF_MAP_KEY) === null);
});

test("Strict opt-in delete protection for delete_tasks, manage_habits (system habit lock), manage_srs, and update_motivation", async () => {
  resetStorage();
  const today = getGregorianToday();

  const t1 = TaskStore.create({
    title: "تسک قابل حذف",
    priority: "medium",
    status: "todo",
    kanban_column: "todo",
    elapsed_seconds: 0,
    timer_started_at: null,
    timeline_slot: null,
    timeline_date: null,
    intervals: [],
    activity_id: null,
  });
  const t2 = TaskStore.create({
    title: "تسک محافظت‌شده",
    priority: "low",
    status: "todo",
    kanban_column: "todo",
    elapsed_seconds: 0,
    timer_started_at: null,
    timeline_slot: null,
    timeline_date: null,
    intervals: [],
    activity_id: null,
  });

  // Ensure system habit exists
  const habits = HabitStore.list();
  const sysHabit = habits.find((h) => h.id === "system-habit-stay-in-study");
  assert.ok(sysHabit);
  const customHabit = HabitStore.create({
    name: "عادت تستی",
    color: "#10b981",
    completed_dates: [],
  });

  const topic = TopicStore.create({
    title: "مبحث آزمون",
    last_reviewed_date: today,
    next_review_date: addDays(today, 2),
    current_interval: 1,
    review_count: 0,
    total_stages: 4,
  });

  const motMem = MotivationStore.addMemory("خاطره تستی", "توضیح");

  const parsed = parseExternalAiPatch(
    JSON.stringify({
      format: "focusflow_patch_v2",
      delete_tasks: [
        { taskId: t1.id, reason: "تکراری" },
        { taskId: t2.id, reason: "لغو" },
      ],
      manage_habits: [
        { op: "delete", habitId: "system-habit-stay-in-study" },
        { op: "delete", habitId: customHabit.id },
      ],
      manage_srs: [{ op: "delete", topicId: topic.id }],
      update_motivation: {
        konkur_date: "2027-07-01",
        delete_memory_ids: [motMem.id],
      },
    })
  );
  assert.equal(parsed.ok, true);
  // System habit delete must be marked invalid & protected
  const sysPreview = parsed.preview.manageHabits.find(
    (h) => h.item.habitId === "system-habit-stay-in-study"
  );
  assert.equal(sysPreview?.isSystemProtected, true);
  assert.equal(sysPreview?.valid, false);

  // Apply WITHOUT opt-in flags -> zero deletions must happen, only konkur_date updates
  const safeApply = await applyExternalAiPatch(parsed.patch!);
  assert.equal(safeApply.tasksDeleted, 0);
  assert.equal(safeApply.habitsChanged, 0);
  assert.equal(safeApply.srsChanged, 0);
  assert.equal(TaskStore.list().length, 2);
  assert.equal(HabitStore.list().some((h) => h.id === customHabit.id), true);
  assert.equal(TopicStore.list().length, 1);
  assert.equal(MotivationStore.getMemories().some((m) => m.id === motMem.id), true);
  assert.equal(MotivationStore.getKonkurDate(), "2027-07-01");

  // Apply WITH explicit opt-in & specific IDs (only t1, customHabit, topic, motMem)
  const confirmedApply = await applyExternalAiPatch(parsed.patch!, {
    deleteTasks: true,
    selectedDeleteTaskIds: [t1.id],
    allowHabitDeletes: true,
    selectedDeleteHabitIds: ["system-habit-stay-in-study", customHabit.id],
    allowSrsDeletes: true,
    selectedDeleteTopicIds: [topic.id],
    allowMotivationMemoryDeletes: true,
    selectedDeleteMemoryIds: [motMem.id],
  });
  assert.equal(confirmedApply.tasksDeleted, 1);
  assert.equal(confirmedApply.habitsChanged, 1);
  assert.equal(confirmedApply.srsChanged, 1);
  assert.equal(TaskStore.list().some((t) => t.id === t1.id), false);
  assert.equal(TaskStore.list().some((t) => t.id === t2.id), true);
  assert.equal(HabitStore.list().some((h) => h.id === "system-habit-stay-in-study"), true);
  assert.equal(HabitStore.list().some((h) => h.id === customHabit.id), false);
  assert.equal(TopicStore.list().length, 0);
  assert.equal(MotivationStore.getMemories().some((m) => m.id === motMem.id), false);
  // Verify tombstone recorded for t1
  assert.ok(getDeletedItems().focusflow_tasks?.some((rec) => rec.id === t1.id));
});

test("update_planner_preset updates/activates preset and refreshes untouched future tpl_* days while preserving custom/actual days", async () => {
  resetStorage();
  const today = getGregorianToday();
  const tomorrow = addDays(today, 1);
  const dayAfter = addDays(today, 2);

  // Create initial preset and activate it
  const initialPreset = PlannerPresetStore.save("الگوی اولیه", [
    {
      time_slot: "08:00 - 09:00",
      is_checked: false,
      plan_main: "60",
      plan_rest: "10",
      actual_main: "",
      actual_rest: "",
      subject: "قدیمی",
      order: 0,
    },
  ]);
  PlannerPresetStore.setActivePreset(initialPreset.id);

  // Populate untouched tomorrow tpl_* entries and a custom-applied dayAfter entry
  const tomorrowInitial = PlannerStore.listByDate(tomorrow);
  assert.equal(tomorrowInitial[0].subject, "قدیمی");

  localStorage.setItem(`focusflow_custom_applied_${dayAfter}`, "1");
  PlannerStore.create(dayAfter, {
    time_slot: "10:00 - 11:00",
    plan_main: "45",
    plan_rest: "15",
    subject: "برنامه اختصاصی",
  });

  // Apply update_planner_preset (update_active)
  const patchRes = parseExternalAiPatch(
    JSON.stringify({
      format: "focusflow_patch_v2",
      update_planner_preset: {
        mode: "update_active",
        name: "الگوی جدید پاییز",
        activate: true,
        slots: [
          { time_slot: "07:30 - 09:00", plan_main: "90", plan_rest: "15", subject: "ریاضی صبح" },
          { time_slot: "09:15 - 10:45", plan_main: "90", plan_rest: "15", subject: "فیزیک" },
        ],
      },
    })
  );
  assert.equal(patchRes.ok, true);
  assert.equal(patchRes.preview.plannerPreset?.currentPresetComparison?.name, "الگوی اولیه");
  assert.equal(patchRes.preview.plannerPreset?.totalPlanMainMinutes, 180);

  const applied = await applyExternalAiPatch(patchRes.patch!);
  assert.equal(applied.plannerPresetUpdated, true);

  const updatedPreset = PlannerPresetStore.list().find((p) => p.id === initialPreset.id);
  assert.equal(updatedPreset?.name, "الگوی جدید پاییز");
  assert.equal(updatedPreset?.slots.length, 2);

  // Untouched tomorrow must now regenerate from the updated preset
  const tomorrowRefreshed = PlannerStore.listByDate(tomorrow);
  assert.equal(tomorrowRefreshed.length, 2);
  assert.equal(tomorrowRefreshed[0].subject, "ریاضی صبح");
  assert.equal(tomorrowRefreshed[1].subject, "فیزیک");

  // Custom dayAfter must remain untouched
  const dayAfterPreserved = PlannerStore.listByDate(dayAfter);
  assert.equal(dayAfterPreserved.length, 1);
  assert.equal(dayAfterPreserved[0].subject, "برنامه اختصاصی");
});

test("formatHabitCurrentShamsiMonthLine and buildExternalAiBriefing include Shamsi matrix, 15 timeline items, all open tasks with subtask timings, 3-day planner, presets, folders, activities, SRS, and v2 contract", () => {
  resetStorage();
  const today = getGregorianToday();
  const [ty, tm, td] = today.split("-").map(Number);
  const [jy, jm, jd] = gregorianToJalali(ty, tm, td);
  const day1Greg = jalaliToGregorian(jy, jm, 1);

  const group = HabitGroupStore.create({ name: "مطالعه", color: "#6366f1" });
  const habit = HabitStore.create({
    name: "تست روزانه",
    color: "#6366f1",
    completed_dates: [day1Greg],
    group_id: group.id,
    is_pinned: true,
  });

  const habitLine = formatHabitCurrentShamsiMonthLine(habit, new Map([[group.id, group.name]]), today);
  assert.ok(habitLine.includes(`habitId=${habit.id}`));
  assert.ok(habitLine.includes("group=مطالعه"));
  assert.ok(habitLine.includes("pinned=true"));
  assert.ok(habitLine.includes("01✓"));
  if (jd >= 2) {
    assert.ok(habitLine.includes("02✗"));
  }
  assert.ok(habitLine.includes(`ماهانه: 1/${jd}`));

  // Seed 18 timeline entries (briefing should keep latest 15)
  const act = RecurringActivityStore.create({ name: "زبان", color: "#10b981" });
  for (let i = 1; i <= 18; i++) {
    TimelineEntryStore.create({
      date: today,
      from_time: `${String(Math.floor(i / 2) + 8).padStart(2, "0")}:${i % 2 === 0 ? "30" : "00"}`,
      to_time: `${String(Math.floor(i / 2) + 8).padStart(2, "0")}:${i % 2 === 0 ? "50" : "20"}`,
      slot_ids: [],
      activity_id: act.id,
      note: `تایم‌لاین شماره ${i}`,
      tags: [],
    });
  }

  // Seed 24 open tasks (first task has subtask with 22m timing; tasks 21-24 appear compactly)
  const tFirst = TaskStore.create({
    title: "تسک اول با زمان ساب‌تسک",
    priority: "high",
    scheduled_date: addDays(today, -1), // overdue so sorted first
    status: "todo",
    kanban_column: "todo",
    elapsed_seconds: 1320,
    timer_started_at: null,
    timeline_slot: null,
    timeline_date: null,
    intervals: [],
    activity_id: act.id,
    description: "[ ] خواندن فصل اول",
    subtask_timings: {
      "خواندن فصل اول": {
        text: "خواندن فصل اول",
        spent_seconds: 1320,
        completed: false,
        completed_at: null,
        mode: "active",
      },
    },
  });
  for (let i = 2; i <= 24; i++) {
    TaskStore.create({
      title: `تسک باز شماره ${i}`,
      priority: "medium",
      scheduled_date: addDays(today, i),
      status: "todo",
      kanban_column: "todo",
      elapsed_seconds: 0,
      timer_started_at: null,
      timeline_slot: null,
      timeline_date: null,
      intervals: [],
      activity_id: null,
    });
  }

  const folder = NoteFolderStore.create({ name: "فیزیک" });
  const note = NoteStore.create({
    title: "نکات دینامیک",
    content: "متن خلاصه",
    folder: folder.id,
    folder_id: folder.id,
    tags: [],
    is_pinned: true,
  });
  const srs = TopicStore.create({
    title: "الکتریسیته ساکن",
    last_reviewed_date: today,
    next_review_date: today,
    current_interval: 1,
    review_count: 1,
    total_stages: 4,
  });
  const mem = MotivationStore.addMemory("خاطره کنکور", "توضیح مهم");
  const preset = PlannerPresetStore.save("برنامه عادی", [
    {
      time_slot: "08:00 - 09:30",
      is_checked: false,
      plan_main: "90",
      plan_rest: "15",
      actual_main: "",
      actual_rest: "",
      subject: "دینامیک",
      order: 0,
    },
  ]);
  PlannerPresetStore.setActivePreset(preset.id);

  const briefing = buildExternalAiBriefing({ selectedNoteIds: [note.id], strictMode: true });
  assert.ok(briefing.includes("focusflow_patch_v2"));
  assert.ok(briefing.includes("@ref:<client_ref>"));
  assert.ok(briefing.includes("۱۵ فعالیت تایم‌لاین اخیر:"));
  assert.ok(briefing.includes("تایم‌لاین شماره 18"));
  assert.ok(!briefing.includes("تایم‌لاین شماره 1\n"));
  assert.ok(briefing.includes(`[memoryId=${mem.id}`));
  assert.ok(briefing.includes(`[taskId=${tFirst.id}`));
  assert.ok(briefing.includes("[ ] خواندن فصل اول (22د)"));
  assert.ok(briefing.includes("تسک باز شماره 24"));
  assert.ok(briefing.includes("پلنر امروز"));
  assert.ok(briefing.includes("پلنر فردا"));
  assert.ok(briefing.includes("پلنر پس‌فردا"));
  assert.ok(briefing.includes(`presetId=${preset.id}`));
  assert.ok(briefing.includes(`folderId=${folder.id}`));
  assert.ok(briefing.includes(`activityId=${act.id}`));
  assert.ok(briefing.includes(`topicId=${srs.id}`));
});

test("focusflow_patch_v1 backward compatibility and #tag normalization in bulk_reschedule_by_tags", async () => {
  resetStorage();
  const today = getGregorianToday();
  const nextWeek = addDays(today, 7);

  const mathTask = TaskStore.create({
    title: "تمرین ریاضی",
    priority: "medium",
    scheduled_date: today,
    tags: ["ریاضی"],
    status: "todo",
    kanban_column: "todo",
    elapsed_seconds: 0,
    timer_started_at: null,
    timeline_slot: null,
    timeline_date: null,
    intervals: [],
    activity_id: null,
  });

  const v1Patch = parseExternalAiPatch(
    JSON.stringify({
      format: "focusflow_patch_v1",
      summary: "پچ سازگار نسخه ۱",
      edit_tasks: [{ taskId: mathTask.id, priority: "high" }],
      bulk_reschedule_by_tags: [{ tags: ["#ریاضی"], newScheduledDate: nextWeek }],
    })
  );
  assert.equal(v1Patch.ok, true);
  assert.equal(v1Patch.patch?.format, "focusflow_patch_v1");
  assert.equal(v1Patch.preview.bulkReschedules[0].matchedTaskCount, 1);

  const applied = await applyExternalAiPatch(v1Patch.patch!);
  assert.equal(applied.tasksEdited, 1);
  assert.equal(applied.tasksRescheduled, 1);

  const updated = TaskStore.list().find((t) => t.id === mathTask.id);
  assert.equal(updated?.priority, "high");
  assert.equal(updated?.scheduled_date, nextWeek);
});

test("PlannerStore.replaceDayEntries preserves link/timer metadata and sets custom_applied flag", () => {
  const storage = resetStorage();
  const futureDate = addDays(getGregorianToday(), 3);

  const created = PlannerStore.replaceDayEntries(futureDate, [
    {
      time_slot: "07:00 - 08:30",
      plan_main: "90",
      plan_rest: "15",
      subject: "زیست دهم",
      task_id: "task-bio-1",
      habit_id: "hab-1",
      custom_threshold: 85,
      elapsed_seconds: 1200,
      order: 0,
    },
    {
      time_slot: "09:00 - 10:00",
      plan_main: "60",
      plan_rest: "10",
      subject: "فیزیک",
      order: 1,
    },
  ]);

  assert.equal(created.length, 2);
  assert.equal(storage.getItem(`focusflow_custom_applied_${futureDate}`), "custom");
  assert.equal(created[0].task_id, "task-bio-1");
  assert.equal(created[0].habit_id, "hab-1");
  assert.equal(created[0].custom_threshold, 85);
  assert.equal(created[0].elapsed_seconds, 1200);
  assert.equal(created[1].task_id, null);
  assert.equal(created[1].habit_id, null);
  assert.equal(created[1].custom_threshold, null);
  assert.equal(created[1].elapsed_seconds, 0);

  // Even when a future day is replaced cleanly, listing it must keep the rebuilt custom slots instead of preset fallback
  const emptyDayAfterReplace = PlannerStore.replaceDayEntries(addDays(futureDate, 1), [
    {
      time_slot: "10:00 - 11:00",
      plan_main: "",
      plan_rest: "",
      subject: "",
    },
  ]);
  assert.equal(emptyDayAfterReplace.length, 1);
  const listed = PlannerStore.listByDate(addDays(futureDate, 1));
  assert.equal(listed.length, 1);
  assert.equal(listed[0].id, emptyDayAfterReplace[0].id);
});

test("update_planner merge mode preserves existing actuals/rows, honors explicit actuals/checks, and scopes delete_entry_ids", async () => {
  resetStorage();
  const today = getGregorianToday();
  const tomorrow = addDays(today, 1);

  const morningSlot = PlannerStore.create(today, {
    time_slot: "07:00 - 08:30",
    plan_main: "90",
    plan_rest: "15",
    actual_main: "85",
    actual_rest: "10",
    is_checked: true,
    subject: "مطالعه صبح",
  });
  const afternoonSlot = PlannerStore.create(today, {
    time_slot: "14:00 - 15:30",
    plan_main: "90",
    plan_rest: "15",
    actual_main: "40",
    actual_rest: "5",
    is_checked: false,
    subject: "شیمی قدیمی",
  });
  const extraSlotToDelete = PlannerStore.create(today, {
    time_slot: "18:00 - 19:00",
    plan_main: "60",
    plan_rest: "10",
    subject: "پارت اضافه",
  });
  const otherDaySlot = PlannerStore.create(tomorrow, {
    time_slot: "08:00 - 09:00",
    plan_main: "60",
    plan_rest: "10",
    subject: "پارت فردا",
  });

  const parsed = parseExternalAiPatch(
    JSON.stringify({
      format: "focusflow_patch_v2",
      summary: "ویرایش جزئی عصر امروز و حذف پارت اضافه",
      create_tasks: [
        { client_ref: "chem_new", title: "تست اسید و باز", priority: "high", scheduled_date: today },
      ],
      update_planner: [
        {
          date: today,
          mode: "merge",
          delete_entry_ids: [extraSlotToDelete.id, otherDaySlot.id],
          slots: [
            {
              entryId: afternoonSlot.id,
              time_slot: "14:00 - 15:30",
              plan_main: "90",
              plan_rest: "15",
              subject: "شیمی اسید و باز",
              task_id: "@ref:chem_new",
            },
            {
              time_slot: "16:00 - 17:00",
              plan_main: "50",
              plan_rest: "10",
              subject: "مرور فرمول‌ها",
              actual_main: "50",
              actual_rest: "10",
              is_checked: true,
            },
          ],
        },
      ],
    })
  );

  assert.equal(parsed.ok, true);
  assert.equal(parsed.preview.plannerDays.length, 1);
  assert.equal(parsed.preview.plannerDays[0].mode, "merge");
  assert.equal(parsed.preview.plannerDays[0].deleteEntryInfos.length, 2);
  assert.equal(parsed.preview.plannerDays[0].deleteEntryInfos[0].found, true);
  assert.equal(parsed.preview.plannerDays[0].deleteEntryInfos[1].found, false);
  assert.ok(parsed.warnings.some((w) => w.includes(otherDaySlot.id)));

  assert.deepEqual(parsed.patch!.update_planner[0].delete_entry_ids, [extraSlotToDelete.id]);

  const applied = await applyExternalAiPatch(parsed.patch!);
  assert.equal(applied.warnings.length, 0);

  // Calling applyExternalAiPatch directly with a foreign entryId also refuses to delete it and emits a warning
  const directGuard = await applyExternalAiPatch({
    format: "focusflow_patch_v2",
    edit_tasks: [],
    reschedule_overdue: [],
    bulk_reschedule_by_tags: [],
    update_planner: [{ date: today, mode: "merge", delete_entry_ids: [otherDaySlot.id], slots: [] }],
    format_notes: [],
    memory_updates: [],
  });
  assert.ok(directGuard.warnings.some((w) => w.includes(otherDaySlot.id)));
  assert.equal(PlannerStore.listByDate(tomorrow).some((s) => s.id === otherDaySlot.id), true);

  const todaySlotsAfter = PlannerStore.listByDate(today);
  assert.equal(todaySlotsAfter.length, 3);

  // Morning untouched slot remains intact
  const keptMorning = todaySlotsAfter.find((s) => s.id === morningSlot.id);
  assert.ok(keptMorning);
  assert.equal(keptMorning!.subject, "مطالعه صبح");
  assert.equal(keptMorning!.actual_main, "85");
  assert.equal(keptMorning!.is_checked, true);

  // Edited afternoon slot preserves its pre-existing actuals/check because patch omitted them, and resolves @ref
  const updatedAfternoon = todaySlotsAfter.find((s) => s.id === afternoonSlot.id);
  assert.ok(updatedAfternoon);
  assert.equal(updatedAfternoon!.subject, "شیمی اسید و باز");
  assert.equal(updatedAfternoon!.actual_main, "40");
  assert.equal(updatedAfternoon!.actual_rest, "5");
  assert.equal(updatedAfternoon!.is_checked, false);
  assert.equal(updatedAfternoon!.task_id, applied.createdTaskRefMap?.chem_new);

  // Deleted slot on today is gone, while otherDaySlot remains untouched
  assert.equal(todaySlotsAfter.some((s) => s.id === extraSlotToDelete.id), false);
  assert.equal(PlannerStore.listByDate(tomorrow).some((s) => s.id === otherDaySlot.id), true);

  // Newly created slot honors explicit actual_* & is_checked
  const createdEvening = todaySlotsAfter.find((s) => s.subject === "مرور فرمول‌ها");
  assert.ok(createdEvening);
  assert.equal(createdEvening!.actual_main, "50");
  assert.equal(createdEvening!.actual_rest, "10");
  assert.equal(createdEvening!.is_checked, true);

  // Delete-only merge (slots: []) works cleanly
  const deleteOnly = parseExternalAiPatch(
    JSON.stringify({
      format: "focusflow_patch_v2",
      update_planner: [
        {
          date: today,
          mode: "merge",
          delete_entry_ids: [createdEvening!.id],
          slots: [],
        },
      ],
    })
  );
  assert.equal(deleteOnly.ok, true);
  assert.equal(deleteOnly.preview.plannerDays[0].valid, true);
  await applyExternalAiPatch(deleteOnly.patch!);
  assert.equal(PlannerStore.listByDate(today).some((s) => s.id === createdEvening!.id), false);
});

test("update_planner replace_day replaces whole day cleanly, preserves order/task_id/@ref, and sets custom flag", async () => {
  const storage = resetStorage();
  const tomorrow = addDays(getGregorianToday(), 1);

  const existingTask = TaskStore.create({
    title: "تمرین فیزیک",
    priority: "high",
    scheduled_date: tomorrow,
    status: "todo",
    kanban_column: "todo",
    elapsed_seconds: 0,
    timer_started_at: null,
    timeline_slot: null,
    timeline_date: null,
    intervals: [],
    activity_id: null,
  });

  PlannerStore.create(tomorrow, {
    time_slot: "08:00 - 09:00",
    plan_main: "60",
    plan_rest: "10",
    actual_main: "55",
    is_checked: true,
    subject: "سطر قبلی فردا",
  });

  const parsed = parseExternalAiPatch(
    JSON.stringify({
      format: "focusflow_patch_v2",
      create_tasks: [
        { client_ref: "bio_day", title: "مرور ژنتیک", priority: "medium", scheduled_date: tomorrow },
      ],
      update_planner: [
        {
          date: tomorrow,
          mode: "replace_day",
          slots: [
            {
              time_slot: "07:00 - 08:30",
              plan_main: "90",
              plan_rest: "15",
              subject: "فیزیک",
              task_id: existingTask.id,
            },
            {
              time_slot: "09:00 - 10:30",
              plan_main: "90",
              plan_rest: "15",
              subject: "زیست",
              task_id: "@ref:bio_day",
              actual_main: "20",
              is_checked: false,
            },
          ],
        },
      ],
    })
  );

  assert.equal(parsed.ok, true);
  assert.equal(parsed.preview.plannerDays[0].mode, "replace_day");
  assert.equal(parsed.preview.plannerDays[0].hasExistingActualData, true);

  const applied = await applyExternalAiPatch(parsed.patch!);
  const slotsAfter = PlannerStore.listByDate(tomorrow);
  assert.equal(slotsAfter.length, 2);
  assert.equal(slotsAfter[0].subject, "فیزیک");
  assert.equal(slotsAfter[0].task_id, existingTask.id);
  assert.equal(slotsAfter[0].order, 0);
  assert.equal(slotsAfter[1].subject, "زیست");
  assert.equal(slotsAfter[1].task_id, applied.createdTaskRefMap?.bio_day);
  assert.equal(slotsAfter[1].actual_main, "20");
  assert.equal(slotsAfter[1].order, 1);
  assert.equal(storage.getItem(`focusflow_custom_applied_${tomorrow}`), "custom");
});

test("buildExternalAiBriefing prints 7-day slot history, elapsed_min/running, Task.intervals, and read-only Taharat state", () => {
  const storage = resetStorage();
  const today = getGregorianToday();
  const twoDaysAgo = addDays(today, -2);

  // 7-day planner history (twoDaysAgo)
  PlannerStore.replaceDayEntries(twoDaysAgo, [
    {
      time_slot: "07:00 - 08:00",
      plan_main: "50",
      plan_rest: "10",
      actual_main: "45",
      actual_rest: "15",
      subject: "فیزیک",
    },
    {
      time_slot: "08:00 - 09:00",
      plan_main: "",
      plan_rest: "",
      actual_main: "",
      actual_rest: "",
      subject: "",
    },
  ]);

  // Today running & stopped slots
  const todaySlot = PlannerStore.create(today, {
    time_slot: "10:00 - 11:30",
    plan_main: "90",
    plan_rest: "15",
    subject: "ریاضی",
  });
  PlannerStore.update(todaySlot.id, {
    elapsed_seconds: 1500, // 25m
    timer_started_at: Date.now() - 60_000,
  });

  // Intervals on completed and open tasks
  const ivStart = new Date(2026, 2, 10, 14, 30, 0).getTime();
  const ivEnd = new Date(2026, 2, 10, 15, 10, 0).getTime();
  const doneTask = TaskStore.create({
    title: "تست تمام‌شده شیمی",
    priority: "high",
    scheduled_date: twoDaysAgo,
    status: "done",
    kanban_column: "done",
    elapsed_seconds: 2400,
    timer_started_at: null,
    timeline_slot: null,
    timeline_date: null,
    intervals: [{ id: "iv-1", started_at: ivStart, ended_at: ivEnd, elapsed_seconds: 2400, status_at_end: "done" }],
    activity_id: null,
  });
  TaskStore.update(doneTask.id, { completed_at: ivEnd });

  TaskStore.create({
    title: "تسک باز دارای بازه",
    priority: "medium",
    scheduled_date: today,
    status: "in_progress",
    kanban_column: "in_progress",
    elapsed_seconds: 1800,
    timer_started_at: null,
    timeline_slot: null,
    timeline_date: null,
    intervals: [{ id: "iv-2", started_at: ivStart, ended_at: ivEnd, elapsed_seconds: 1800, status_at_end: "in_progress" }],
    activity_id: null,
  });

  // Read-only Taharat state with recent transition
  const t1 = Date.now() - 3 * 3600 * 1000;
  const t2 = Date.now() - 90 * 60 * 1000;
  storage.setItem(
    TAHARAT_STATE_KEY,
    JSON.stringify({
      currentStatus: "pak",
      currentStartedAt: t2,
      history: [{ id: "tah-1", status: "janabat", startedAt: t1, endedAt: t2 }],
      updatedAt: t2,
    })
  );
  assert.equal(TaharatStore.getState().currentStatus, "pak");

  const briefing = buildExternalAiBriefing();

  // Section A rules
  assert.ok(briefing.includes('"mode": "merge" | "replace_day"'));
  assert.ok(briefing.includes("actual_main"));
  assert.ok(briefing.includes("پرهیز کن و عنوان را ساده بنویس"));

  // Section B 7-day hourly history (excludes today's slot from 7-day history)
  assert.ok(briefing.includes("تاریخچه ساعتی ۷ روز اخیر پلنر (تا دیروز):"));
  assert.ok(briefing.includes("07:00-08:00 [برنامه 50د | واقعی 45د | استراحت 15د]"));
  assert.ok(!briefing.includes("08:00-09:00 ["));

  // Task intervals in both done & open task lists
  assert.ok(briefing.includes("تست تمام‌شده شیمی: 40د"));
  assert.ok(briefing.includes("[14:30-15:10]"));
  assert.ok(briefing.includes("intervals=14:30-15:10"));

  // Read-only Taharat summary in Section B
  assert.ok(briefing.includes("وضعیت طهارت (فقط خواندنی — بدون امکان تغییر در پچ): pak (پاک)"));
  assert.ok(briefing.includes("۵ رویداد اخیر: janabat"));

  // Section C elapsed_min and running flags
  assert.ok(briefing.includes("elapsed_min=25 | running=true"));
});

test("PlannerStore and PlannerPresetStore persist plan_extra/actual_extra across create, insertAt, replaceDayEntries, and untouched future refresh", () => {
  resetStorage();
  const today = getGregorianToday();
  const futureDate = addDays(today, 4);

  const preset = PlannerPresetStore.save("الگوی مغازه و درس", [
    {
      time_slot: "09:00 - 13:00",
      is_checked: false,
      plan_main: "",
      plan_extra: "240",
      plan_rest: "0",
      actual_main: "",
      actual_extra: "",
      actual_rest: "",
      subject: "مغازه صبح",
      order: 0,
    },
  ]);
  PlannerPresetStore.setActivePreset(preset.id);

  // Future day generated from preset inherits plan_extra
  const futureRows = PlannerStore.listByDate(futureDate);
  assert.equal(futureRows.length, 1);
  assert.equal(futureRows[0].plan_extra, "240");
  assert.equal(futureRows[0].actual_extra, "");

  // Update preset and verify untouched future day refreshes plan_extra while touched day stays preserved
  PlannerPresetStore.update(preset.id, {
    slots: [
      {
        time_slot: "09:00 - 14:00",
        is_checked: false,
        plan_main: "",
        plan_extra: "300",
        plan_rest: "0",
        actual_main: "",
        actual_extra: "",
        actual_rest: "",
        subject: "مغازه آپدیت‌شده",
        order: 0,
      },
    ],
  });
  PlannerStore.refreshUntouchedFutureDays(today);
  const refreshedFuture = PlannerStore.listByDate(futureDate);
  assert.equal(refreshedFuture[0].plan_extra, "300");

  // Touch today with create + insertAt + replaceDayEntries
  const created = PlannerStore.create(today, {
    time_slot: "08:00 - 09:00",
    plan_extra: "60",
    actual_extra: "55",
    subject: "کار صبح",
  });
  assert.equal(created.plan_extra, "60");
  assert.equal(created.actual_extra, "55");

  const inserted = PlannerStore.insertAt(today, 0, {
    time_slot: "07:00 - 08:00",
    plan_extra: "45",
    actual_extra: "40",
    subject: "پارت قبلی",
  });
  assert.equal(inserted.plan_extra, "45");
  assert.equal(inserted.actual_extra, "40");

  // Putting actual_extra on future day protects it from clearUntouchedFutureDays
  const protectedDate = addDays(today, 5);
  PlannerStore.replaceDayEntries(protectedDate, [
    {
      time_slot: "10:00 - 12:00",
      plan_extra: "120",
      actual_extra: "90",
      subject: "ثبت‌شده",
    },
  ]);
  PlannerStore.clearUntouchedFutureDays(today);
  const afterClear = PlannerStore.listByDate(protectedDate);
  assert.equal(afterClear[0].actual_extra, "90");
});

test("buildExternalAiBriefing and buildMonthlyAiArchive separate custom third column label, meaning, and metrics from core study", () => {
  resetStorage();
  const today = getGregorianToday();
  const yesterday = addDays(today, -1);
  const [yy, ym] = yesterday.split("-").map(Number);
  const [jy, jm] = gregorianToJalali(yy, ym, Number(yesterday.split("-")[2]));

  AppSettingsService.update({
    plannerExtraColumnLabel: "فروشگاه",
    plannerExtraColumnMeaning: "ساعات حضور در فروشگاه خانوادگی خارج از برنامه درس",
  });

  PlannerStore.replaceDayEntries(yesterday, [
    {
      time_slot: "07:00 - 09:00",
      plan_main: "120",
      plan_extra: "",
      plan_rest: "0",
      actual_main: "90",
      actual_extra: "",
      actual_rest: "30",
      subject: "ریاضی",
    },
    {
      time_slot: "09:00 - 16:00",
      plan_main: "",
      plan_extra: "420",
      plan_rest: "0",
      actual_main: "",
      actual_extra: "420",
      actual_rest: "0",
      subject: "فروشگاه",
    },
  ]);

  const archive = buildMonthlyAiArchive(jy, jm);
  assert.ok(archive.includes('ستون سوم پلنر ("فروشگاه"): ساعات حضور در فروشگاه خانوادگی خارج از برنامه درس'));
  assert.ok(archive.includes("فروشگاه 420د از برنامه 420د (تحقق 100%)"));
  assert.ok(archive.includes("اصلی: 90د/120د (75%) | فروشگاه: 420د/420د (100%) | استراحت: 30د"));
  assert.ok(archive.includes("برنامه فروشگاه 420د"));
  assert.ok(archive.includes("واقعی فروشگاه 420د"));

  // Live slot today with running timer on extra-only lane (elapsed_seconds = 900 -> 15m extra)
  const todayExtraSlot = PlannerStore.create(today, {
    time_slot: "10:00 - 13:00",
    plan_main: "",
    plan_extra: "180",
    plan_rest: "0",
    subject: "شیفت امروز",
  });
  PlannerStore.update(todayExtraSlot.id, { elapsed_seconds: 900 });

  const briefing = buildExternalAiBriefing();
  assert.ok(briefing.includes('ستون سوم پلنر ("فروشگاه"): ساعات حضور در فروشگاه خانوادگی خارج از برنامه درس'));
  assert.ok(briefing.includes("باید زمان برنامه‌ریزی را در فیلد اختیاری `plan_extra` بگذاری"));
  assert.ok(briefing.includes("فیلدهای `actual_main`، `actual_extra`، `actual_rest`"));
  assert.ok(briefing.includes("اصلی: 90د/120د (75%) | فروشگاه: 420د/420د (100%) | استراحت: 30د"));
  assert.ok(briefing.includes("09:00-16:00 [فروشگاه: 420د/420د]"));
  assert.ok(briefing.includes('plan_extra="180"'));
  assert.ok(briefing.includes("فروشگاه: 15د/180د"));
});

test("focusflow_patch_v2 update_planner and update_planner_preset apply plan_extra and preserve omitted actual_extra", async () => {
  resetStorage();
  const today = getGregorianToday();
  const tomorrow = addDays(today, 1);

  const existingShopRow = PlannerStore.create(today, {
    time_slot: "09:00 - 14:00",
    plan_main: "",
    plan_extra: "300",
    plan_rest: "0",
    actual_main: "",
    actual_extra: "250",
    actual_rest: "10",
    subject: "مغازه",
  });

  const parsed = parseExternalAiPatch(
    JSON.stringify({
      format: "focusflow_patch_v2",
      update_planner_preset: {
        mode: "create_and_activate",
        name: "الگوی جدید با ستون سوم",
        activate: true,
        slots: [
          { time_slot: "07:00 - 08:30", plan_main: "90", plan_rest: "15", subject: "فیزیک" },
          { time_slot: "09:00 - 13:00", plan_main: "", plan_extra: "240", plan_rest: "0", subject: "مغازه" },
        ],
      },
      update_planner: [
        {
          date: today,
          mode: "merge",
          slots: [
            {
              entryId: existingShopRow.id,
              time_slot: "09:00 - 15:00",
              plan_main: "",
              plan_extra: "360",
              plan_rest: "0",
              subject: "مغازه شیفت کامل",
            },
            {
              time_slot: "18:00 - 20:00",
              plan_main: "",
              plan_extra: "120",
              plan_rest: "0",
              actual_extra: "110",
              subject: "کمک به کار",
            },
          ],
        },
        {
          date: tomorrow,
          mode: "replace_day",
          slots: [
            {
              time_slot: "10:00 - 14:00",
              plan_main: "",
              plan_extra: "240",
              plan_rest: "0",
              subject: "فروشگاه فردا",
            },
          ],
        },
      ],
    })
  );

  assert.equal(parsed.ok, true);
  assert.equal(parsed.preview.plannerPreset?.totalPlanMainMinutes, 90);
  assert.equal(parsed.preview.plannerPreset?.totalPlanExtraMinutes, 240);

  const applied = await applyExternalAiPatch(parsed.patch!);
  assert.equal(applied.plannerPresetUpdated, true);
  assert.equal(applied.plannerSlotsUpdated, 3);

  const activePreset = PlannerPresetStore.list().find((p) => p.name === "الگوی جدید با ستون سوم");
  assert.ok(activePreset);
  assert.equal(activePreset!.slots[1].plan_extra, "240");

  const todayAfter = PlannerStore.listByDate(today);
  const editedRow = todayAfter.find((s) => s.id === existingShopRow.id);
  assert.ok(editedRow);
  assert.equal(editedRow!.plan_extra, "360");
  assert.equal(editedRow!.actual_extra, "250"); // Preserved when omitted in merge

  const addedRow = todayAfter.find((s) => s.subject === "کمک به کار");
  assert.ok(addedRow);
  assert.equal(addedRow!.plan_extra, "120");
  assert.equal(addedRow!.actual_extra, "110");

  const tomorrowAfter = PlannerStore.listByDate(tomorrow);
  assert.equal(tomorrowAfter.length, 1);
  assert.equal(tomorrowAfter[0].plan_extra, "240");
  assert.equal(tomorrowAfter[0].actual_extra, "");
});

test("buildExternalAiBriefing enforces task-to-planner linking, anchor-only travel planning, and tags missed auto-rest vs verified rest slots", () => {
  resetStorage();
  const today = getGregorianToday();
  const yesterday = addDays(today, -1);

  PlannerStore.replaceDayEntries(yesterday, [
    {
      time_slot: "07:00 - 08:00",
      plan_main: "60",
      plan_extra: "",
      plan_rest: "0",
      actual_main: "",
      actual_extra: "",
      actual_rest: "60",
      is_checked: false,
      subject: "استراحت",
    },
    {
      time_slot: "13:00 - 14:00",
      plan_main: "",
      plan_extra: "",
      plan_rest: "60",
      actual_main: "",
      actual_extra: "",
      actual_rest: "60",
      is_checked: true,
      subject: "ناهار",
    },
  ]);

  PlannerStore.replaceDayEntries(today, [
    {
      time_slot: "00:00 - 00:15",
      plan_main: "15",
      plan_extra: "",
      plan_rest: "0",
      actual_main: "",
      actual_extra: "",
      actual_rest: "15",
      is_checked: false,
      subject: "مطالعه ازدست‌رفته",
    },
    {
      time_slot: "00:15 - 00:30",
      plan_main: "",
      plan_extra: "",
      plan_rest: "15",
      actual_main: "",
      actual_extra: "",
      actual_rest: "15",
      is_checked: true,
      subject: "روتین صبح",
    },
  ]);

  const briefing = buildExternalAiBriefing();

  // Section A new rules
  assert.ok(briefing.includes("[CRITICAL TASK-TO-PLANNER LINKING RULE]"));
  assert.ok(briefing.includes("WRONG ❌"));
  assert.ok(briefing.includes("RIGHT ✅"));
  assert.ok(briefing.includes("[ANCHOR-ONLY PLANNING FOR TRAVEL / UNPREDICTABLE DAYS]"));
  assert.ok(briefing.includes("تایم آزاد / منعطف"));
  assert.ok(briefing.includes("[MEANING OF checked=true / ✓]"));
  assert.ok(briefing.includes("به معنای انجام ۱۰۰٪ زمان برنامه‌ریزی‌شده نیست"));
  assert.ok(briefing.includes("manually verified / logged by the user"));
  assert.ok(briefing.includes("مقادیر عددی `actual_main` / `actual_extra` را با `plan_main` / `plan_extra` مقایسه کن"));

  // Section B 7-day hourly logs (yesterday)
  assert.ok(briefing.includes("07:00-08:00 [برنامه 60د | واقعی 0د | استراحت 60د | [MISSED / AUTO-REST]]"));
  assert.ok(briefing.includes("13:00-14:00 [برنامه استراحت 60د | استراحت 60د | ✓]"));

  // Section C today's slots
  assert.ok(briefing.includes('subject="مطالعه ازدست‌رفته"') && briefing.includes("running=false | [MISSED / AUTO-REST]"));
  assert.ok(briefing.includes('subject="روتین صبح"') && briefing.includes("running=false | ✓"));
});

test("buildExternalAiBriefing and buildMonthlyAiArchive preserve missed slot subject, #tags, linked task/subtask/habit, and avoid false auto-rest on unchecked pure rest", () => {
  resetStorage();
  const today = getGregorianToday();
  const yesterday = addDays(today, -1);
  const [yy, ym, yd] = yesterday.split("-").map(Number);
  const [jy, jm] = gregorianToJalali(yy, ym, yd);

  const task = TaskStore.create({
    title: "مرور زیست فصل ۴",
    priority: "high",
    scheduled_date: yesterday,
    status: "todo",
    kanban_column: "todo",
    elapsed_seconds: 0,
    timer_started_at: null,
    timeline_slot: null,
    timeline_date: null,
    intervals: [],
    activity_id: null,
    description: "[ ] تست زمان‌دار گفتار ۱\n[ ] خلاصه‌نویسی شکل‌ها",
  });
  const habit = HabitStore.create({ name: "مرور روزانه نکات", color: "#10b981", completed_dates: [] });

  PlannerStore.replaceDayEntries(yesterday, [
    {
      time_slot: "08:00 - 09:30",
      plan_main: "60",
      plan_extra: "15",
      plan_rest: "15",
      actual_main: "",
      actual_extra: "",
      actual_rest: "90",
      is_checked: false,
      subject: "زیست #فصل_۴ #تست",
      task_id: task.id,
      habit_id: habit.id,
    },
    {
      time_slot: "13:00 - 14:00",
      plan_main: "",
      plan_extra: "",
      plan_rest: "60",
      actual_main: "",
      actual_extra: "",
      actual_rest: "60",
      is_checked: false,
      subject: "استراحت بدون تیک",
    },
  ]);

  PlannerStore.replaceDayEntries(today, [
    {
      time_slot: "00:00 - 00:15",
      plan_main: "15",
      plan_extra: "",
      plan_rest: "0",
      actual_main: "",
      actual_extra: "",
      actual_rest: "15",
      is_checked: false,
      subject: "مطالعه ازدست‌رفته #فوری",
      task_id: task.id,
      habit_id: habit.id,
    },
  ]);

  const briefing = buildExternalAiBriefing();

  // 7-day history reports subject, hashtags, linked task, pending subtask, and habit
  assert.ok(
    briefing.includes(
      '08:00-09:30 [اصلی: 0د/60د | امور جانبی: 0د/15د | استراحت: 90د | [MISSED / AUTO-REST]] — "زیست #فصل_۴ #تست" (تسک: مرور زیست فصل ۴ · ساب‌تسک: تست زمان‌دار گفتار ۱ · عادت: مرور روزانه نکات)'
    )
  );
  // Pure plan_rest slot without is_checked must not be tagged [MISSED / AUTO-REST]
  assert.ok(briefing.includes('13:00-14:00 [برنامه استراحت 60د | استراحت 60د] — "استراحت بدون تیک"'));

  // 3-day planner reports subject, plans, and linked task/subtask/habit
  assert.ok(
    briefing.includes(
      `subject="مطالعه ازدست‌رفته #فوری" | plan_main="15" | plan_extra="" | plan_rest="0" | actual_main="" | actual_extra="" | actual_rest="15" | task_id="${task.id}" | task="مرور زیست فصل ۴" | subtask="تست زمان‌دار گفتار ۱" | habit_id="${habit.id}" | habit="مرور روزانه نکات" | checked=false | elapsed_min=0 | running=false | [MISSED / AUTO-REST]`
    )
  );

  // Monthly archive reports linked task/subtask/habit and missed auto-rest status
  const archive = buildMonthlyAiArchive(jy, jm);
  assert.ok(
    archive.includes(
      "- 08:00 - 09:30 [○] زیست #فصل_۴ #تست [تسک: مرور زیست فصل ۴ · ساب‌تسک: تست زمان‌دار گفتار ۱ | عادت: مرور روزانه نکات] (برنامه اصلی 60د | برنامه امور جانبی 15د | برنامه استراحت 15د | واقعی 0د | استراحت خودکار 90د — انجام‌نشده)"
    )
  );
});

test("focusflow_patch_v2 merge restoration updates actuals without wiping omitted subject, plans, or task/habit links", async () => {
  resetStorage();
  const today = getGregorianToday();
  const tomorrow = addDays(today, 1);

  const task = TaskStore.create({
    title: "تمرین شیمی آلی",
    priority: "medium",
    scheduled_date: today,
    status: "todo",
    kanban_column: "todo",
    elapsed_seconds: 0,
    timer_started_at: null,
    timeline_slot: null,
    timeline_date: null,
    intervals: [],
    activity_id: null,
  });
  const habit = HabitStore.create({ name: "حل تست روزانه", color: "#6366f1", completed_dates: [] });

  const missedEntry = PlannerStore.create(today, {
    time_slot: "08:00 - 09:30",
    plan_main: "75",
    plan_extra: "15",
    plan_rest: "0",
    actual_main: "",
    actual_extra: "",
    actual_rest: "90",
    is_checked: false,
    subject: "شیمی آلی #فصل_۲",
    task_id: task.id,
    habit_id: habit.id,
  });

  const parsed = parseExternalAiPatch(
    JSON.stringify({
      format: "focusflow_patch_v2",
      update_planner: [
        {
          date: today,
          mode: "merge",
          slots: [
            {
              entryId: missedEntry.id,
              actual_main: "70",
              actual_rest: "20",
              is_checked: true,
            },
          ],
        },
        {
          date: tomorrow,
          mode: "replace_day",
          slots: [
            {
              time_slot: "10:00 - 11:00",
              plan_main: "60",
              plan_rest: "0",
              subject: "مرور شیمی",
              task_id: task.id,
              habit_id: habit.id,
            },
          ],
        },
      ],
    })
  );

  assert.equal(parsed.ok, true);
  assert.equal(parsed.preview.plannerDays.length, 2);
  assert.equal(parsed.preview.plannerDays[0].item.slots[0].subject, undefined);
  assert.equal(parsed.preview.plannerDays[0].item.slots[0].plan_main, undefined);

  const res = await applyExternalAiPatch(parsed.patch!);
  assert.equal(res.plannerSlotsUpdated, 2);

  const restored = PlannerStore.get(missedEntry.id)!;
  assert.equal(restored.subject, "شیمی آلی #فصل_۲");
  assert.equal(restored.time_slot, "08:00 - 09:30");
  assert.equal(restored.plan_main, "75");
  assert.equal(restored.plan_extra, "15");
  assert.equal(restored.plan_rest, "0");
  assert.equal(restored.task_id, task.id);
  assert.equal(restored.habit_id, habit.id);
  assert.equal(restored.actual_main, "70");
  assert.equal(restored.actual_rest, "20");
  assert.equal(restored.is_checked, true);

  const tomorrowSlots = PlannerStore.listByDate(tomorrow);
  assert.equal(tomorrowSlots[0].habit_id, habit.id);
  assert.equal(tomorrowSlots[0].task_id, task.id);
});

test("buildExternalAiBriefing includes manage_calls docs and live call scenarios without exposing binary audio", () => {
  resetStorage();
  const scenario = CallScenarioStore.create({
    title: "تماس مرور روز هشتم",
    enabled: true,
    trigger_mode: "scheduled",
    time: "09:30",
    schedule_type: "specific_date",
    target_date: "2026-12-20",
    allow_snooze: false,
    snooze_minutes: 10,
    allowed_views: ["ai", "planner"],
    ringtone_local_ref: "audio_ring_1.webm",
    ringtone_local_label: "زنگ بیدارباش",
    steps: [
      {
        id: "st_talk",
        text: "با هوش مصنوعی درباره پله دوم صحبت کن",
        step_type: "guided_views",
        local_audio_ref: "audio_step_1.webm",
        local_audio_label: "صدای خودم",
      },
    ],
  });

  const briefing = buildExternalAiBriefing();
  assert.ok(briefing.includes("قانون تماس‌های اجباری اندروید (`manage_calls`"));
  assert.ok(briefing.includes("تماس مرور روز هشتم"));
  assert.ok(briefing.includes(`callId=${scenario.id}`));
  assert.ok(briefing.includes("stepId=st_talk"));
  assert.ok(briefing.includes("type=guided_views"));
  assert.ok(!briefing.includes("audio_ring_1.webm"));
  assert.ok(!briefing.includes("audio_step_1.webm"));
});

test("focusflow_patch_v2 manage_calls resolves @ref links, preserves device-local audio refs on update, and enforces opt-in delete", async () => {
  resetStorage();
  const today = getGregorianToday();

  const existing = CallScenarioStore.create({
    title: "روتین صبحگاهی",
    enabled: true,
    trigger_mode: "morning_on_open",
    time: "07:00",
    schedule_type: "daily",
    allow_snooze: true,
    snooze_minutes: 10,
    ringtone_local_ref: "ring_local_123.mp3",
    ringtone_local_label: "زنگ ملایم",
    steps: [
      {
        id: "step_keep_audio",
        text: "سیرتو بخور",
        step_type: "confirm",
        local_audio_ref: "step_audio_abc.webm",
        local_audio_label: "ویس صبحانه",
      },
      {
        id: "step_remove_me",
        text: "مرحله قدیمی",
        step_type: "confirm",
      },
    ],
  });

  const toDeleteLater = CallScenarioStore.create({
    title: "تماس قابل حذف",
    enabled: false,
    trigger_mode: "scheduled",
    time: "22:00",
    schedule_type: "daily",
    allow_snooze: true,
    snooze_minutes: 5,
    steps: [{ id: "del_s1", text: "تست", step_type: "confirm" }],
  });

  const parsed = parseExternalAiPatch(
    JSON.stringify({
      format: "focusflow_patch_v2",
      summary: "مدیریت تماس‌ها",
      create_tasks: [
        {
          client_ref: "day8_review",
          title: "بازبینی برنامه با AI",
          priority: "high",
          scheduled_date: today,
        },
      ],
      manage_calls: [
        {
          op: "add",
          title: "تماس روز هشتم",
          enabled: true,
          trigger_mode: "scheduled",
          time: "10:00",
          schedule_type: "specific_date",
          target_date: today,
          allow_snooze: false,
          snooze_minutes: 10,
          allowed_views: ["ai", "planner"],
          steps: [
            {
              text: "با AI درباره پله دوم صحبت کن",
              step_type: "guided_views",
              linked_task_id: "@ref:day8_review",
              auto_complete_linked: true,
            },
          ],
        },
        {
          op: "update",
          callId: existing.id,
          title: "روتین صبحگاهی جدید",
          steps: [
            {
              id: "step_keep_audio",
              text: "سیر و آب گرم بخور",
              step_type: "confirm",
            },
            {
              id: "step_new_timer",
              text: "۱۵ دقیقه کتاب بخون",
              step_type: "timer",
              duration_minutes: 15,
            },
          ],
        },
        {
          op: "delete",
          callId: toDeleteLater.id,
        },
      ],
    })
  );

  assert.equal(parsed.ok, true);
  assert.equal(parsed.preview.manageCalls.length, 3);
  assert.equal(parsed.preview.manageCalls[0].stepRefResolutions?.[0]?.found, true);
  assert.equal(parsed.preview.manageCalls[1].preservedAudioCount, 2);

  // Default apply (allowCallDeletes omitted/false) must NOT delete toDeleteLater
  const firstApply = await applyExternalAiPatch(parsed.patch!);
  assert.equal(firstApply.callsChanged, 2);
  assert.ok(CallScenarioStore.get(toDeleteLater.id));

  const createdDay8 = CallScenarioStore.list().find((c) => c.title === "تماس روز هشتم")!;
  assert.ok(createdDay8);
  assert.equal(createdDay8.allow_snooze, false);
  assert.deepEqual(createdDay8.allowed_views, ["ai", "planner"]);
  const createdTask = TaskStore.list().find((t) => t.title === "بازبینی برنامه با AI")!;
  assert.equal(createdDay8.steps[0].linked_task_id, createdTask.id);
  assert.equal(createdDay8.steps[0].auto_complete_linked, true);

  const updatedExisting = CallScenarioStore.get(existing.id)!;
  assert.equal(updatedExisting.title, "روتین صبحگاهی جدید");
  assert.equal(updatedExisting.ringtone_local_ref, "ring_local_123.mp3");
  assert.equal(updatedExisting.ringtone_local_label, "زنگ ملایم");
  assert.equal(updatedExisting.steps.length, 2);
  assert.equal(updatedExisting.steps[0].local_audio_ref, "step_audio_abc.webm");
  assert.equal(updatedExisting.steps[0].local_audio_label, "ویس صبحانه");
  assert.equal(updatedExisting.steps[1].step_type, "timer");
  assert.equal(updatedExisting.steps[1].duration_minutes, 15);

  // Opt-in delete deletes only when allowCallDeletes + selectedDeleteCallIds approve it
  const secondApply = await applyExternalAiPatch(parsed.patch!, {
    createTasks: false,
    manageCalls: false,
    allowCallDeletes: true,
    selectedDeleteCallIds: [toDeleteLater.id],
  });
  assert.equal(secondApply.callsChanged, 1);
  assert.equal(CallScenarioStore.get(toDeleteLater.id), null);
});




