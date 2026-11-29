import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { TokenVerifier } from '../src/lib/token-verifier.js';
import { FakeActivityClient, InMemoryEntryRepository, keys, tokenFor } from './helpers.js';

// Fixed clock: 2026-11-11 09:30 in India (04:00 UTC)
const NOW = new Date('2026-11-11T04:00:00.000Z');
const TODAY = '2026-11-11';

const config = loadConfig({
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://unused',
  JWT_PUBLIC_KEY: keys.publicKey,
  BACKFILL_DAYS: '30',
});

const alice = randomUUID();
const bob = randomUUID();
const workoutId = randomUUID();
const archivedId = randomUUID();

let app: FastifyInstance;
let repo: InMemoryEntryRepository;
let activityClient: FakeActivityClient;

const snapshot = (id: string, overrides: Partial<{ archived: boolean; createdAt: string }> = {}) => ({
  id,
  name: 'Workout',
  category: 'FITNESS',
  frequency: 'CUSTOM',
  daysOfWeek: [1, 3, 5],
  preferredTime: '07:30',
  archived: false,
  createdAt: '2026-10-01T00:00:00.000Z',
  ...overrides,
});

type Method = 'GET' | 'PUT' | 'DELETE';
async function call(method: Method, url: string, userId?: string, payload?: object, tz?: string) {
  const headers = userId ? { authorization: `Bearer ${await tokenFor(userId, tz)}` } : undefined;
  return app.inject({ method, url, headers, payload });
}

const mark = (status: 'DONE' | 'MISSED', date = TODAY, extra: object = {}, userId = alice) =>
  call('PUT', '/tracking/entries', userId, { activityId: workoutId, date, status, ...extra });

beforeAll(async () => {
  repo = new InMemoryEntryRepository();
  activityClient = new FakeActivityClient();
  const verifier = await TokenVerifier.create({
    publicKeyPem: config.JWT_PUBLIC_KEY,
    issuer: config.JWT_ISSUER,
    audience: config.JWT_AUDIENCE,
  });
  app = await buildApp({
    config,
    entries: repo,
    activities: activityClient,
    verifier,
    checkDatabase: async () => {},
    now: () => NOW,
  });
});

afterAll(() => app.close());

beforeEach(() => {
  repo.rows = [];
  repo.events = [];
  activityClient.activities.clear();
  activityClient.down = false;
  activityClient.add(alice, snapshot(workoutId));
  activityClient.add(alice, snapshot(archivedId, { archived: true }));
});

describe('PUT /tracking/entries', () => {
  it('requires a token', async () => {
    const res = await call('PUT', '/tracking/entries', undefined, { activityId: workoutId, date: TODAY, status: 'DONE' });
    expect(res.statusCode).toBe(401);
  });

  it('creates an entry and records an ActivityCompleted event in the outbox', async () => {
    const res = await mark('DONE');
    expect(res.statusCode).toBe(201);
    expect(res.json().entry).toMatchObject({ date: TODAY, status: 'DONE', completedAt: NOW.toISOString() });

    expect(repo.events).toHaveLength(1);
    const { eventType, payload } = repo.events[0]!;
    expect(eventType).toBe('ActivityCompleted');
    expect(payload).toMatchObject({
      version: 1,
      userId: alice,
      timezone: 'Asia/Kolkata',
      activity: { id: workoutId, frequency: 'CUSTOM', daysOfWeek: [1, 3, 5] },
      entry: { date: TODAY, status: 'DONE', localTime: '09:30' },
    });
    expect(payload.eventId).toBe(repo.events[0]!.id);
  });

  it('is idempotent: the same request twice publishes one event', async () => {
    await mark('DONE');
    const again = await mark('DONE');
    expect(again.statusCode).toBe(200);
    expect(again.json().changed).toBe(false);
    expect(repo.events).toHaveLength(1);
  });

  it('switching to MISSED updates the same entry and publishes ActivityMissed', async () => {
    const first = (await mark('DONE')).json().entry;
    const res = await mark('MISSED');
    expect(res.statusCode).toBe(200);
    expect(res.json().entry).toMatchObject({ id: first.id, status: 'MISSED', completedAt: null });
    expect(repo.events.map((e) => e.eventType)).toEqual(['ActivityCompleted', 'ActivityMissed']);
  });

  it('a note-only change publishes nothing', async () => {
    await mark('DONE');
    const res = await mark('DONE', TODAY, { note: 'Leg day' });
    expect(res.json()).toMatchObject({ changed: true, entry: { note: 'Leg day' } });
    expect(repo.events).toHaveLength(1);
  });

  it('back-filled DONE entries have no completion time', async () => {
    const res = await mark('DONE', '2026-11-10');
    expect(res.json().entry.completedAt).toBeNull();
    expect(repo.events[0]!.payload.entry.localTime).toBeNull();
  });

  it('accepts an explicit completion time for a back-filled day', async () => {
    const res = await mark('DONE', '2026-11-10', { completedTime: '19:00' });
    expect(res.json().entry.completedAt).toBe('2026-11-10T13:30:00.000Z');
    expect(repo.events[0]!.payload.entry.localTime).toBe('19:00');
  });

  it('publishes an event when only the completion time changes', async () => {
    await mark('DONE', '2026-11-10', { completedTime: '19:00' });
    await mark('DONE', '2026-11-10', { completedTime: '20:15' });
    expect(repo.events.map((e) => e.payload.entry.localTime)).toEqual(['19:00', '20:15']);
  });

  it('rejects a completion time in the future or with MISSED', async () => {
    expect((await mark('DONE', TODAY, { completedTime: '23:00' })).statusCode).toBe(400);
    expect((await mark('MISSED', TODAY, { completedTime: '08:00' })).statusCode).toBe(400);
  });

  it.each([
    ['a future date', '2026-11-12'],
    ['a date outside the back-fill window', '2026-10-11'],
    ['a date that does not exist', '2026-02-30'],
  ])('rejects %s', async (_label, date) => {
    const res = await mark('DONE', date);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details[0].field).toBe('date');
  });

  it('allows back-filling days before the habit was created (within the window)', async () => {
    activityClient.add(alice, snapshot(workoutId, { createdAt: '2026-11-11T03:00:00.000Z' }));
    const res = await mark('DONE', '2026-11-08', { completedTime: '19:00' });
    expect(res.statusCode).toBe(201);
  });

  it('uses the user’s time zone to decide what "today" is', async () => {
    // 04:00 UTC is still 10 November (23:00) in New York
    const res = await call('PUT', '/tracking/entries', alice, { activityId: workoutId, date: TODAY, status: 'DONE' }, 'America/New_York');
    expect(res.statusCode).toBe(400);
  });

  it('returns 404 for another user’s activity', async () => {
    const res = await mark('DONE', TODAY, {}, bob);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('ACTIVITY_NOT_FOUND');
  });

  it('returns 409 for an archived activity', async () => {
    const res = await call('PUT', '/tracking/entries', alice, { activityId: archivedId, date: TODAY, status: 'DONE' });
    expect(res.statusCode).toBe(409);
  });

  it('returns 503 when the Activity Service is down, and saves nothing', async () => {
    activityClient.down = true;
    const res = await mark('DONE');
    expect(res.statusCode).toBe(503);
    expect(repo.rows).toHaveLength(0);
    expect(repo.events).toHaveLength(0);
  });

  it('rejects a userId in the body', async () => {
    const res = await mark('DONE', TODAY, { userId: bob });
    expect(res.statusCode).toBe(400);
  });
});

describe('GET /tracking/entries', () => {
  it('lists the caller’s entries for the last 30 days by default', async () => {
    await mark('DONE');
    await mark('MISSED', '2026-11-09');
    const res = await call('GET', '/tracking/entries', alice);
    expect(res.json()).toMatchObject({ from: '2026-10-13', to: TODAY, count: 2 });
    expect(res.json().entries.map((e: { date: string }) => e.date)).toEqual([TODAY, '2026-11-09']);
  });

  it('hides other users’ entries', async () => {
    await mark('DONE');
    const res = await call('GET', '/tracking/entries', bob);
    expect(res.json().count).toBe(0);
  });

  it('validates the range', async () => {
    const res = await call('GET', '/tracking/entries?from=2026-11-10&to=2026-11-01', alice);
    expect(res.statusCode).toBe(400);
  });
});

describe('DELETE /tracking/entries/:id', () => {
  it('removes the entry and publishes ActivityEntryCleared', async () => {
    const { entry } = (await mark('DONE')).json();
    const res = await call('DELETE', `/tracking/entries/${entry.id}`, alice);
    expect(res.statusCode).toBe(204);
    expect(repo.rows).toHaveLength(0);
    expect(repo.events.at(-1)).toMatchObject({
      eventType: 'ActivityEntryCleared',
      payload: { entry: { id: entry.id, date: TODAY } },
    });
  });

  it('cannot delete another user’s entry', async () => {
    const { entry } = (await mark('DONE')).json();
    const res = await call('DELETE', `/tracking/entries/${entry.id}`, bob);
    expect(res.statusCode).toBe(404);
    expect(repo.rows).toHaveLength(1);
  });
});
