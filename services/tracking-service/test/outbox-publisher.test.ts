import { describe, expect, it } from 'vitest';
import type { EventBus, PendingEvent, PublishResult } from '../src/events/event-bus.js';
import { backoffMs, OutboxPublisher } from '../src/events/outbox-publisher.js';
import { InMemoryOutboxRepository, silentLogger } from './helpers.js';

class FakeBus implements EventBus {
  sent: string[] = [];
  failIds = new Set<string>();

  async publish(events: PendingEvent[]): Promise<PublishResult[]> {
    return events.map((event) => {
      if (this.failIds.has(event.id)) return { id: event.id, ok: false, error: 'ThrottlingException: slow down' };
      this.sent.push(event.id);
      return { id: event.id, ok: true };
    });
  }
}

const options = { intervalMs: 1000, batchSize: 10, leaseSeconds: 30, emitMetrics: false };

describe('OutboxPublisher', () => {
  it('publishes pending events and marks them as published', async () => {
    const outbox = new InMemoryOutboxRepository();
    outbox.add('e1');
    outbox.add('e2');
    const bus = new FakeBus();

    const result = await new OutboxPublisher(outbox, bus, silentLogger, options).runOnce();

    expect(result).toEqual({ published: 2, failed: 0 });
    expect(bus.sent).toEqual(['e1', 'e2']);
    expect(await outbox.countPending()).toBe(0);
  });

  it('keeps failed events in the outbox and schedules a retry', async () => {
    const outbox = new InMemoryOutboxRepository();
    outbox.add('ok');
    outbox.add('bad');
    const bus = new FakeBus();
    bus.failIds.add('bad');
    const publisher = new OutboxPublisher(outbox, bus, silentLogger, options);

    expect(await publisher.runOnce()).toEqual({ published: 1, failed: 1 });

    const bad = outbox.rows.find((r) => r.id === 'bad')!;
    expect(bad.publishedAt).toBeNull();
    expect(bad.lastError).toContain('Throttling');
    expect(bad.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());

    // Not due yet -> not picked up again immediately
    expect(await publisher.runOnce()).toEqual({ published: 0, failed: 0 });

    // Once it is due and the bus recovers, it goes out
    bad.nextAttemptAt = new Date(0);
    bus.failIds.clear();
    expect(await publisher.runOnce()).toEqual({ published: 1, failed: 0 });
    expect(await outbox.countPending()).toBe(0);
  });

  it('does nothing when the outbox is empty', async () => {
    const result = await new OutboxPublisher(new InMemoryOutboxRepository(), new FakeBus(), silentLogger, options).runOnce();
    expect(result).toEqual({ published: 0, failed: 0 });
  });

  it('backs off exponentially up to 5 minutes', () => {
    expect([1, 2, 3, 4].map(backoffMs)).toEqual([1000, 2000, 4000, 8000]);
    expect(backoffMs(30)).toBe(5 * 60 * 1000);
  });
});
