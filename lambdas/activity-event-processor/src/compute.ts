/**
 * Pure analytics + recommendation logic (no AWS calls) - unit tested in test/compute.test.ts.
 *
 * Everything works on calendar dates ("YYYY-MM-DD") in the USER's time zone and on the
 * habit's schedule: a CUSTOM Mon/Wed/Fri habit is never "missed" on a Tuesday.
 */

export type DayStatus = 'DONE' | 'MISSED' | 'CLEARED';

export interface DayRecord {
  date: string;
  status: DayStatus;
  localTime: string | null; // "HH:mm" when it was ticked off
}

export interface Schedule {
  frequency: string; // DAILY | WEEKLY | CUSTOM
  daysOfWeek: number[]; // 0 = Sunday ... 6 = Saturday
}

export interface ActivityAnalytics {
  currentStreak: number; // consecutive scheduled days done, up to today
  longestStreak: number;
  consistencyRate: number | null; // % of scheduled days done in the window, null = not enough data
  windowDays: number; // size of the consistency window (max 30)
  scheduledDays: number; // scheduled days in the window (today excluded until it is tracked)
  completedDays: number;
  missedDays: number; // scheduled days in the window that were missed or left untracked
  totalCompleted: number;
  totalMissed: number;
  lastCompletedDate: string | null;
  mostMissedWeekday: number | null;
  bestTime: string | null; // median completion time, needs >= 3 samples
}

export interface Recommendation {
  type: 'ADJUST_FREQUENCY' | 'MISSED_PATTERN' | 'BEST_TIME' | 'STREAK' | 'LEVEL_UP';
  priority: 'high' | 'medium' | 'low';
  message: string;
  suggestedTime?: string; // BEST_TIME only: the user can accept it as the habit's new preferred time
}

export const WINDOW_DAYS = 30;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// ---------- date helpers ----------

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const dayOfWeek = (date: string): number => new Date(`${date}T00:00:00.000Z`).getUTCDay();

export function dateInZone(instant: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

const toMinutes = (time: string): number => {
  const [h, m] = time.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
const fromMinutes = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

export function isScheduled(date: string, schedule: Schedule): boolean {
  if (schedule.frequency === 'DAILY' || schedule.daysOfWeek.length === 0) return true;
  return schedule.daysOfWeek.includes(dayOfWeek(date));
}

// ---------- analytics ----------

export function computeAnalytics(days: DayRecord[], schedule: Schedule, today: string): ActivityAnalytics {
  const byDate = new Map(days.filter((d) => d.status !== 'CLEARED' && d.date <= today).map((d) => [d.date, d]));
  const dates = [...byDate.keys()].sort();
  const first = dates[0];

  const empty: ActivityAnalytics = {
    currentStreak: 0,
    longestStreak: 0,
    consistencyRate: null,
    windowDays: 0,
    scheduledDays: 0,
    completedDays: 0,
    missedDays: 0,
    totalCompleted: 0,
    totalMissed: 0,
    lastCompletedDate: null,
    mostMissedWeekday: null,
    bestTime: null,
  };
  if (!first) return empty;

  const statusOn = (date: string) => byDate.get(date)?.status;
  // Today is still "in progress" until the user tracks it - it must not break a streak
  const pendingToday = (date: string) => date === today && !byDate.has(date);

  // Current streak: walk back from today over scheduled days
  let currentStreak = 0;
  for (let d = today; d >= first; d = addDays(d, -1)) {
    if (!isScheduled(d, schedule) || pendingToday(d)) continue;
    if (statusOn(d) === 'DONE') currentStreak++;
    else break;
  }

  // Longest streak: walk forward from the first tracked day
  let longestStreak = 0;
  let run = 0;
  for (let d = first; d <= today; d = addDays(d, 1)) {
    if (!isScheduled(d, schedule) || pendingToday(d)) continue;
    if (statusOn(d) === 'DONE') {
      run++;
      longestStreak = Math.max(longestStreak, run);
    } else {
      run = 0;
    }
  }

  // Consistency over the last 30 days (or since the first entry, if newer)
  const windowStart = [first, addDays(today, -(WINDOW_DAYS - 1))].sort().at(-1)!;
  let scheduledDays = 0;
  let completedDays = 0;
  const missedByWeekday = new Array<number>(7).fill(0);
  for (let d = windowStart; d <= today; d = addDays(d, 1)) {
    if (!isScheduled(d, schedule) || pendingToday(d)) continue;
    scheduledDays++;
    if (statusOn(d) === 'DONE') completedDays++;
    else missedByWeekday[dayOfWeek(d)]! += 1;
  }
  const missedDays = scheduledDays - completedDays;

  const maxMissed = Math.max(...missedByWeekday);
  const mostMissedWeekday = maxMissed >= 2 ? missedByWeekday.indexOf(maxMissed) : null;

  const done = [...byDate.values()].filter((d) => d.status === 'DONE');
  const times = done
    .map((d) => d.localTime)
    .filter((t): t is string => !!t)
    .map(toMinutes)
    .sort((a, b) => a - b);
  const bestTime = times.length >= 3 ? fromMinutes(times[Math.floor((times.length - 1) / 2)]!) : null;

  return {
    currentStreak,
    longestStreak,
    consistencyRate: scheduledDays > 0 ? Math.round((completedDays / scheduledDays) * 100) : null,
    windowDays: Math.round((Date.parse(today) - Date.parse(windowStart)) / 86_400_000) + 1,
    scheduledDays,
    completedDays,
    missedDays,
    totalCompleted: done.length,
    totalMissed: [...byDate.values()].filter((d) => d.status === 'MISSED').length,
    lastCompletedDate: done.map((d) => d.date).sort().at(-1) ?? null,
    mostMissedWeekday,
    bestTime,
  };
}

// ---------- recommendations ----------

const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 } as const;

export function computeRecommendations(
  activityName: string,
  a: ActivityAnalytics,
  schedule: Schedule,
  preferredTime: string | null,
): Recommendation[] {
  const recs: Recommendation[] = [];
  const name = `"${activityName}"`;

  // Frequency: struggling for at least a week of scheduled days
  if (a.consistencyRate !== null && a.scheduledDays >= 7 && a.consistencyRate < 50) {
    recs.push({
      type: 'ADJUST_FREQUENCY',
      priority: 'high',
      message:
        schedule.frequency === 'DAILY'
          ? `You completed ${name} on ${a.consistencyRate}% of days. Try 3–4 fixed days a week instead of daily, then build up.`
          : `You completed ${name} on ${a.consistencyRate}% of planned days. Try fewer days per week for now, then build up.`,
    });
  }

  // Timing: the weekday that keeps getting missed
  if (a.mostMissedWeekday !== null) {
    const day = WEEKDAYS[a.mostMissedWeekday];
    recs.push({
      type: 'MISSED_PATTERN',
      priority: 'medium',
      message: `You often miss ${name} on ${day}s. Plan it earlier that day, or move it to another day.`,
    });
  }

  // Timing: when the user actually does it vs the planned time
  if (a.bestTime) {
    if (!preferredTime) {
      recs.push({
        type: 'BEST_TIME',
        priority: 'low',
        message: `You usually finish ${name} around ${a.bestTime}. Set it as your preferred time to get reminded then.`,
        suggestedTime: a.bestTime,
      });
    } else if (Math.abs(toMinutes(a.bestTime) - toMinutes(preferredTime)) >= 60) {
      recs.push({
        type: 'BEST_TIME',
        priority: 'medium',
        message: `You plan ${name} for ${preferredTime} but usually finish it around ${a.bestTime}. Moving it to ${a.bestTime} may fit your day better.`,
        suggestedTime: a.bestTime,
      });
    }
  }

  // Motivation
  if (a.currentStreak >= 3) {
    recs.push({
      type: 'STREAK',
      priority: 'low',
      message:
        a.currentStreak >= a.longestStreak
          ? `${a.currentStreak}-day streak on ${name} — your best ever. Keep going!`
          : `${a.currentStreak}-day streak on ${name}. ${a.longestStreak - a.currentStreak + 1} more to beat your record of ${a.longestStreak}.`,
    });
  }

  if (a.consistencyRate !== null && a.consistencyRate >= 90 && a.scheduledDays >= 14) {
    recs.push({
      type: 'LEVEL_UP',
      priority: 'low',
      message: `${name} is a solid habit (${a.consistencyRate}% over the last ${a.windowDays} days). Ready to add a new one?`,
    });
  }

  return recs.sort((x, y) => PRIORITY_ORDER[x.priority] - PRIORITY_ORDER[y.priority]);
}
