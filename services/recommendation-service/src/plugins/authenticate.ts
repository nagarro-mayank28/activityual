import type { FastifyRequest } from 'fastify';
import { extractBearerToken, type AuthenticatedUser, type TokenVerifier } from '../lib/token-verifier.js';
import { UnauthorizedError } from '../lib/errors.js';

declare module 'fastify' {
  interface FastifyRequest {
    user?: AuthenticatedUser;
  }
}

export function authenticate(verifier: TokenVerifier) {
  return async (request: FastifyRequest): Promise<void> => {
    request.user = await verifier.verify(extractBearerToken(request.headers.authorization));
  };
}

export function currentUser(request: FastifyRequest): AuthenticatedUser {
  if (!request.user) throw new UnauthorizedError();
  return request.user;
}
