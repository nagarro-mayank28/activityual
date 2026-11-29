import type { FastifyBaseLogger } from 'fastify';
import type { OutboxRepository } from '../repositories/outbox.repository.js';
import type { EventBus } from './event-bus.js';

export interface OutboxPublisherOptions {
  intervalMs: number;
  batchSize: number;
  leaseSeconds: number;
  emitMetrics: boolean;
  metricsIntervalMs?: number;
}

const MAX_BACKOFF_MS = 5 * 60 * 1000;

/** 1s, 2s, 4s, 8s ... capped at 5 minutes */
export function backoffMs(attempts: number): number {
  return Math.min(1000 * 2 ** Math.max(0, attempts - 1), MAX_BACKOFF_MS);
}

/**
 * Background loop that moves events from the outbox table to the event bus.
 *
 *  - Guarantees at-least-once delivery: an event stays in the outbox until the bus accepts it.
 *  - Safe with several ECS tasks: rows are claimed with FOR UPDATE SKIP LOCKED + a lease.
 *  - Failed events are retried with exponential backoff.
 *  - Emits CloudWatch metrics (pending count = "queue depth") via Embedded Metric Format.
 */
export class OutboxPublisher {
  private timer?: NodeJS.Timeout;
  private current?: Promise<void>;
  private stopped = false;
  private lastMetricsAt = 0;
  private publishedSinceMetrics = 0;
  private failedSinceMetrics = 0;

  constructor(
    private readonly outbox: OutboxRepository,
    private readonly bus: EventBus,
    private readonly log: FastifyBaseLogger,
    private readonly options: OutboxPublisherOptions,
  ) {}

  start(): void {
    this.stopped = false;
    this.schedule(0);
    this.log.info({ intervalMs: this.options.intervalMs }, 'outbox publisher started');
  }

  /** Stops the loop and waits for an in-flight batch to finish (called on SIGTERM). */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.current;
  }

  private schedule(delayMs: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.current = this.tick().finally(() => this.schedule(this.options.intervalMs));
    }, delayMs);
  }

  private async tick(): Promise<void> {
    try {
      // Keep draining while there is a backlog, then wait for the next interval
      let result: { published: number; failed: number };
      do {
        result = await this.runOnce();
      } while (!this.stopped && result.published + result.failed === this.options.batchSize);
    } catch (error) {
      this.log.error({ err: error }, 'outbox publisher run failed');
    }

    try {
      await this.maybeEmitMetrics();
    } catch (error) {
      this.log.warn({ err: error }, 'could not emit outbox metrics');
    }
  }

  async runOnce(): Promise<{ published: number; failed: number }> {
    const batch = await this.outbox.claimBatch(this.options.batchSize, this.options.leaseSeconds);
    if (batch.length === 0) return { published: 0, failed: 0 };

    const results = await this.bus.publish(batch);
    const attemptsById = new Map(batch.map((event) => [event.id, event.attempts]));

    const okIds = results.filter((r) => r.ok).map((r) => r.id);
    if (okIds.length > 0) await this.outbox.markPublished(okIds);

    const failures = results.filter((r) => !r.ok);
    for (const failure of failures) {
      const attempts = attemptsById.get(failure.id) ?? 1;
      const nextAttemptAt = new Date(Date.now() + backoffMs(attempts));
      await this.outbox.markFailed(failure.id, failure.error ?? 'unknown error', nextAttemptAt);
      this.log.warn({ eventId: failure.id, attempts, error: failure.error, nextAttemptAt }, 'event publish failed, will retry');
    }

    this.publishedSinceMetrics += okIds.length;
    this.failedSinceMetrics += failures.length;
    if (okIds.length > 0) this.log.info({ count: okIds.length }, 'events published');

    return { published: okIds.length, failed: failures.length };
  }

  private async maybeEmitMetrics(): Promise<void> {
    if (!this.options.emitMetrics) return;
    const interval = this.options.metricsIntervalMs ?? 60_000;
    if (Date.now() - this.lastMetricsAt < interval) return;
    this.lastMetricsAt = Date.now();

    const pending = await this.outbox.countPending();
    // CloudWatch Embedded Metric Format: CloudWatch Logs turns this log line into metrics,
    // no PutMetricData calls or extra IAM permissions needed.
    this.log.info(
      {
        _aws: {
          Timestamp: Date.now(),
          CloudWatchMetrics: [
            {
              Namespace: 'Activityual',
              Dimensions: [['Service']],
              Metrics: [
                { Name: 'OutboxPending', Unit: 'Count' },
                { Name: 'EventsPublished', Unit: 'Count' },
                { Name: 'EventPublishFailures', Unit: 'Count' },
              ],
            },
          ],
        },
        Service: 'tracking-service',
        OutboxPending: pending,
        EventsPublished: this.publishedSinceMetrics,
        EventPublishFailures: this.failedSinceMetrics,
      },
      'outbox metrics',
    );
    this.publishedSinceMetrics = 0;
    this.failedSinceMetrics = 0;
  }
}
