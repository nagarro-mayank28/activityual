import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { NotFoundError } from '../lib/errors.js';
import type { TokenVerifier } from '../lib/token-verifier.js';
import { authenticate, currentUser } from '../plugins/authenticate.js';
import type { RecommendationRepository } from '../repositories/recommendation.repository.js';

export interface RecommendationRoutesDeps {
  recommendations: RecommendationRepository;
  verifier: TokenVerifier;
}

const idParams = z.object({ id: z.string().uuid('Activity id must be a UUID') });
const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 } as const;

export async function recommendationRoutes(app: FastifyInstance, deps: RecommendationRoutesDeps): Promise<void> {
  app.addHook('onRequest', authenticate(deps.verifier));

  /** All suggestions across the user's habits, most important first - powers the dashboard banner. */
  app.get('/', async (request) => {
    const user = currentUser(request);
    const records = await deps.recommendations.listForUser(user.userId);
    const recommendations = records
      .flatMap((r) =>
        (r.recommendations ?? []).map((rec) => ({
          activityId: r.activityId,
          activityName: r.activityName,
          ...rec,
          updatedAt: r.updatedAt,
        })),
      )
      .sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || b.updatedAt.localeCompare(a.updatedAt));
    return { recommendations, count: recommendations.length };
  });

  app.get('/activities/:id', async (request) => {
    const user = currentUser(request);
    const { id } = idParams.parse(request.params);
    const record = await deps.recommendations.getForActivity(user.userId, id);
    if (!record) throw new NotFoundError('RECOMMENDATIONS_NOT_FOUND', 'No recommendations yet - keep tracking this activity');
    return {
      activityId: record.activityId,
      activityName: record.activityName,
      recommendations: record.recommendations ?? [],
      updatedAt: record.updatedAt,
    };
  });
}
