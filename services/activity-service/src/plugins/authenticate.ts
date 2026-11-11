import type { FastifyRequest } from 'fastify';
import { extractBearerToken, type AuthenticatedUser, type TokenVerifier } from '../lib/token-verifier.js';
import { UnauthorizedError } from '../lib/errors.js';

declare module 'fastify' {
  interface FastifyRequest {
    user?: AuthenticatedUser;
  }
}

/** onRequest hook: rejects with 401 before the body is even parsed, unless a valid token is present. */
export function authenticate(verifier: TokenVerifier) {
  return async (request: FastifyRequest): Promise<void> => {
    request.user = await verifier.verify(extractBearerToken(request.headers.authorization));
  };
}

/** The authenticated user's id. Always taken from the token, never from the request body. */
export function currentUserId(request: FastifyRequest): string {
  if (!request.user) throw new UnauthorizedError();
  return request.user.userId;
}
