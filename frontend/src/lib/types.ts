export type Category = 'HEALTH' | 'FITNESS' | 'LEARNING' | 'PRODUCTIVITY' | 'MINDFULNESS' | 'SLEEP' | 'OTHER';
export type Frequency = 'DAILY' | 'WEEKLY' | 'CUSTOM';
export type EntryStatus = 'DONE' | 'MISSED';

export interface User {
  id: string;
  email: string;
  name: string;
  timezone: string;
}

export interface Activity {
  id: string;
  name: string;
  category: Category;
  frequency: Frequency;
  daysOfWeek: number[];
  preferredTime: string | null;
  notes: string | null;
  archived: boolean;
  createdAt: string;
}

export interface Entry {
  id: string;
  activityId: string;
  date: string;
  status: EntryStatus;
  note: string | null;
  completedAt: string | null;
}

export interface ActivityAnalytics {
  activityId: string;
  activityName: string;
  category: string;
  frequency: string;
  currentStreak: number;
  longestStreak: number;
  consistencyRate: number | null;
  windowDays: number;
  scheduledDays: number;
  completedDays: number;
  missedDays: number;
  totalCompleted: number;
  totalMissed: number;
  lastCompletedDate: string | null;
  mostMissedWeekday: number | null;
  bestTime: string | null;
  updatedAt: string;
}

export interface AnalyticsSummary {
  overall: {
    trackedHabits: number;
    averageConsistency: number | null;
    bestCurrentStreak: number;
    totalCompleted: number;
  };
  activities: ActivityAnalytics[];
}

export interface Recommendation {
  activityId: string;
  activityName: string;
  type: string;
  priority: 'high' | 'medium' | 'low';
  message: string;
  suggestedTime?: string;
}

export const CATEGORIES: Category[] = ['HEALTH', 'FITNESS', 'LEARNING', 'PRODUCTIVITY', 'MINDFULNESS', 'SLEEP', 'OTHER'];
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Local calendar date, YYYY-MM-DD (the browser runs in the user's own time zone). */
export function localDate(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toLocaleDateString('en-CA');
}

export function isDueToday(activity: Activity): boolean {
  return activity.frequency === 'DAILY' || activity.daysOfWeek.includes(new Date().getDay());
}

export function scheduleLabel(activity: Pick<Activity, 'frequency' | 'daysOfWeek'>): string {
  if (activity.frequency === 'DAILY') return 'Every day';
  return activity.daysOfWeek.map((d) => WEEKDAYS[d]).join(' · ');
}
