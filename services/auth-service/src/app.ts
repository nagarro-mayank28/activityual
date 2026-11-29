import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyServerOptions } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import type { Config } from './config.js';
import { AppError } from './lib/errors.js';
import type { PasswordHasher } from './lib/passwords.js';
import type { TokenService } from './lib/tokens.js';
import type { UserRepository } from './repositories/user.repository.js';
import { authRoutes } from './routes/auth.routes.js';
import { healthRoutes } from './routes/health.routes.js';

export interface AppDeps {
  config: Config;
  users: UserRepository;
  tokens: TokenService;
  passwords: PasswordHasher;
  checkDatabase: () => Promise<void>;
}

function loggerOptions(config: Config): FastifyServerOptions['logger'] {
  if (config.NODE_ENV === 'test') return false;
  return {
    level: config.LOG_LEVEL,
    // Structured JSON logs in production -> CloudWatch Logs Insights can query them.
    // Pretty logs locally for readability.
    transport: config.NODE_ENV === 'development' ? { target: 'pino-pretty' } : undefined,
    redact: ['req.headers.authorization', 'req.headers.cookie'],
    base: { service: 'auth-service' },
  };
}

/**
 * Builds the Fastify app without starting it.
 * Dependencies are injected, so tests can pass in-memory fakes.
 */
export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config } = deps;

  const app = Fastify({
    logger: loggerOptions(config),
    trustProxy: true, // behind the ALB: real client IP comes from X-Forwarded-For
    requestIdHeader: 'x-request-id',
    genReqId: () => randomUUID(),
  });

  await app.register(helmet);
  await app.register(cors, { origin: config.CORS_ORIGINS, credentials: true });
  await app.register(rateLimit, { global: false });

  app.setErrorHandler((error: FastifyError | Error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request body is invalid',
          details: error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })),
        },
      });
    }

    if (error instanceof AppError) {
      return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message } });
    }

    // Fastify's own client errors (malformed JSON, 429 from rate limiter, ...)
    const statusCode = (error as FastifyError).statusCode ?? 500;
    if (statusCode < 500) {
      return reply.code(statusCode).send({ error: { code: 'BAD_REQUEST', message: error.message } });
    }

    request.log.error({ err: error }, 'unhandled error');
    return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } });
  });

  app.setNotFoundHandler((request, reply) =>
    reply.code(404).send({ error: { code: 'NOT_FOUND', message: `Route ${request.method} ${request.url} not found` } }),
  );

  await app.register(healthRoutes, { checkDatabase: deps.checkDatabase });

  // All business routes live under /auth so the ALB can route path "/auth/*" to this service
  await app.register(authRoutes, {
    prefix: '/auth',
    users: deps.users,
    tokens: deps.tokens,
    passwords: deps.passwords,
    rateLimitPerMinute: config.AUTH_RATE_LIMIT_PER_MINUTE,
  });

  return app;
}
