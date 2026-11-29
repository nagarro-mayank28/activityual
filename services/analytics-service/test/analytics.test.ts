import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { TokenVerifier } from '../src/lib/token-verifier.js';
import type { AnalyticsRecord, AnalyticsRepository } from '../src/repositories/analytics.repository.js';
import { liveStreak } from '../src/routes/analytics.routes.js';
import { keys, tokenFor } from './token.js';

const NOW = new Date('2026-11-29T04:00:00.000Z'); // Sunday 29 Nov, 09:30 IST
const alice = randomUUID();
const bob = randomUUID();
const readId = randomUUID();
const gymId = randomUUID();

const record = (overrides: Partial<AnalyticsRecord>): AnalyticsRecord => ({
  activityId: readId,
  activityName: 'Read',
  category: 'LEARNING',
  frequency: 'DAILY',
  daysOfWeek: [],
  preferredTime: null,
  timezone: 'Asia/Kolkata',
  updatedAt: '2026-11-28T15:00:00.000Z',
  currentStreak: 4,
  longestStreak: 6,
  consistencyRate: 80,
  windowDays: 30,
  scheduledDays: 20,
  completedDays: 16,
  missedDays: 4,
  totalCompleted: 16,
  totalMissed: 2,
  lastCompletedDate: '2026-11-28',
  mostMissedWeekday: null,
  bestTime: '07:30',
  ...overrides,
});

class FakeRepo implements AnalyticsRepository {
  data = new Map<string, AnalyticsRecord[]>();
  async listForUser(userId: string) {
    return this.data.get(userId) ?? [];
  }
  async getForActivity(userId: string, activityId: string) {
    return (this.data.get(userId) ?? []).find((r) => r.activityId === activityId) ?? null;
  }
}

let app: FastifyInstance;
const repo = new FakeRepo();

beforeAll(async () => {
  const config = loadConfig({ NODE_ENV: 'test', JWT_PUBLIC_KEY: keys.publicKey });
  const verifier = await TokenVerifier.create({ publicKeyPem: keys.publicKey, issuer: config.JWT_ISSUER, audience: config.JWT_AUDIENCE });
  app = await buildApp({ config, analytics: repo, verifier, checkDatabase: async () => {}, now: () => NOW });
  repo.data.set(alice, [
    record({}),
    record({ activityId: gymId, activityName: 'Gym', frequency: 'CUSTOM', daysOfWeek: [1, 3, 5], currentStreak: 2, consistencyRate: 60, totalCompleted: 9, lastCompletedDate: '2026-11-25' }),
  ]);
});
afterAll(() => app.close());

const get = async (url: string, userId?: string) =>
  app.inject({ method: 'GET', url, headers: userId ? { authorization: `Bearer ${await tokenFor(userId)}` } : undefined });

describe('analytics-service', () => {
  it('requires a token', async () => {
    expect((await get('/analytics/summary')).statusCode).toBe(401);
  });

  it('returns a summary with overall numbers', async () => {
    const res = await get('/analytics/summary', alice);
    expect(res.statusCode).toBe(200);
    // Gym (Mon/Wed/Fri) last done Wed 25, Fri 27 was scheduled and missed -> streak is over
    expect(res.json().overall).toEqual({ trackedHabits: 2, averageConsistency: 70, bestCurrentStreak: 4, totalCompleted: 25 });
    expect(res.json().activities.map((a: { activityName: string; currentStreak: number }) => [a.activityName, a.currentStreak])).toEqual([
      ['Read', 4],
      ['Gym', 0],
    ]);
  });

  it('keeps other users’ data separate', async () => {
    const res = await get('/analytics/summary', bob);
    expect(res.json().overall.trackedHabits).toBe(0);
    expect((await get(`/analytics/activities/${readId}`, bob)).statusCode).toBe(404);
  });

  it('returns one activity', async () => {
    const res = await get(`/analytics/activities/${readId}`, alice);
    expect(res.json().analytics).toMatchObject({ activityName: 'Read', consistencyRate: 80, bestTime: '07:30' });
  });
});

describe('liveStreak', () => {
  it('keeps the streak while no scheduled day has been skipped', () => {
    expect(liveStreak(record({ lastCompletedDate: '2026-11-28' }), '2026-11-29')).toBe(4);
    // CUSTOM Mon/Wed/Fri, last done Fri 27: Sat 28 is not scheduled -> still alive on Sun 29
    expect(liveStreak(record({ frequency: 'CUSTOM', daysOfWeek: [1, 3, 5], lastCompletedDate: '2026-11-27' }), '2026-11-29')).toBe(4);
  });

  it('drops the streak once a scheduled day passed without completion', () => {
    expect(liveStreak(record({ lastCompletedDate: '2026-11-26' }), '2026-11-29')).toBe(0);
  });
});
