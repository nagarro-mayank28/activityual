import type { FastifyInstance } from 'fastify';

export interface HealthRoutesDeps {
  checkDatabase: () => Promise<void>;
}

/**
 * /health        -> liveness  (process is up)        - used by the ALB target group health check
 * /health/ready  -> readiness (process + DB reachable) - useful for debugging and CloudWatch alarms
 */
export async function healthRoutes(app: FastifyInstance, deps: HealthRoutesDeps): Promise<void> {
  app.get('/health', { logLevel: 'silent' }, async () => ({
    status: 'ok',
    service: 'auth-service',
    uptimeSeconds: Math.round(process.uptime()),
  }));

  app.get('/health/ready', { logLevel: 'silent' }, async (request, reply) => {
    try {
      await deps.checkDatabase();
      return { status: 'ready', database: 'up' };
    } catch (error) {
      request.log.error({ err: error }, 'readiness check failed');
      return reply.code(503).send({ status: 'not_ready', database: 'down' });
    }
  });
}
