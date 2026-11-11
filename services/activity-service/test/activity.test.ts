import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { SignJWT, importPKCS8, type KeyLike } from 'jose';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { TokenVerifier } from '../src/lib/token-verifier.js';
import type {
  Activity,
  ActivityChanges,
  ActivityRepository,
  ListFilter,
  NewActivity,
} from '../src/repositories/activity.repository.js';

/** In-memory fake with the same ownership semantics as the Prisma repository. */
class InMemoryActivityRepository implements ActivityRepository {
  rows: Activity[] = [];

  private copy(a: Activity): Activity {
    return { ...a, daysOfWeek: [...a.daysOfWeek] };
  }

  async create(input: NewActivity) {
    const now = new Date();
    const row: Activity = {
      id: randomUUID(),
      preferredTime: null,
      notes: null,
      ...input,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.rows.push(row);
    return this.copy(row);
  }
  async findById(userId: string, id: string) {
    const row = this.rows.find((a) => a.id === id && a.userId === userId);
    return row ? this.copy(row) : null;
  }
  async findActiveByName(userId: string, name: string) {
    const row = this.rows.find(
      (a) => a.userId === userId && !a.archivedAt && a.name.toLowerCase() === name.toLowerCase(),
    );
    return row ? this.copy(row) : null;
  }
  async list(userId: string, filter: ListFilter) {
    return this.rows
      .filter((a) => a.userId === userId)
      .filter((a) => !filter.category || a.category === filter.category)
      .filter((a) => filter.includeArchived || !a.archivedAt)
      .map((a) => this.copy(a));
  }
  async update(userId: string, id: string, changes: ActivityChanges) {
    const row = this.rows.find((a) => a.id === id && a.userId === userId);
    if (!row) return null;
    Object.assign(row, changes, { updatedAt: new Date() });
    return this.copy(row);
  }
  async archive(userId: string, id: string) {
    const row = this.rows.find((a) => a.id === id && a.userId === userId);
    if (row && !row.archivedAt) row.archivedAt = new Date();
  }
}

const rsaPair = () =>
  generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });

const authKeys = rsaPair(); // plays the role of the Auth Service's key pair
const attackerKeys = rsaPair(); // a different key the service must NOT trust

const config = loadConfig({
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://unused',
  JWT_PUBLIC_KEY: authKeys.publicKey,
});

let app: FastifyInstance;
let repo: InMemoryActivityRepository;
let authSigningKey: KeyLike;
let attackerSigningKey: KeyLike;

const alice = randomUUID();
const bob = randomUUID();

async function tokenFor(userId: string, key: KeyLike = authSigningKey): Promise<string> {
  return new SignJWT({ email: `${userId}@test.com`, name: 'Test' })
    .setProtectedHeader({ alg: 'RS256' })
    .setSubject(userId)
    .setIssuer('activityual-auth')
    .setAudience('activityual')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(key);
}

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
async function call(method: Method, url: string, userId?: string, payload?: object) {
  const headers = userId ? { authorization: `Bearer ${await tokenFor(userId)}` } : undefined;
  return app.inject({ method, url, headers, payload });
}

const workout = {
  name: 'Workout',
  category: 'FITNESS',
  frequency: 'CUSTOM',
  daysOfWeek: [5, 1, 3, 3],
  preferredTime: '07:30',
  notes: 'Push / pull / legs',
};

beforeAll(async () => {
  authSigningKey = await importPKCS8(authKeys.privateKey, 'RS256');
  attackerSigningKey = await importPKCS8(attackerKeys.privateKey, 'RS256');
  repo = new InMemoryActivityRepository();
  const verifier = await TokenVerifier.create({
    publicKeyPem: config.JWT_PUBLIC_KEY,
    issuer: config.JWT_ISSUER,
    audience: config.JWT_AUDIENCE,
  });
  app = await buildApp({ config, activities: repo, verifier, checkDatabase: async () => {} });
});

afterAll(() => app.close());
beforeEach(() => {
  repo.rows = [];
});

describe('authentication', () => {
  it('rejects requests without a token', async () => {
    const res = await call('GET', '/activities');
    expect(res.statusCode).toBe(401);
  });

  it('rejects tokens signed with a different key', async () => {
    const forged = await tokenFor(alice, attackerSigningKey);
    const res = await app.inject({
      method: 'GET',
      url: '/activities',
      headers: { authorization: `Bearer ${forged}` },
    });
    expect(res.statusCode).toBe(401);
  });
});

describe('POST /activities', () => {
  it('creates an activity and normalises daysOfWeek', async () => {
    const res = await call('POST', '/activities', alice, workout);
    expect(res.statusCode).toBe(201);
    const { activity } = res.json();
    expect(activity).toMatchObject({ name: 'Workout', frequency: 'CUSTOM', archived: false });
    expect(activity.daysOfWeek).toEqual([1, 3, 5]);
  });

  it('stores no days for DAILY activities', async () => {
    const res = await call('POST', '/activities', alice, {
      name: 'Drink water',
      category: 'HEALTH',
      frequency: 'DAILY',
      daysOfWeek: [1, 2],
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().activity.daysOfWeek).toEqual([]);
  });

  it('requires exactly one day for WEEKLY', async () => {
    const res = await call('POST', '/activities', alice, { ...workout, frequency: 'WEEKLY' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details[0].field).toBe('daysOfWeek');
  });

  it('requires at least one day for CUSTOM', async () => {
    const res = await call('POST', '/activities', alice, { ...workout, daysOfWeek: [] });
    expect(res.statusCode).toBe(400);
  });

  it('validates preferredTime format', async () => {
    const res = await call('POST', '/activities', alice, { ...workout, preferredTime: '25:00' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details[0].field).toBe('preferredTime');
  });

  it('rejects a userId sent in the body', async () => {
    const res = await call('POST', '/activities', alice, { ...workout, userId: bob });
    expect(res.statusCode).toBe(400);
  });

  it('rejects a duplicate active name, case-insensitively', async () => {
    await call('POST', '/activities', alice, workout);
    const res = await call('POST', '/activities', alice, { ...workout, name: 'workout' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('DUPLICATE_ACTIVITY');
  });

  it('allows the same name for different users', async () => {
    await call('POST', '/activities', alice, workout);
    const res = await call('POST', '/activities', bob, workout);
    expect(res.statusCode).toBe(201);
  });
});

describe('reading activities', () => {
  it('lists only the caller’s activities and filters by category', async () => {
    await call('POST', '/activities', alice, workout);
    await call('POST', '/activities', alice, { name: 'Read', category: 'LEARNING', frequency: 'DAILY' });
    await call('POST', '/activities', bob, workout);

    const all = await call('GET', '/activities', alice);
    expect(all.json().count).toBe(2);

    const fitness = await call('GET', '/activities?category=FITNESS', alice);
    expect(fitness.json().activities.map((a: { name: string }) => a.name)).toEqual(['Workout']);
  });

  it('returns 404 for another user’s activity', async () => {
    const created = await call('POST', '/activities', alice, workout);
    const res = await call('GET', `/activities/${created.json().activity.id}`, bob);
    expect(res.statusCode).toBe(404);
  });

  it('returns 400 for a malformed id', async () => {
    const res = await call('GET', '/activities/not-a-uuid', alice);
    expect(res.statusCode).toBe(400);
  });
});

describe('PATCH /activities/:id', () => {
  it('updates fields and keeps the rest', async () => {
    const { activity } = (await call('POST', '/activities', alice, workout)).json();
    const res = await call('PATCH', `/activities/${activity.id}`, alice, { preferredTime: '18:00', notes: null });
    expect(res.statusCode).toBe(200);
    expect(res.json().activity).toMatchObject({ preferredTime: '18:00', notes: null, name: 'Workout' });
  });

  it('re-validates the schedule when frequency changes', async () => {
    const { activity } = (
      await call('POST', '/activities', alice, { name: 'Meditate', category: 'MINDFULNESS', frequency: 'DAILY' })
    ).json();
    const res = await call('PATCH', `/activities/${activity.id}`, alice, { frequency: 'WEEKLY' });
    expect(res.statusCode).toBe(400);

    const ok = await call('PATCH', `/activities/${activity.id}`, alice, { frequency: 'WEEKLY', daysOfWeek: [0] });
    expect(ok.json().activity.daysOfWeek).toEqual([0]);
  });

  it('rejects an empty body', async () => {
    const { activity } = (await call('POST', '/activities', alice, workout)).json();
    const res = await call('PATCH', `/activities/${activity.id}`, alice, {});
    expect(res.statusCode).toBe(400);
  });

  it('cannot update another user’s activity', async () => {
    const { activity } = (await call('POST', '/activities', alice, workout)).json();
    const res = await call('PATCH', `/activities/${activity.id}`, bob, { name: 'Hacked' });
    expect(res.statusCode).toBe(404);
  });
});

describe('DELETE /activities/:id (archive)', () => {
  it('archives instead of deleting', async () => {
    const { activity } = (await call('POST', '/activities', alice, workout)).json();

    const del = await call('DELETE', `/activities/${activity.id}`, alice);
    expect(del.statusCode).toBe(204);

    expect((await call('GET', '/activities', alice)).json().count).toBe(0);

    const withArchived = await call('GET', '/activities?includeArchived=true', alice);
    expect(withArchived.json().activities[0].archived).toBe(true);

    const edit = await call('PATCH', `/activities/${activity.id}`, alice, { name: 'Gym' });
    expect(edit.statusCode).toBe(409);
  });

  it('frees the name for a new activity after archiving', async () => {
    const { activity } = (await call('POST', '/activities', alice, workout)).json();
    await call('DELETE', `/activities/${activity.id}`, alice);
    const res = await call('POST', '/activities', alice, workout);
    expect(res.statusCode).toBe(201);
  });
});

describe('health', () => {
  it('responds on /health without a token', async () => {
    const res = await call('GET', '/health');
    expect(res.statusCode).toBe(200);
  });
});
