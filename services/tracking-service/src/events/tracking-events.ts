import { randomUUID } from 'node:crypto';
import type { ActivitySnapshot } from '../clients/activity-client.js';
import type { EntryStatus } from '../repositories/entry.repository.js';

/**
 * Event contract published to EventBridge (detail-type = eventType, source = EVENT_SOURCE).
 * Documented in docs/event-contracts.md - change `version` on breaking changes.
 *
 * Events are self-contained: the analytics Lambda gets everything it needs
 * (schedule, time zone, local time) without calling back into any service.
 */
export const EVENT_TYPES = {
  completed: 'ActivityCompleted',
  missed: 'ActivityMissed',
  cleared: 'ActivityEntryCleared',
} as const;

export type TrackingEventType = (typeof EVENT_TYPES)[keyof typeof EVENT_TYPES];

export interface TrackingEventPayload {
  eventId: string; // unique per event - consumers use it for idempotency
  eventType: TrackingEventType;
  version: 1;
  occurredAt: string; // ISO timestamp; consumers keep the latest per (activityId, date)
  userId: string;
  timezone: string;
  activity: {
    id: string;
    name: string;
    category: string;
    frequency: string;
    daysOfWeek: number[];
    preferredTime: string | null;
  };
  entry: {
    id: string;
    date: string; // YYYY-MM-DD in the user's time zone
    status: EntryStatus;
    completedAt: string | null; // ISO timestamp, only when marked DONE on the day itself
    localTime: string | null; // "HH:mm" of completedAt in the user's time zone
  };
}

export interface NewOutboxEvent {
  id: string;
  eventType: TrackingEventType;
  payload: TrackingEventPayload;
}

export interface EventContext {
  type: TrackingEventType;
  now: Date;
  userId: string;
  timezone: string;
  activity: ActivitySnapshot;
  entry: TrackingEventPayload['entry'];
}

export function buildTrackingEvent(ctx: EventContext): NewOutboxEvent {
  const id = randomUUID();
  return {
    id,
    eventType: ctx.type,
    payload: {
      eventId: id,
      eventType: ctx.type,
      version: 1,
      occurredAt: ctx.now.toISOString(),
      userId: ctx.userId,
      timezone: ctx.timezone,
      activity: {
        id: ctx.activity.id,
        name: ctx.activity.name,
        category: ctx.activity.category,
        frequency: ctx.activity.frequency,
        daysOfWeek: ctx.activity.daysOfWeek,
        preferredTime: ctx.activity.preferredTime,
      },
      entry: ctx.entry,
    },
  };
}
