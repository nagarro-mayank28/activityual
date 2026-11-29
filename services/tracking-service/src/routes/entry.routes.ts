import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ActivityClient, ActivitySnapshot } from '../clients/activity-client.js';
import { buildTrackingEvent, EVENT_TYPES } from '../events/tracking-events.js';
import { addDays, dateInZone, daysBetween, timeInZone, zonedDateTimeToInstant } from '../lib/dates.js';
import { ActivityArchivedError, ActivityNotFoundError, EntryNotFoundError, ValidationError } from '../lib/errors.js';
import type { TokenVerifier } from '../lib/token-verifier.js';
import { authenticate, currentUser } from '../plugins/authenticate.js';
import type { Entry, EntryRepository } from '../repositories/entry.repository.js';
import { entryIdParamsSchema, listEntriesQuerySchema, upsertEntrySchema } from '../schemas.js';

export interface EntryRoutesDeps {
  entries: EntryRepository;
  activities: ActivityClient;
  verifier: TokenVerifier;
  backfillDays: number;
  now: () => Date; // injectable clock, so tests can control "today"
}

const DEFAULT_RANGE_DAYS = 30;
const MAX_RANGE_DAYS = 366;

const toResponse = (entry: Entry) => ({
  id: entry.id,
  activityId: entry.activityId,
  date: entry.date,
  status: entry.status,
  note: entry.note,
  completedAt: entry.completedAt?.toISOString() ?? null,
  createdAt: entry.createdAt.toISOString(),
  updatedAt: entry.updatedAt.toISOString(),
});

export async function entryRoutes(app: FastifyInstance, deps: EntryRoutesDeps): Promise<void> {
  const { entries, activities, verifier } = deps;

  app.addHook('onRequest', authenticate(verifier));

  /** Loads the activity through the Activity Service (which also enforces ownership). */
  async function loadTrackableActivity(request: FastifyRequest, activityId: string): Promise<ActivitySnapshot> {
    const activity = await activities.getActivity(activityId, request.headers.authorization ?? '', request.id);
    if (!activity) throw new ActivityNotFoundError();
    if (activity.archived) throw new ActivityArchivedError();
    return activity;
  }

  /**
   * PUT = idempotent "set the status of this activity for this day".
   * Sending the same thing twice changes nothing and publishes no second event.
   */
  app.put('/entries', async (request, reply) => {
    const user = currentUser(request);
    const input = upsertEntrySchema.parse(request.body);
    const now = deps.now();
    const today = dateInZone(now, user.timezone);

    if (input.date > today) throw new ValidationError('date', 'Cannot track a future date');
    if (daysBetween(input.date, today) > deps.backfillDays) {
      throw new ValidationError('date', `Only the last ${deps.backfillDays} days can be tracked`);
    }

    // Back-filling before the habit was created in the app is allowed on purpose: people often start
    // tracking a habit they already have and want to log the last few days (bounded by BACKFILL_DAYS).
    const activity = await loadTrackableActivity(request, input.activityId);

    const existing = await entries.findForDay(user.userId, input.activityId, input.date);
    const note = input.note === undefined ? (existing?.note ?? null) : input.note;
    const statusChanged = existing?.status !== input.status;

    // completedAt powers the "you usually do this at 07:40" recommendation:
    //  - an explicit completedTime wins (also for back-filled days),
    //  - otherwise keep the time of an existing DONE entry,
    //  - otherwise "now" when ticking off today, unknown for back-filled days.
    let completedAt: Date | null = null;
    if (input.status === 'DONE') {
      if (input.completedTime) completedAt = zonedDateTimeToInstant(input.date, input.completedTime, user.timezone);
      else if (existing?.status === 'DONE') completedAt = existing.completedAt;
      else if (input.date === today) completedAt = now;
      if (completedAt && completedAt.getTime() > now.getTime()) {
        throw new ValidationError('completedTime', 'Cannot be in the future');
      }
    }
    const completedAtChanged = (existing?.completedAt?.getTime() ?? null) !== (completedAt?.getTime() ?? null);

    if (existing && !statusChanged && !completedAtChanged && existing.note === note) {
      return reply.code(200).send({ entry: toResponse(existing), changed: false });
    }

    const entryId = existing?.id ?? randomUUID();

    // A note-only edit doesn't affect analytics, so it publishes nothing
    const event = statusChanged || completedAtChanged
      ? buildTrackingEvent({
          type: input.status === 'DONE' ? EVENT_TYPES.completed : EVENT_TYPES.missed,
          now,
          userId: user.userId,
          timezone: user.timezone,
          activity,
          entry: {
            id: entryId,
            date: input.date,
            status: input.status,
            completedAt: completedAt?.toISOString() ?? null,
            localTime: completedAt ? timeInZone(completedAt, user.timezone) : null,
          },
        })
      : null;

    const saved = await entries.save(
      { id: entryId, userId: user.userId, activityId: input.activityId, date: input.date, status: input.status, note, completedAt },
      event,
    );

    request.log.info(
      { entryId, activityId: input.activityId, date: input.date, status: input.status, eventId: event?.id },
      existing ? 'entry updated' : 'entry created',
    );
    return reply.code(existing ? 200 : 201).send({ entry: toResponse(saved), changed: true });
  });

  /** GET /tracking/entries?activityId=&from=YYYY-MM-DD&to=YYYY-MM-DD (defaults to the last 30 days) */
  app.get('/entries', async (request) => {
    const user = currentUser(request);
    const query = listEntriesQuerySchema.parse(request.query);
    const today = dateInZone(deps.now(), user.timezone);
    const to = query.to ?? today;
    const from = query.from ?? addDays(to, -(DEFAULT_RANGE_DAYS - 1));

    if (from > to) throw new ValidationError('from', '"from" must not be after "to"');
    if (daysBetween(from, to) >= MAX_RANGE_DAYS) {
      throw new ValidationError('from', `The range can be at most ${MAX_RANGE_DAYS} days`);
    }

    const list = await entries.list(user.userId, { activityId: query.activityId, from, to });
    return { from, to, entries: list.map(toResponse), count: list.length };
  });

  /** Undo: removes the entry for that day and tells analytics to forget it. */
  app.delete('/entries/:id', async (request, reply) => {
    const user = currentUser(request);
    const { id } = entryIdParamsSchema.parse(request.params);

    const existing = await entries.findById(user.userId, id);
    if (!existing) throw new EntryNotFoundError();
    const activity = await loadTrackableActivity(request, existing.activityId);

    const now = deps.now();
    const event = buildTrackingEvent({
      type: EVENT_TYPES.cleared,
      now,
      userId: user.userId,
      timezone: user.timezone,
      activity,
      entry: {
        id: existing.id,
        date: existing.date,
        status: existing.status,
        completedAt: existing.completedAt?.toISOString() ?? null,
        localTime: existing.completedAt ? timeInZone(existing.completedAt, user.timezone) : null,
      },
    });

    const deleted = await entries.delete(user.userId, id, event);
    if (!deleted) throw new EntryNotFoundError();

    request.log.info({ entryId: id, eventId: event.id }, 'entry cleared');
    return reply.code(204).send();
  });
}
