import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { addDays, dateInZone } from '../lib/dates.js';
import { NotFoundError } from '../lib/errors.js';
import type { TokenVerifier } from '../lib/token-verifier.js';
import { authenticate, currentUser } from '../plugins/authenticate.js';
import type { AnalyticsRecord, AnalyticsRepository } from '../repositories/analytics.repository.js';

export interface AnalyticsRoutesDeps {
  analytics: AnalyticsRepository;
  verifier: TokenVerifier;
  now: () => Date;
}

const idParams = z.object({ id: z.string().uuid('Activity id must be a UUID') });

const dayOfWeek = (date: string) => new Date(`${date}T00:00:00.000Z`).getUTCDay();
const isScheduled = (date: string, r: AnalyticsRecord) =>
  r.frequency === 'DAILY' || r.daysOfWeek.length === 0 || r.daysOfWeek.includes(dayOfWeek(date));

/**
 * The Lambda computes streaks when an event arrives. If the user then stops tracking,
 * no event comes and the stored streak would stay "alive" forever. So at read time:
 * if a scheduled day passed (before today) after the last completion, the streak is over.
 */
export function liveStreak(record: AnalyticsRecord, today: string): number {
  if (!record.lastCompletedDate || record.currentStreak === 0) return 0;
  for (let d = addDays(record.lastCompletedDate, 1); d < today; d = addDays(d, 1)) {
    if (isScheduled(d, record)) return 0;
  }
  return record.currentStreak;
}

const toResponse = (r: AnalyticsRecord, today: string) => ({
  activityId: r.activityId,
  activityName: r.activityName,
  category: r.category,
  frequency: r.frequency,
  currentStreak: liveStreak(r, today),
  longestStreak: r.longestStreak,
  consistencyRate: r.consistencyRate,
  windowDays: r.windowDays,
  scheduledDays: r.scheduledDays,
  completedDays: r.completedDays,
  missedDays: r.missedDays,
  totalCompleted: r.totalCompleted,
  totalMissed: r.totalMissed,
  lastCompletedDate: r.lastCompletedDate,
  mostMissedWeekday: r.mostMissedWeekday,
  bestTime: r.bestTime,
  updatedAt: r.updatedAt,
});

export async function analyticsRoutes(app: FastifyInstance, deps: AnalyticsRoutesDeps): Promise<void> {
  app.addHook('onRequest', authenticate(deps.verifier));

  /** Dashboard: every tracked habit plus an overall summary. */
  app.get('/summary', async (request) => {
    const user = currentUser(request);
    const today = dateInZone(deps.now(), user.timezone);
    const activities = (await deps.analytics.listForUser(user.userId)).map((r) => toResponse(r, today));

    const rated = activities.filter((a) => a.consistencyRate !== null);
    return {
      overall: {
        trackedHabits: activities.length,
        averageConsistency: rated.length
          ? Math.round(rated.reduce((sum, a) => sum + (a.consistencyRate ?? 0), 0) / rated.length)
          : null,
        bestCurrentStreak: Math.max(0, ...activities.map((a) => a.currentStreak)),
        totalCompleted: activities.reduce((sum, a) => sum + a.totalCompleted, 0),
      },
      activities: activities.sort((a, b) => b.currentStreak - a.currentStreak),
    };
  });

  app.get('/activities/:id', async (request) => {
    const user = currentUser(request);
    const { id } = idParams.parse(request.params);
    const record = await deps.analytics.getForActivity(user.userId, id);
    if (!record) throw new NotFoundError('ANALYTICS_NOT_FOUND', 'No analytics yet - track this activity at least once');
    return { analytics: toResponse(record, dateInZone(deps.now(), user.timezone)) };
  });
}
