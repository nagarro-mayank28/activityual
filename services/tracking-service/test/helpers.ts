import { generateKeyPairSync } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import { SignJWT, decodeJwt, importPKCS8, type KeyLike } from 'jose';
import type { ActivityClient, ActivitySnapshot } from '../src/clients/activity-client.js';
import type { NewOutboxEvent } from '../src/events/tracking-events.js';
import type { PendingEvent } from '../src/events/event-bus.js';
import { DependencyUnavailableError } from '../src/lib/errors.js';
import type { Entry, EntryFilter, EntryRepository, EntryWrite } from '../src/repositories/entry.repository.js';
import type { OutboxRepository } from '../src/repositories/outbox.repository.js';

export const keys = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

let signingKey: KeyLike | undefined;

export async function tokenFor(userId: string, tz = 'Asia/Kolkata'): Promise<string> {
  signingKey ??= await importPKCS8(keys.privateKey, 'RS256');
  return new SignJWT({ email: 'u@test.com', name: 'Test', tz })
    .setProtectedHeader({ alg: 'RS256' })
    .setSubject(userId)
    .setIssuer('activityual-auth')
    .setAudience('activityual')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(signingKey);
}

/** Fake Activity Service: answers 404 (null) for other users' activities, like the real one. */
export class FakeActivityClient implements ActivityClient {
  activities = new Map<string, { ownerId: string; snapshot: ActivitySnapshot }>();
  down = false;

  add(ownerId: string, snapshot: ActivitySnapshot): void {
    this.activities.set(snapshot.id, { ownerId, snapshot });
  }

  async getActivity(activityId: string, authorization: string): Promise<ActivitySnapshot | null> {
    if (this.down) throw new DependencyUnavailableError('Activity service');
    const caller = decodeJwt(authorization.replace(/^Bearer /, '')).sub;
    const found = this.activities.get(activityId);
    return found && found.ownerId === caller ? found.snapshot : null;
  }
}

/** In-memory entries + outbox, with the same "entry and event together" semantics as Prisma. */
export class InMemoryEntryRepository implements EntryRepository {
  rows: Entry[] = [];
  events: NewOutboxEvent[] = [];

  async findById(userId: string, id: string) {
    return this.rows.find((e) => e.id === id && e.userId === userId) ?? null;
  }
  async findForDay(userId: string, activityId: string, date: string) {
    return this.rows.find((e) => e.userId === userId && e.activityId === activityId && e.date === date) ?? null;
  }
  async list(userId: string, filter: EntryFilter) {
    return this.rows
      .filter((e) => e.userId === userId)
      .filter((e) => !filter.activityId || e.activityId === filter.activityId)
      .filter((e) => e.date >= filter.from && e.date <= filter.to)
      .sort((a, b) => b.date.localeCompare(a.date));
  }
  async save(entry: EntryWrite, event: NewOutboxEvent | null) {
    const now = new Date();
    const existing = this.rows.find((e) => e.activityId === entry.activityId && e.date === entry.date);
    let saved: Entry;
    if (existing) {
      Object.assign(existing, { status: entry.status, note: entry.note, completedAt: entry.completedAt, updatedAt: now });
      saved = existing;
    } else {
      saved = { ...entry, createdAt: now, updatedAt: now };
      this.rows.push(saved);
    }
    if (event) this.events.push(event);
    return { ...saved };
  }
  async delete(userId: string, id: string, event: NewOutboxEvent) {
    const index = this.rows.findIndex((e) => e.id === id && e.userId === userId);
    if (index === -1) return false;
    this.rows.splice(index, 1);
    this.events.push(event);
    return true;
  }
}

interface OutboxRow extends PendingEvent {
  publishedAt: Date | null;
  nextAttemptAt: Date;
  lastError: string | null;
}

export class InMemoryOutboxRepository implements OutboxRepository {
  rows: OutboxRow[] = [];

  add(id: string, eventType = 'ActivityCompleted'): void {
    this.rows.push({
      id,
      eventType,
      payload: { eventId: id },
      attempts: 0,
      createdAt: new Date(),
      publishedAt: null,
      nextAttemptAt: new Date(0),
      lastError: null,
    });
  }

  async claimBatch(limit: number, leaseSeconds: number) {
    const now = Date.now();
    const due = this.rows.filter((r) => !r.publishedAt && r.nextAttemptAt.getTime() <= now).slice(0, limit);
    for (const row of due) {
      row.attempts += 1;
      row.nextAttemptAt = new Date(now + leaseSeconds * 1000);
    }
    return due.map(({ id, eventType, payload, attempts, createdAt }) => ({ id, eventType, payload, attempts, createdAt }));
  }
  async markPublished(ids: string[]) {
    for (const row of this.rows) if (ids.includes(row.id)) row.publishedAt = new Date();
  }
  async markFailed(id: string, error: string, nextAttemptAt: Date) {
    const row = this.rows.find((r) => r.id === id);
    if (row) Object.assign(row, { lastError: error, nextAttemptAt });
  }
  async countPending() {
    return this.rows.filter((r) => !r.publishedAt).length;
  }
}

const noop = () => {};
export const silentLogger: FastifyBaseLogger = {
  info: noop,
  warn: noop,
  error: noop,
  debug: noop,
  trace: noop,
  fatal: noop,
  child: () => silentLogger,
  level: 'silent',
} as unknown as FastifyBaseLogger;
