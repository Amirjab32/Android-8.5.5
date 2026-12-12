import { PlannerStore, PlannerEntry, TaskStore, HabitStore } from "./store";
import { flushActiveSubtaskOnTaskTransition } from "./subtaskTiming";
import { addDays } from "./shamsi";

export type PlannerTimerLane = "main" | "extra" | "rest";

export interface ActivePlannerTimer {
  entryId: string;
  date: string;
  timeSlot: string;
  subject: string;
  taskId?: string | null;
  taskTitle?: string;
  habitId?: string | null;
  habitName?: string;
  targetDurationMinutes: number; // ملاک زمان هدف: برنامه اصلی یا ستون سوم (در نبود اصلی)
  targetLane?: PlannerTimerLane;
  threshold: number;
  startedAt: number; // ms timestamp
  accumulatedSeconds: number;
}

export interface TimeSlotBounds {
  startMin: number;
  endMin: number;
  durationMin: number;
  crossesMidnight: boolean;
}

const TIMER_KEY = "focusflow_active_planner_timer";

export function toLocalIsoDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// مبدل جامع تمام ارقام فارسی و عربی به انگلیسی برای پردازش دقیق
export function toEnglishDigits(str: string): string {
  if (!str) return "";
  return str
    .replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d).toString())
    .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d).toString());
}

// پارسر هوشمند و بسیار منعطف مقادیر ورودی مطالعه به دقیقه
export function parseMinutesValue(val: string | undefined, isRest: boolean = false): number {
  if (!val) return 0;
  let str = val.trim().toLowerCase();

  // ۱. تبدیل تمام رقم‌های فارسی و عربی به انگلیسی
  str = toEnglishDigits(str);

  // ۲. هندل کردن اصطلاحات خاص فارسی مثل "نیم ساعت"، "ساعت و نیم"
  if (str === "نیم" || str === "نیم ساعت" || str === "نیم‌ساعت") {
    return 30;
  }
  if (str === "ربع" || str === "ربع ساعت" || str === "یک ربع") {
    return 15;
  }
  if (str === "سه ربع") {
    return 45;
  }

  // ۳. فرمت ساختاری مثل 1:30
  if (/:/.test(str)) {
    const parts = str.split(":").map(Number);
    const hrs = parts[0] || 0;
    const mins = parts[1] || 0;
    return hrs * 60 + mins;
  }

  // ۴. بررسی وجود کلمات کلیدی "ساعت" و "دقیقه" به همراه "و نیم"
  const hasHoursUnit = /ساعت|h|hour|hr/i.test(str);
  const hasMinutesUnit = /دقیقه|min|minute|دق/i.test(str);
  const hasHalfHour = /و نیم|و‌نیم/i.test(str);

  // اگر هم ساعت و هم دقیقه ذکر شده باشد، مثلاً "1 ساعت و 30 دقیقه" یا "1h 30m"
  if (hasHoursUnit && hasMinutesUnit) {
    const numbers = str.match(/[0-9.]+/g);
    if (numbers && numbers.length >= 2) {
      const hrs = parseFloat(numbers[0]) || 0;
      const mins = parseFloat(numbers[1]) || 0;
      return Math.round(hrs * 60 + mins);
    }
  }

  const numMatch = str.match(/[0-9.]+/);
  if (!numMatch) {
    if (/ساعت و نیم|ساعت‌ونیم/.test(str)) return 90;
    if (/یک ساعت/.test(str)) return 60;
    if (/دو ساعت/.test(str)) return 120;
    if (/سه ساعت/.test(str)) return 180;
    return 0;
  }

  const num = parseFloat(numMatch[0]);
  if (isNaN(num)) return 0;

  let extraMins = 0;
  if (hasHalfHour) {
    extraMins = 30;
  }

  if (hasHoursUnit) {
    return Math.round(num * 60) + extraMins;
  }

  if (hasMinutesUnit) {
    return Math.round(num);
  }

  // اگر فیلد استراحت باشد، به هیچ وجه فرض ساعت بودن برای اعداد کوچک نمی‌کنیم
  if (isRest) {
    return Math.round(num);
  }

  // اگر "و نیم" داشت، فرض می‌کنیم ساعت است (مثلاً "1 و نیم" -> 90 دقیقه)
  if (hasHalfHour) {
    return Math.round(num * 60) + 30;
  }

  // ۱. اگر عدد اعشاری باشد (مثل 1.5)، ساعت است.
  if (str.includes(".") || str.includes("٫")) {
    return Math.round(num * 60);
  }

  // ۲. در غیر این صورت، ورودی بر حسب دقیقه است (مثل 3، 15، 45، 60، 90، 120)
  return Math.round(num);
}

// استخراج دقیق شروع، پایان، طول و عبور از نیمه‌شب یک بازه زمانی
export function parseTimeSlotBounds(slot: string): TimeSlotBounds | null {
  if (!slot) return null;

  // ۱. تبدیل ارقام فارسی و عربی به انگلیسی
  let str = toEnglishDigits(slot);

  // ۲. حذف کاراکترهای کنترل جهت متن LTR/RTL (مثل \u200e و \u200f)
  str = str.replace(/[\u200e\u200f\u202a\u202b\u202c\u202d\u202e\ufeff]/g, "");

  // ۳. جایگزینی تمام انواع خط تیره، اسلش، تیلدا و کلمات جداکننده رایج با "-"
  str = str.replace(/[\s]*[ـ\-‐‑‒–—―⁃⁻₋−➖_~〜〰\/\\]+[\s]*/g, "-");
  str = str.replace(/(تا ساعت|الی ساعت|تا|الی|to)/gi, "-");

  let parts = str.split("-").map((p) => p.trim()).filter(Boolean);

  // ۴. اگر جداکننده استاندارد پیدا نشد، دو زمان مجزا با فرمت ساعت:دقیقه یا عدد ۳-۴ رقمی را پیدا می‌کنیم
  if (parts.length !== 2) {
    const timeMatches = str.match(/\d{1,2}[:.٫]\d{2}/g);
    if (timeMatches && timeMatches.length === 2) {
      parts = [timeMatches[0], timeMatches[1]];
    } else {
      const numberMatches = str.match(/\d{3,4}/g);
      if (numberMatches && numberMatches.length === 2) {
        parts = [numberMatches[0], numberMatches[1]];
      } else {
        return null;
      }
    }
  }

  const parseTimeStr = (t: string, allow24AsEnd: boolean): { h: number; m: number } | null => {
    const normalized = t.replace(/[./\\٫]/g, ":");
    const clean = normalized.replace(/[^0-9:]/g, "");
    if (!clean) return null;

    let h = 0;
    let m = 0;

    if (clean.includes(":")) {
      const bits = clean.split(":").map(Number);
      h = bits[0] || 0;
      m = bits[1] || 0;
    } else {
      const num = Number(clean);
      if (num >= 100 && num <= 2400) {
        h = Math.floor(num / 100);
        m = num % 100;
      } else {
        h = num;
        m = 0;
      }
    }

    // تشخیص عصر / شب / بعد از ظهر / PM
    const isPm = /pm|بعد از ظهر|بعد‌از‌ظهر|عصر|شب/i.test(t);
    if (isPm && h < 12) {
      h += 12;
    }

    // تشخیص صبح / قبل از ظهر / AM
    const isAm = /am|صبح|قبل از ظهر|قبل‌از‌ظهر/i.test(t);
    if (isAm && h === 12) {
      h = 0;
    }

    if (h === 24 && m === 0) {
      return { h: allow24AsEnd ? 24 : 0, m: 0 };
    }
    if (h >= 0 && h < 24 && m >= 0 && m < 60) {
      return { h, m };
    }
    return null;
  };

  const start = parseTimeStr(parts[0], false);
  const end = parseTimeStr(parts[1], true);
  if (!start || !end) return null;

  let startMin = start.h * 60 + start.m;
  let endMin = end.h * 60 + end.m;
  let crossesMidnight = false;

  let diff = endMin - startMin;
  if (diff < 0) {
    const absDiff = Math.abs(diff);
    if (absDiff < 720) {
      // ترتیب شروع و پایان برعکس تایپ شده است
      const temp = startMin;
      startMin = endMin;
      endMin = temp;
      diff = endMin - startMin;
    } else {
      // بازه از نیمه‌شب عبور کرده است
      crossesMidnight = true;
      diff = diff + 1440;
    }
  }

  if (diff <= 0) return null;

  return {
    startMin,
    endMin,
    durationMin: diff,
    crossesMidnight,
  };
}

// پارسر قدرتمند طول بازه زمانی به دقیقه
export function parseTimeSlotDuration(slot: string): number {
  const bounds = parseTimeSlotBounds(slot);
  if (bounds) return bounds.durationMin;
  if (!slot) return 0;

  let str = toEnglishDigits(slot);
  str = str.replace(/[\u200e\u200f\u202a\u202b\u202c\u202d\u202e\ufeff]/g, "");
  const hasRangeSeparator = /[\-‐‑‒–—―⁃⁻₋−➖_~〜〰\/\\]|تا|الی|\bto\b/i.test(str);
  if (!hasRangeSeparator && !/\d{1,2}[:.٫]\d{2}/.test(str)) {
    const singleMins = parseMinutesValue(str);
    if (singleMins > 0) return singleMins;
  }
  return 0;
}

// بررسی دقیق اینکه آیا یک بازه زمانی در تاریخ داده‌شده به پایان رسیده است یا خیر
export function hasTimeSlotEnded(
  slot: string,
  dateStr: string,
  now: Date = new Date()
): boolean {
  if (!slot || !dateStr) return false;
  const bounds = parseTimeSlotBounds(slot);
  if (!bounds) return false;

  const todayStr = toLocalIsoDate(now);
  if (dateStr > todayStr) return false;

  const currentMin = now.getHours() * 60 + now.getMinutes();

  if (dateStr === todayStr) {
    if (!bounds.crossesMidnight) {
      return currentMin >= bounds.endMin;
    }
    return false;
  }

  const yesterdayStr = addDays(todayStr, -1);
  if (dateStr === yesterdayStr && bounds.crossesMidnight && currentMin < bounds.endMin) {
    return false;
  }
  return true;
}

// بررسی دقیق اینکه آیا یک بازه زمانی شامل زمان لحظه‌ای کنونی است یا خیر
export function isSlotCurrentTime(
  slot: string,
  dateStr: string,
  now: Date = new Date()
): boolean {
  if (!slot || !dateStr) return false;
  if (dateStr !== toLocalIsoDate(now)) return false;

  const bounds = parseTimeSlotBounds(slot);
  if (!bounds) return false;

  const currentMin = now.getHours() * 60 + now.getMinutes();
  if (bounds.crossesMidnight) {
    return currentMin >= bounds.startMin || currentMin < bounds.endMin;
  }
  return currentMin >= bounds.startMin && currentMin < bounds.endMin;
}

function stopLinkedTaskTimerSafe(
  taskId: string,
  now: number,
  fallbackElapsedSeconds: number = 0
): void {
  const task = TaskStore.list().find((t) => t.id === taskId);
  if (!task) return;

  const taskBaseSeconds = task.elapsed_seconds || 0;
  const hasRunningTaskTimer =
    typeof task.timer_started_at === "number" && Number.isFinite(task.timer_started_at);
  const sessionSeconds = hasRunningTaskTimer
    ? Math.max(0, Math.floor((now - task.timer_started_at!) / 1000))
    : task.status === "done"
      ? 0
      : Math.max(0, fallbackElapsedSeconds);
  const updatedTaskSeconds = taskBaseSeconds + sessionSeconds;
  const nextStatus = task.status === "done" ? "done" : "todo";
  const subtaskPatch = flushActiveSubtaskOnTaskTransition(task, nextStatus, now);

  if (task.status === "done") {
    TaskStore.update(task.id, {
      ...subtaskPatch,
      timer_started_at: null,
      elapsed_seconds: updatedTaskSeconds,
    });
  } else {
    TaskStore.update(task.id, {
      ...subtaskPatch,
      status: "todo",
      kanban_column: "todo",
      timer_started_at: null,
      elapsed_seconds: updatedTaskSeconds,
    });
  }
}

export function resolvePlannerTimerLane(
  entry: Pick<PlannerEntry, "plan_main" | "plan_extra"> & { plan_rest?: string }
): PlannerTimerLane {
  if (parseMinutesValue(entry.plan_main) > 0) return "main";
  if (parseMinutesValue(entry.plan_extra) > 0) return "extra";
  if (parseMinutesValue(entry.plan_rest, true) > 0) return "rest";
  return "main";
}

export const PlannerTimerService = {
  getActiveTimer(): ActivePlannerTimer | null {
    if (typeof window === "undefined" || !window.localStorage) return null;
    try {
      const raw = localStorage.getItem(TIMER_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  },

  startTimer(entry: PlannerEntry, targetDurationMinutes: number): ActivePlannerTimer {
    const globalThreshold = PlannerStore.getGlobalThreshold();
    const threshold = (entry.custom_threshold !== undefined && entry.custom_threshold !== null)
      ? entry.custom_threshold
      : globalThreshold;

    let taskTitle = "";
    if (entry.task_id) {
      const task = TaskStore.list().find((t) => t.id === entry.task_id);
      if (task) {
        const now = Date.now();
        const subtaskPatch = flushActiveSubtaskOnTaskTransition(task, "in_progress", now);
        taskTitle = task.title;
        // فعال‌سازی تایمر تسک همگام با پلنر
        TaskStore.update(task.id, {
          ...subtaskPatch,
          status: "in_progress",
          kanban_column: "in_progress",
          timer_started_at: now
        });
      }
    }

    let habitName = "";
    if (entry.habit_id) {
      const habit = HabitStore.list().find((h) => h.id === entry.habit_id);
      if (habit) habitName = habit.name;
    }

    const targetLane = resolvePlannerTimerLane(entry);
    const currentLaneActual =
      targetLane === "extra"
        ? entry.actual_extra
        : targetLane === "rest"
          ? entry.actual_rest
          : entry.actual_main;
    const initialAccumulated = (entry.elapsed_seconds && entry.elapsed_seconds > 0)
      ? entry.elapsed_seconds
      : (currentLaneActual ? parseMinutesValue(currentLaneActual, targetLane === "rest") * 60 : 0);

    const timerState: ActivePlannerTimer = {
      entryId: entry.id,
      date: entry.date,
      timeSlot: entry.time_slot,
      subject: entry.subject || taskTitle || habitName || "فعالیت بدون عنوان",
      taskId: entry.task_id,
      taskTitle,
      habitId: entry.habit_id,
      habitName,
      targetDurationMinutes: targetDurationMinutes > 0 ? targetDurationMinutes : 60,
      targetLane,
      threshold,
      startedAt: Date.now(),
      accumulatedSeconds: initialAccumulated,
    };

    localStorage.setItem(TIMER_KEY, JSON.stringify(timerState));
    // هنگام شروع یا ادامه تایمر، وضعیت تیک بازه لغو می‌شود چون بازه در حال اجراست
    PlannerStore.update(entry.id, { 
      timer_started_at: timerState.startedAt,
      is_checked: false 
    });

    window.dispatchEvent(new CustomEvent("focusflow-planner-timer-change", { detail: timerState }));
    window.dispatchEvent(new Event("focusflow-data-changed"));

    return timerState;
  },

  syncRunningTimerLink(entryId: string, updatedEntry: PlannerEntry): ActivePlannerTimer | null {
    const active = this.getActiveTimer();
    if (!active || active.entryId !== entryId) return null;

    const now = Date.now();
    const elapsedNow = Math.max(0, Math.floor((now - active.startedAt) / 1000));
    const prevTaskId = active.taskId ?? null;
    const nextTaskId = updatedEntry.task_id ?? null;

    // ۱. توقف ایمن تسک قبلی بدون تکمیل کردن آن در صورت حذف یا تغییر لینک
    if (prevTaskId && prevTaskId !== nextTaskId) {
      stopLinkedTaskTimerSafe(prevTaskId, now, elapsedNow);
    }

    // ۲. استارت همزمان تسک جدید و سابتسک فعال انتخاب‌شده در مدیریت تسک
    let taskTitle = "";
    if (nextTaskId) {
      const task = TaskStore.list().find((t) => t.id === nextTaskId);
      if (task) {
        taskTitle = task.title;
        if (nextTaskId !== prevTaskId) {
          let taskToStart = task;
          if (
            task.status !== "done" &&
            typeof task.timer_started_at === "number" &&
            Number.isFinite(task.timer_started_at)
          ) {
            const preSession = Math.max(0, Math.floor((now - task.timer_started_at) / 1000));
            const preFlush = flushActiveSubtaskOnTaskTransition(task, "todo", now);
            const flushed = TaskStore.update(task.id, {
              ...preFlush,
              status: "todo",
              kanban_column: "todo",
              timer_started_at: null,
              elapsed_seconds: (task.elapsed_seconds || 0) + preSession,
            });
            if (flushed) taskToStart = flushed;
          }

          const subtaskPatch = flushActiveSubtaskOnTaskTransition(taskToStart, "in_progress", now);
          TaskStore.update(task.id, {
            ...subtaskPatch,
            status: "in_progress",
            kanban_column: "in_progress",
            timer_started_at: now,
          });
        }
      }
    }

    // ۳. به‌روزرسانی اطلاعات activeTimer در localStorage و اطلاع‌رسانی به تایمر شناور
    const nextHabitId = updatedEntry.habit_id ?? null;
    let habitName = "";
    if (nextHabitId) {
      const habit = HabitStore.list().find((h) => h.id === nextHabitId);
      if (habit) habitName = habit.name;
    }

    const globalThreshold = PlannerStore.getGlobalThreshold();
    const threshold = (updatedEntry.custom_threshold !== undefined && updatedEntry.custom_threshold !== null)
      ? updatedEntry.custom_threshold
      : globalThreshold;

    const nextTimerState: ActivePlannerTimer = {
      ...active,
      subject: updatedEntry.subject || taskTitle || habitName || "فعالیت بدون عنوان",
      taskId: nextTaskId,
      taskTitle,
      habitId: nextHabitId,
      habitName,
      threshold,
    };

    localStorage.setItem(TIMER_KEY, JSON.stringify(nextTimerState));
    window.dispatchEvent(new CustomEvent("focusflow-planner-timer-change", { detail: nextTimerState }));
    window.dispatchEvent(new Event("focusflow-data-changed"));

    return nextTimerState;
  },

  stopTimer(entryId?: string): { entry: PlannerEntry | null; percentage: number; isPassed: boolean } | null {
    const active = this.getActiveTimer();
    if (!active) return null;
    if (entryId && active.entryId !== entryId) return null;

    const now = Date.now();
    const elapsedNow = Math.max(0, Math.floor((now - active.startedAt) / 1000));
    const totalSeconds = active.accumulatedSeconds + elapsedNow;
    
    // استفاده از Math.floor تا دقایق ناقص به اشتباه گرد نشوند
    const elapsedMinutes = Math.floor(totalSeconds / 60);

    // محاسبه دقیق ثانیه به ثانیه درصد پیشرفت بر مبنای زمان هدف
    const targetSeconds = (active.targetDurationMinutes > 0 ? active.targetDurationMinutes : 60) * 60;
    const percentage = Math.min(100, Math.floor((totalSeconds / targetSeconds) * 100));
    const isPassed = percentage >= active.threshold;

    const entry = PlannerStore.get(active.entryId);
    let updatedEntry: PlannerEntry | null = null;

    if (entry) {
      const lane: PlannerTimerLane = active.targetLane ?? resolvePlannerTimerLane(entry);

      if (lane === "rest") {
        const currentRest = parseMinutesValue(entry.actual_rest, true);
        const finalRestMinutes = Math.max(currentRest, elapsedMinutes);
        const hasRecordedTime = totalSeconds > 0 || finalRestMinutes > 0;
        const checkedAfterStop = hasRecordedTime || isPassed;

        updatedEntry = PlannerStore.update(active.entryId, {
          actual_rest:
            finalRestMinutes > 0 ? finalRestMinutes.toString() : entry.actual_rest,
          elapsed_seconds: totalSeconds,
          timer_started_at: null,
          is_checked: checkedAfterStop,
        });

        if (updatedEntry && isPassed) {
          PlannerStore.syncTaskAndHabit(updatedEntry, true, active.date);
        }
      } else {
        const useExtra = lane === "extra";
        const currentActual = parseMinutesValue(
          useExtra ? entry.actual_extra : entry.actual_main
        );
        const finalActualMinutes = Math.max(currentActual, elapsedMinutes);

        // موازنه استراحت (و) برای برابری دقیق مجموع زمان واقعی با زمان برنامه‌ریزی‌شده یا طول بازه
        const pm = parseMinutesValue(entry.plan_main);
        const pe = parseMinutesValue(entry.plan_extra);
        const pr = parseMinutesValue(entry.plan_rest, true);
        const plannedSum = pm + pe + pr;
        const slotDur = parseTimeSlotDuration(entry.time_slot);
        const targetSpan = plannedSum > 0 ? plannedSum : slotDur;
        const otherWorkedMinutes = useExtra
          ? parseMinutesValue(entry.actual_main)
          : parseMinutesValue(entry.actual_extra);

        let newActualRest = entry.actual_rest;
        if (targetSpan > 0) {
          const balancedRest = Math.max(
            0,
            targetSpan - finalActualMinutes - otherWorkedMinutes
          );
          newActualRest = balancedRest > 0 ? balancedRest.toString() : "0";
        }

        const actualPatch: Partial<PlannerEntry> = useExtra
          ? {
              actual_extra:
                finalActualMinutes > 0
                  ? finalActualMinutes.toString()
                  : entry.actual_extra,
            }
          : {
              actual_main:
                finalActualMinutes > 0
                  ? finalActualMinutes.toString()
                  : entry.actual_main,
            };

        updatedEntry = PlannerStore.update(active.entryId, {
          ...actualPatch,
          actual_rest: newActualRest,
          elapsed_seconds: totalSeconds,
          timer_started_at: null,
          // اگر درصد به حد نصاب رسید تیک می‌خورد، در غیر این صورت تیک نمی‌خورد تا اخطار کاذب ندهد
          is_checked: isPassed,
        });

        if (updatedEntry && isPassed) {
          PlannerStore.syncTaskAndHabit(updatedEntry, true, active.date);
        }
      }
    }

    // توقف ایمن تایمر تسک متصل و ذخیره زمان واقعی آن بدون تکمیل خودکار تسک
    if (active.taskId) {
      stopLinkedTaskTimerSafe(active.taskId, now, elapsedNow);
    }

    localStorage.removeItem(TIMER_KEY);
    window.dispatchEvent(new CustomEvent("focusflow-planner-timer-change", { detail: null }));
    window.dispatchEvent(new Event("focusflow-data-changed"));

    return {
      entry: updatedEntry,
      percentage,
      isPassed
    };
  },

  cancelTimer(entryId?: string): void {
    const active = this.getActiveTimer();
    if (!active) return;
    if (entryId && active.entryId !== entryId) return;

    if (active.taskId) {
      const task = TaskStore.list().find((t) => t.id === active.taskId);
      const subtaskPatch = task && task.active_subtask_started_at
        ? { active_subtask_started_at: null }
        : {};
      TaskStore.update(active.taskId, {
        ...subtaskPatch,
        status: "todo",
        kanban_column: "todo",
        timer_started_at: null
      });
    }

    PlannerStore.update(active.entryId, { timer_started_at: null });
    localStorage.removeItem(TIMER_KEY);
    window.dispatchEvent(new CustomEvent("focusflow-planner-timer-change", { detail: null }));
    window.dispatchEvent(new Event("focusflow-data-changed"));
  }
};

export function computeMissedRestPatch(
  entry: PlannerEntry,
  now: Date,
  activeTimerEntryId?: string | null
): Partial<PlannerEntry> | null {
  // ۲. اگر تایمر فعال روی این ردیف در حال اجراست، به آن دست نزن
  if (activeTimerEntryId === entry.id || Boolean(entry.timer_started_at)) {
    return null;
  }

  // ۳. اگر تیک خورده یا زمان کارکرد ثبت‌شده دارد، به عنوان انجام‌نشده در نظر نگیر
  if (entry.is_checked || (typeof entry.elapsed_seconds === "number" && entry.elapsed_seconds > 0)) {
    return null;
  }

  // ۴. اگر بازه نامعتبر است یا زمان بازه هنوز تمام نشده، دست نزن
  const bounds = parseTimeSlotBounds(entry.time_slot);
  if (!bounds || !hasTimeSlotEnded(entry.time_slot, entry.date, now)) {
    return null;
  }

  // ۵. اگر کاربر از قبل actual_main، actual_extra یا actual_rest را پر کرده (حتی "0")، دستکاری نکن
  const hasActualMain = (entry.actual_main ?? "").trim().length > 0;
  const hasActualExtra = (entry.actual_extra ?? "").trim().length > 0;
  const hasActualRest = (entry.actual_rest ?? "").trim().length > 0;
  if (hasActualMain || hasActualExtra || hasActualRest) {
    return null;
  }

  const plannedSum =
    parseMinutesValue(entry.plan_main) +
    parseMinutesValue(entry.plan_extra) +
    parseMinutesValue(entry.plan_rest, true);
  const targetRest = plannedSum > 0 ? plannedSum : bounds.durationMin;
  if (targetRest <= 0) {
    return null;
  }

  const patch: Partial<PlannerEntry> = {
    actual_rest: String(targetRest),
  };

  if (!(entry.subject || "").trim()) {
    patch.subject = "استراحت";
  }

  return patch;
}

export interface PlannerDayKpis {
  planMain: number;
  actualMain: number;
  planExtra: number;
  actualExtra: number;
  planRest: number;
  actualRest: number;
  checkedCount: number;
  totalSlots: number;
  mainPct: number | null;
  extraPct: number | null;
  restPct: number | null;
  totalUsefulPct: number | null;
  completedSlotsPct: number | null;
}

export function computePlannerDayKpis(entries: PlannerEntry[]): PlannerDayKpis {
  let planMain = 0;
  let actualMain = 0;
  let planExtra = 0;
  let actualExtra = 0;
  let planRest = 0;
  let actualRest = 0;
  let checkedCount = 0;

  for (const entry of entries) {
    planMain += parseMinutesValue(entry.plan_main);
    actualMain += parseMinutesValue(entry.actual_main);
    planExtra += parseMinutesValue(entry.plan_extra);
    actualExtra += parseMinutesValue(entry.actual_extra);
    planRest += parseMinutesValue(entry.plan_rest, true);
    actualRest += parseMinutesValue(entry.actual_rest, true);
    if (entry.is_checked) checkedCount++;
  }

  const mainPct =
    planMain > 0 ? Math.min(100, Math.round((actualMain / planMain) * 100)) : null;
  const extraPct =
    planExtra > 0 ? Math.min(100, Math.round((actualExtra / planExtra) * 100)) : null;
  const restPct =
    planRest > 0 ? Math.min(100, Math.round((actualRest / planRest) * 100)) : null;
  const totalUsefulPlan = planMain + planExtra;
  const totalUsefulActual = actualMain + actualExtra;
  const totalUsefulPct =
    totalUsefulPlan > 0
      ? Math.min(100, Math.round((totalUsefulActual / totalUsefulPlan) * 100))
      : null;
  const completedSlotsPct =
    entries.length > 0 ? Math.round((checkedCount / entries.length) * 100) : null;

  return {
    planMain,
    actualMain,
    planExtra,
    actualExtra,
    planRest,
    actualRest,
    checkedCount,
    totalSlots: entries.length,
    mainPct,
    extraPct,
    restPct,
    totalUsefulPct,
    completedSlotsPct,
  };
}

export function isMissedWorkSlot(
  entry: PlannerEntry,
  dateStr: string,
  now: Date = new Date(),
  activeTimerEntryId?: string | null
): boolean {
  if (activeTimerEntryId === entry.id || Boolean(entry.timer_started_at)) {
    return false;
  }
  if (entry.is_checked || (typeof entry.elapsed_seconds === "number" && entry.elapsed_seconds > 0)) {
    return false;
  }
  if (!hasTimeSlotEnded(entry.time_slot, dateStr, now)) {
    return false;
  }
  const plannedWork = parseMinutesValue(entry.plan_main) + parseMinutesValue(entry.plan_extra);
  if (plannedWork <= 0) {
    return false;
  }
  const actualWork = parseMinutesValue(entry.actual_main) + parseMinutesValue(entry.actual_extra);
  return actualWork === 0;
}

