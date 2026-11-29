import { computeAnalytics, computeRecommendations, dateInZone, type DayStatus } from './compute.js';
import { loadDays, markProcessed, saveDay, saveResults, wasProcessed, type ActivityInfo } from './store.js';

/** EventBridge envelope; `detail` follows docs/event-contracts.md (version 1). */
interface EventBridgeEvent {
  id: string;
  'detail-type': string;
  source: string;
  detail: TrackingEvent;
}

interface TrackingEvent {
  eventId: string;
  eventType: 'ActivityCompleted' | 'ActivityMissed' | 'ActivityEntryCleared';
  version: number;
  occurredAt: string;
  userId: string;
  timezone: string;
  activity: ActivityInfo;
  entry: { id: string; date: string; status: 'DONE' | 'MISSED'; completedAt: string | null; localTime: string | null };
}

const log = (level: 'info' | 'warn' | 'error', msg: string, fields: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ level, msg, ...fields }));

/**
 * Flow per event:
 *  1. skip if this eventId was already processed (EventBridge delivers at least once)
 *  2. store the day's status - ignored if an even newer change is already stored (out-of-order delivery)
 *  3. recompute streak / consistency / recommendations from this activity's full day history
 *  4. write the results the Analytics and Recommendation services read, then mark the event processed
 *
 * Any thrown error makes Lambda retry the event (async retries + DLQ configured on the target).
 */
export async function handler(event: EventBridgeEvent): Promise<{ status: string }> {
  const detail = event.detail;

  if (detail?.version !== 1 || !detail.eventId || !detail.userId || !detail.activity?.id || !detail.entry?.date) {
    log('warn', 'ignoring event with unknown shape', { eventBridgeId: event.id, detailType: event['detail-type'] });
    return { status: 'ignored' };
  }

  const ctx = { eventId: detail.eventId, eventType: detail.eventType, userId: detail.userId, activityId: detail.activity.id, date: detail.entry.date };

  if (await wasProcessed(detail.eventId)) {
    log('info', 'duplicate event skipped', ctx);
    return { status: 'duplicate' };
  }

  const status: DayStatus = detail.eventType === 'ActivityEntryCleared' ? 'CLEARED' : detail.entry.status;
  const applied = await saveDay(detail.userId, detail.activity.id, detail.entry.date, status, detail.entry.localTime, detail.occurredAt);
  if (!applied) log('info', 'stale event: a newer change for this day is already stored', ctx);

  const days = await loadDays(detail.userId, detail.activity.id);
  const today = dateInZone(new Date(), detail.timezone);
  const schedule = { frequency: detail.activity.frequency, daysOfWeek: detail.activity.daysOfWeek ?? [] };
  const analytics = computeAnalytics(days, schedule, today);
  const recommendations = computeRecommendations(detail.activity.name, analytics, schedule, detail.activity.preferredTime);

  await saveResults(detail.userId, detail.timezone, detail.activity, analytics, recommendations);
  await markProcessed(detail.eventId);

  log('info', 'event processed', {
    ...ctx,
    currentStreak: analytics.currentStreak,
    consistencyRate: analytics.consistencyRate,
    recommendations: recommendations.length,
  });
  return { status: 'processed' };
}
