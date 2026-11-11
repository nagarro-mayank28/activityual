import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyServerOptions } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import { ZodError } from 'zod';
import type { Config } from './config.js';
import { AppError } from './lib/errors.js';
import type { TokenVerifier } from './lib/token-verifier.js';
import type { ActivityRepository } from './repositories/activity.repository.js';
import { activityRoutes } from './routes/activity.routes.js';
import { healthRoutes } from './routes/health.routes.js';

export interface AppDeps {
  config: Config;
  activities: ActivityRepository;
  verifier: TokenVerifier;
  checkDatabase: () => Promise<void>;
}

function loggerOptions(config: Config): FastifyServerOptions['logger'] {
  if (config.NODE_ENV === 'test') return false;
  return {
    level: config.LOG_LEVEL,
    transport: config.NODE_ENV === 'development' ? { target: 'pino-pretty' } : undefined,
    redact: ['req.headers.authorization', 'req.headers.cookie'],
    base: { service: 'activity-service' },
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
  await app.register(cors, {
    origin: config.CORS_ORIGINS,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  app.setErrorHandler((error: FastifyError | Error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request is invalid',
          details: error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })),
        },
      });
    }

    if (error instanceof AppError) {
      return reply.code(error.statusCode).send({
        error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) },
      });
    }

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
  await app.register(activityRoutes, {
    prefix: '/activities',
    activities: deps.activities,
    verifier: deps.verifier,
  });

  return app;
}
