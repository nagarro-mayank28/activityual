import { PrismaClient } from '@prisma/client';
import { buildApp } from './app.js';
import { HttpActivityClient } from './clients/activity-client.js';
import { loadConfig } from './config.js';
import { EventBridgeBus, HttpEventBus, LogEventBus, type EventBus } from './events/event-bus.js';
import { OutboxPublisher } from './events/outbox-publisher.js';
import { TokenVerifier } from './lib/token-verifier.js';
import { PrismaEntryRepository } from './repositories/entry.repository.js';
import { PrismaOutboxRepository } from './repositories/outbox.repository.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const prisma = new PrismaClient();

  const verifier = await TokenVerifier.create({
    publicKeyPem: config.JWT_PUBLIC_KEY,
    issuer: config.JWT_ISSUER,
    audience: config.JWT_AUDIENCE,
  });

  const app = await buildApp({
    config,
    entries: new PrismaEntryRepository(prisma),
    activities: new HttpActivityClient(config.ACTIVITY_SERVICE_URL, config.ACTIVITY_SERVICE_TIMEOUT_MS),
    verifier,
    checkDatabase: async () => {
      await prisma.$queryRaw`SELECT 1`;
    },
  });

  const bus: EventBus =
    config.EVENT_BUS_MODE === 'eventbridge'
      ? EventBridgeBus.create({ region: config.AWS_REGION, busName: config.EVENT_BUS_NAME, source: config.EVENT_SOURCE })
      : config.EVENT_BUS_MODE === 'http'
        ? new HttpEventBus(config.EVENT_BUS_URL, config.EVENT_SOURCE)
        : new LogEventBus(app.log);

  const publisher = new OutboxPublisher(new PrismaOutboxRepository(prisma), bus, app.log, {
    intervalMs: config.OUTBOX_POLL_INTERVAL_MS,
    batchSize: config.OUTBOX_BATCH_SIZE,
    leaseSeconds: config.OUTBOX_LEASE_SECONDS,
    emitMetrics: config.EMIT_METRICS,
  });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    try {
      await publisher.stop(); // finish the in-flight batch first
      await app.close();
      await prisma.$disconnect();
      process.exit(0);
    } catch (error) {
      app.log.error({ err: error }, 'error during shutdown');
      process.exit(1);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ host: config.HOST, port: config.PORT });
  app.log.info({ mode: config.EVENT_BUS_MODE, bus: config.EVENT_BUS_NAME }, 'event bus configured');
  if (config.OUTBOX_PUBLISHER_ENABLED) publisher.start();
}

main().catch((error) => {
  console.error('tracking-service failed to start:', error);
  process.exit(1);
});
