import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { TokenVerifier } from '../src/lib/token-verifier.js';
import type { RecommendationRecord, RecommendationRepository } from '../src/repositories/recommendation.repository.js';
import { keys, tokenFor } from './token.js';

const alice = randomUUID();
const bob = randomUUID();
const readId = randomUUID();
const gymId = randomUUID();

class FakeRepo implements RecommendationRepository {
  data = new Map<string, RecommendationRecord[]>();
  async listForUser(userId: string) {
    return this.data.get(userId) ?? [];
  }
  async getForActivity(userId: string, activityId: string) {
    return (this.data.get(userId) ?? []).find((r) => r.activityId === activityId) ?? null;
  }
}

let app: FastifyInstance;
const repo = new FakeRepo();

beforeAll(async () => {
  const config = loadConfig({ NODE_ENV: 'test', JWT_PUBLIC_KEY: keys.publicKey });
  const verifier = await TokenVerifier.create({ publicKeyPem: keys.publicKey, issuer: config.JWT_ISSUER, audience: config.JWT_AUDIENCE });
  app = await buildApp({ config, recommendations: repo, verifier, checkDatabase: async () => {} });
  repo.data.set(alice, [
    { activityId: readId, activityName: 'Read', category: 'LEARNING', updatedAt: '2026-11-28T10:00:00.000Z', recommendations: [{ type: 'STREAK', priority: 'low', message: '5-day streak' }] },
    { activityId: gymId, activityName: 'Gym', category: 'FITNESS', updatedAt: '2026-11-27T10:00:00.000Z', recommendations: [{ type: 'ADJUST_FREQUENCY', priority: 'high', message: 'Try 3 days a week' }] },
  ]);
});
afterAll(() => app.close());

const get = async (url: string, userId?: string) =>
  app.inject({ method: 'GET', url, headers: userId ? { authorization: `Bearer ${await tokenFor(userId)}` } : undefined });

describe('recommendation-service', () => {
  it('requires a token', async () => {
    expect((await get('/recommendations')).statusCode).toBe(401);
  });

  it('lists all suggestions, most important first', async () => {
    const res = await get('/recommendations', alice);
    expect(res.json().count).toBe(2);
    expect(res.json().recommendations.map((r: { activityName: string; priority: string }) => [r.activityName, r.priority])).toEqual([
      ['Gym', 'high'],
      ['Read', 'low'],
    ]);
  });

  it('returns suggestions for one activity and 404 without data', async () => {
    expect((await get(`/recommendations/activities/${readId}`, alice)).json().recommendations).toHaveLength(1);
    expect((await get(`/recommendations/activities/${readId}`, bob)).statusCode).toBe(404);
  });
});
