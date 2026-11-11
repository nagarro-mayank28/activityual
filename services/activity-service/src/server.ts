import { PrismaClient } from '@prisma/client';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { TokenVerifier } from './lib/token-verifier.js';
import { PrismaActivityRepository } from './repositories/activity.repository.js';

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
    activities: new PrismaActivityRepository(prisma),
    verifier,
    checkDatabase: async () => {
      await prisma.$queryRaw`SELECT 1`;
    },
  });

  // ECS sends SIGTERM before stopping a task
  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    try {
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
}

main().catch((error) => {
  console.error('activity-service failed to start:', error);
  process.exit(1);
});
