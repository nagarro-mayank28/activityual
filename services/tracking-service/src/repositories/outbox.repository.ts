import type { PrismaClient } from '@prisma/client';
import type { PendingEvent } from '../events/event-bus.js';

export interface OutboxRepository {
  /** Atomically claims up to `limit` due events and leases them for `leaseSeconds`. */
  claimBatch(limit: number, leaseSeconds: number): Promise<PendingEvent[]>;
  markPublished(ids: string[]): Promise<void>;
  markFailed(id: string, error: string, nextAttemptAt: Date): Promise<void>;
  countPending(): Promise<number>;
}

interface ClaimedRow {
  id: string;
  event_type: string;
  payload: unknown;
  attempts: number;
  created_at: Date;
}

export class PrismaOutboxRepository implements OutboxRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async claimBatch(limit: number, leaseSeconds: number): Promise<PendingEvent[]> {
    // FOR UPDATE SKIP LOCKED: if two ECS tasks run this at the same time, each gets
    // different rows. Pushing next_attempt_at forward is a lease - if this task dies
    // mid-publish, the events become due again after leaseSeconds and another task retries them.
    const rows = await this.prisma.$queryRaw<ClaimedRow[]>`
      UPDATE outbox_events
         SET next_attempt_at = NOW() + (${leaseSeconds}::int * INTERVAL '1 second'),
             attempts = attempts + 1
       WHERE id IN (
             SELECT id FROM outbox_events
              WHERE published_at IS NULL
                AND next_attempt_at <= NOW()
              ORDER BY created_at
              LIMIT ${limit}::int
              FOR UPDATE SKIP LOCKED
       )
   RETURNING id, event_type, payload, attempts, created_at`;

    return rows
      .sort((a, b) => a.created_at.getTime() - b.created_at.getTime())
      .map((row) => ({
        id: row.id,
        eventType: row.event_type,
        payload: row.payload,
        attempts: row.attempts,
        createdAt: row.created_at,
      }));
  }

  async markPublished(ids: string[]): Promise<void> {
    await this.prisma.outboxEvent.updateMany({
      where: { id: { in: ids } },
      data: { publishedAt: new Date(), lastError: null },
    });
  }

  async markFailed(id: string, error: string, nextAttemptAt: Date): Promise<void> {
    await this.prisma.outboxEvent.update({
      where: { id },
      data: { lastError: error.slice(0, 1000), nextAttemptAt },
    });
  }

  countPending(): Promise<number> {
    return this.prisma.outboxEvent.count({ where: { publishedAt: null } });
  }
}
