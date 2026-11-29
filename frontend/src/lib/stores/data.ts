import { derived, writable } from 'svelte/store';
import { api } from '../api';
import type { Activity, AnalyticsSummary, Entry, EntryStatus, Recommendation } from '../types';
import { localDate } from '../types';

/* ---------- activity list ---------- */

export const activities = writable<Activity[]>([]);

export async function loadActivities(): Promise<void> {
  const res = await api<{ activities: Activity[] }>('activity', '/activities');
  activities.set(res.activities);
}

export async function createActivity(input: Partial<Activity>): Promise<void> {
  const res = await api<{ activity: Activity }>('activity', '/activities', { method: 'POST', body: input });
  activities.update((list) => [...list, res.activity]);
}

export async function updateActivity(id: string, changes: Partial<Activity>): Promise<Activity> {
  const res = await api<{ activity: Activity }>('activity', `/activities/${id}`, { method: 'PATCH', body: changes });
  activities.update((list) => list.map((a) => (a.id === id ? res.activity : a)));
  return res.activity;
}

/** "Accept" on a BEST_TIME suggestion: the habit's preferred time becomes the suggested time. */
export function acceptTimeRecommendation(activityId: string, time: string): Promise<Activity> {
  return updateActivity(activityId, { preferredTime: time });
}

export async function archiveActivity(id: string): Promise<void> {
  await api('activity', `/activities/${id}`, { method: 'DELETE' });
  activities.update((list) => list.filter((a) => a.id !== id));
}

/* ---------- today's tracking ---------- */

/** activityId -> today's entry */
export const todayEntries = writable<Record<string, Entry>>({});

export async function loadToday(): Promise<void> {
  const today = localDate();
  const res = await api<{ entries: Entry[] }>('tracking', `/tracking/entries?from=${today}&to=${today}`);
  todayEntries.set(Object.fromEntries(res.entries.map((e) => [e.activityId, e])));
}

export async function markToday(activityId: string, status: EntryStatus): Promise<void> {
  const res = await api<{ entry: Entry }>('tracking', '/tracking/entries', {
    method: 'PUT',
    body: { activityId, date: localDate(), status },
  });
  todayEntries.update((map) => ({ ...map, [activityId]: res.entry }));
}

/** Log any day in the back-fill window, optionally with the time it was done. */
export async function logEntry(activityId: string, date: string, status: EntryStatus, completedTime?: string): Promise<void> {
  const res = await api<{ entry: Entry }>('tracking', '/tracking/entries', {
    method: 'PUT',
    body: { activityId, date, status, ...(status === 'DONE' && completedTime ? { completedTime } : {}) },
  });
  if (date === localDate()) todayEntries.update((map) => ({ ...map, [activityId]: res.entry }));
}

export async function clearToday(entry: Entry): Promise<void> {
  await api('tracking', `/tracking/entries/${entry.id}`, { method: 'DELETE' });
  todayEntries.update((map) => {
    const { [entry.activityId]: _removed, ...rest } = map;
    return rest;
  });
}

/* ---------- streak data (analytics) ---------- */

export const analytics = writable<AnalyticsSummary | null>(null);

/** activityId -> current streak, for the streak badges */
export const streaks = derived(analytics, ($a) =>
  Object.fromEntries(($a?.activities ?? []).map((x) => [x.activityId, x.currentStreak])),
);

export async function loadAnalytics(): Promise<void> {
  analytics.set(await api<AnalyticsSummary>('analytics', '/analytics/summary'));
}

/* ---------- recommendations ---------- */

export const recommendations = writable<Recommendation[]>([]);

export async function loadRecommendations(): Promise<void> {
  const res = await api<{ recommendations: Recommendation[] }>('recommendation', '/recommendations');
  recommendations.set(res.recommendations);
}

/**
 * Analytics are computed asynchronously (Tracking -> EventBridge -> Lambda -> DynamoDB),
 * so after a change we refresh a moment later instead of immediately.
 */
export function refreshInsightsSoon(delayMs = 2500): void {
  setTimeout(() => {
    void loadAnalytics().catch(() => {});
    void loadRecommendations().catch(() => {});
  }, delayMs);
}
