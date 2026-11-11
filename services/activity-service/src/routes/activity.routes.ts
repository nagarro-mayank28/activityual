import type { FastifyInstance } from 'fastify';
import { ActivityArchivedError, ActivityNotFoundError, DuplicateActivityError } from '../lib/errors.js';
import type { TokenVerifier } from '../lib/token-verifier.js';
import { authenticate, currentUserId } from '../plugins/authenticate.js';
import type { Activity, ActivityRepository } from '../repositories/activity.repository.js';
import {
  createActivitySchema,
  idParamsSchema,
  listQuerySchema,
  normaliseSchedule,
  updateActivitySchema,
} from '../schemas.js';

export interface ActivityRoutesDeps {
  activities: ActivityRepository;
  verifier: TokenVerifier;
}

const toResponse = (activity: Activity) => ({
  id: activity.id,
  name: activity.name,
  category: activity.category,
  frequency: activity.frequency,
  daysOfWeek: activity.daysOfWeek,
  preferredTime: activity.preferredTime,
  notes: activity.notes,
  archived: activity.archivedAt !== null,
  archivedAt: activity.archivedAt?.toISOString() ?? null,
  createdAt: activity.createdAt.toISOString(),
  updatedAt: activity.updatedAt.toISOString(),
});

export async function activityRoutes(app: FastifyInstance, deps: ActivityRoutesDeps): Promise<void> {
  const { activities, verifier } = deps;

  // Every route in this plugin requires a valid token
  app.addHook('onRequest', authenticate(verifier));

  async function ensureUniqueName(userId: string, name: string, exceptId?: string): Promise<void> {
    const clash = await activities.findActiveByName(userId, name);
    if (clash && clash.id !== exceptId) throw new DuplicateActivityError(name);
  }

  app.post('/', async (request, reply) => {
    const userId = currentUserId(request);
    const input = createActivitySchema.parse(request.body);
    await ensureUniqueName(userId, input.name);

    const activity = await activities.create({
      userId,
      name: input.name,
      category: input.category,
      frequency: input.frequency,
      daysOfWeek: normaliseSchedule(input.frequency, input.daysOfWeek),
      preferredTime: input.preferredTime ?? null,
      notes: input.notes ?? null,
    });

    request.log.info({ activityId: activity.id, userId }, 'activity created');
    return reply.code(201).send({ activity: toResponse(activity) });
  });

  app.get('/', async (request) => {
    const userId = currentUserId(request);
    const filter = listQuerySchema.parse(request.query);
    const list = await activities.list(userId, filter);
    return { activities: list.map(toResponse), count: list.length };
  });

  app.get('/:id', async (request) => {
    const userId = currentUserId(request);
    const { id } = idParamsSchema.parse(request.params);
    const activity = await activities.findById(userId, id);
    if (!activity) throw new ActivityNotFoundError();
    return { activity: toResponse(activity) };
  });

  app.patch('/:id', async (request) => {
    const userId = currentUserId(request);
    const { id } = idParamsSchema.parse(request.params);
    const changes = updateActivitySchema.parse(request.body);

    const existing = await activities.findById(userId, id);
    if (!existing) throw new ActivityNotFoundError();
    if (existing.archivedAt) throw new ActivityArchivedError();

    if (changes.name !== undefined) await ensureUniqueName(userId, changes.name, id);

    // Re-validate the schedule against the merged result, e.g. switching
    // DAILY -> WEEKLY without sending daysOfWeek must fail.
    const frequency = changes.frequency ?? existing.frequency;
    const daysOfWeek = normaliseSchedule(frequency, changes.daysOfWeek ?? existing.daysOfWeek);

    const updated = await activities.update(userId, id, { ...changes, frequency, daysOfWeek });
    if (!updated) throw new ActivityNotFoundError();

    request.log.info({ activityId: id, userId, fields: Object.keys(changes) }, 'activity updated');
    return { activity: toResponse(updated) };
  });

  // Soft delete: the habit disappears from the list but its tracking history stays valid.
  // Idempotent - archiving an already archived activity still returns 204.
  app.delete('/:id', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = idParamsSchema.parse(request.params);
    const existing = await activities.findById(userId, id);
    if (!existing) throw new ActivityNotFoundError();

    await activities.archive(userId, id);
    request.log.info({ activityId: id, userId }, 'activity archived');
    return reply.code(204).send();
  });
}
