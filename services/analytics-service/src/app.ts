import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import { registerErrorHandling } from './app-errors.js';
import type { Config } from './config.js';
import type { TokenVerifier } from './lib/token-verifier.js';
import type { AnalyticsRepository } from './repositories/analytics.repository.js';
import { healthRoutes } from './routes/health.routes.js';
import { analyticsRoutes } from './routes/analytics.routes.js';

export interface AppDeps {
  config: Config;
  analytics: AnalyticsRepository;
  verifier: TokenVerifier;
  checkDatabase: () => Promise<void>;
  now?: () => Date;
}

function loggerOptions(config: Config): FastifyServerOptions['logger'] {
  if (config.NODE_ENV === 'test') return false;
  return {
    level: config.LOG_LEVEL,
    transport: config.NODE_ENV === 'development' ? { target: 'pino-pretty' } : undefined,
    redact: ['req.headers.authorization', 'req.headers.cookie'],
    base: { service: 'analytics-service' },
  };
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config } = deps;
  const app = Fastify({
    logger: loggerOptions(config),
    trustProxy: true,
    requestIdHeader: 'x-request-id',
    genReqId: () => randomUUID(),
  });

  await app.register(helmet);
  await app.register(cors, { origin: config.CORS_ORIGINS, credentials: true, methods: ['GET', 'OPTIONS'] });
  registerErrorHandling(app);

  await app.register(healthRoutes, { checkDatabase: deps.checkDatabase });
  await app.register(analyticsRoutes, {
    prefix: '/analytics',
    analytics: deps.analytics,
    verifier: deps.verifier,
    now: deps.now ?? (() => new Date()),
  });
  return app;
}
