import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import type { FastifyBaseLogger } from 'fastify';

export interface PendingEvent {
  id: string;
  eventType: string;
  payload: unknown;
  attempts: number;
  createdAt: Date;
}

export interface PublishResult {
  id: string;
  ok: boolean;
  error?: string;
}

/** Where outbox events go. Swappable: logs locally, EventBridge on AWS, a fake in tests. */
export interface EventBus {
  publish(events: PendingEvent[]): Promise<PublishResult[]>;
}

/** Local development: no AWS needed, events are printed to the log. */
export class LogEventBus implements EventBus {
  constructor(private readonly log: FastifyBaseLogger) {}

  async publish(events: PendingEvent[]): Promise<PublishResult[]> {
    for (const event of events) {
      this.log.info({ eventId: event.id, eventType: event.eventType, detail: event.payload }, 'event published (log mode)');
    }
    return events.map((event) => ({ id: event.id, ok: true }));
  }
}

/**
 * Docker Compose stand-in for EventBridge: POSTs each event, wrapped in the same envelope
 * EventBridge would deliver, to the locally running event processor (the Lambda's code).
 */
export class HttpEventBus implements EventBus {
  constructor(
    private readonly url: string,
    private readonly source: string,
  ) {}

  async publish(events: PendingEvent[]): Promise<PublishResult[]> {
    const results: PublishResult[] = [];
    for (const event of events) {
      try {
        const response = await fetch(this.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            id: event.id,
            source: this.source,
            'detail-type': event.eventType,
            time: event.createdAt.toISOString(),
            detail: event.payload,
          }),
          signal: AbortSignal.timeout(5000),
        });
        results.push(response.ok ? { id: event.id, ok: true } : { id: event.id, ok: false, error: `HTTP ${response.status}` });
      } catch (error) {
        results.push({ id: event.id, ok: false, error: (error as Error).message });
      }
    }
    return results;
  }
}

const PUT_EVENTS_MAX_ENTRIES = 10; // EventBridge API limit per PutEvents call

export class EventBridgeBus implements EventBus {
  constructor(
    private readonly client: EventBridgeClient,
    private readonly busName: string,
    private readonly source: string,
  ) {}

  static create(options: { region: string; busName: string; source: string }): EventBridgeBus {
    // Credentials come from the ECS task role automatically - no keys in config
    return new EventBridgeBus(new EventBridgeClient({ region: options.region }), options.busName, options.source);
  }

  async publish(events: PendingEvent[]): Promise<PublishResult[]> {
    const results: PublishResult[] = [];

    for (let i = 0; i < events.length; i += PUT_EVENTS_MAX_ENTRIES) {
      const chunk = events.slice(i, i + PUT_EVENTS_MAX_ENTRIES);
      try {
        const response = await this.client.send(
          new PutEventsCommand({
            Entries: chunk.map((event) => ({
              EventBusName: this.busName,
              Source: this.source,
              DetailType: event.eventType,
              Detail: JSON.stringify(event.payload),
              Time: event.createdAt,
            })),
          }),
        );
        // PutEvents can partially fail: each entry reports its own error code
        chunk.forEach((event, index) => {
          const entry = response.Entries?.[index];
          if (!entry || entry.ErrorCode) {
            results.push({ id: event.id, ok: false, error: `${entry?.ErrorCode ?? 'Unknown'}: ${entry?.ErrorMessage ?? ''}` });
          } else {
            results.push({ id: event.id, ok: true });
          }
        });
      } catch (error) {
        for (const event of chunk) results.push({ id: event.id, ok: false, error: (error as Error).message });
      }
    }

    return results;
  }
}
