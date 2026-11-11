import type { FastifyReply, FastifyRequest } from 'fastify';
import { extractBearerToken, type AccessTokenClaims, type TokenService } from '../lib/tokens.js';

declare module 'fastify' {
  interface FastifyRequest {
    user?: AccessTokenClaims;
  }
}

/** preHandler hook: rejects the request with 401 unless it carries a valid Bearer token. */
export function authenticate(tokens: TokenService) {
  return async (request: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    const token = extractBearerToken(request.headers.authorization);
    request.user = await tokens.verify(token);
  };
}
