import { PrismaClient } from '@prisma/client';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { PasswordHasher } from './lib/passwords.js';
import { TokenService } from './lib/tokens.js';
import { PrismaUserRepository } from './repositories/user.repository.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const prisma = new PrismaClient();

  const tokens = await TokenService.create({
    privateKeyPem: config.JWT_PRIVATE_KEY,
    publicKeyPem: config.JWT_PUBLIC_KEY,
    keyId: config.JWT_KEY_ID,
    issuer: config.JWT_ISSUER,
    audience: config.JWT_AUDIENCE,
    expiresIn: config.JWT_EXPIRES_IN,
  });

  const app = await buildApp({
    config,
    users: new PrismaUserRepository(prisma),
    tokens,
    passwords: new PasswordHasher(config.BCRYPT_ROUNDS),
    checkDatabase: async () => {
      await prisma.$queryRaw`SELECT 1`;
    },
  });

  // ECS sends SIGTERM before stopping a task: finish in-flight requests, then close the DB pool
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
  console.error('auth-service failed to start:', error);
  process.exit(1);
});
