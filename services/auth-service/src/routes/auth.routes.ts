import type { FastifyInstance } from 'fastify';
import { InvalidCredentialsError, EmailAlreadyRegisteredError, NotFoundError } from '../lib/errors.js';
import type { PasswordHasher } from '../lib/passwords.js';
import { extractBearerToken, type TokenService } from '../lib/tokens.js';
import type { User, UserRepository } from '../repositories/user.repository.js';
import { authenticate } from '../plugins/authenticate.js';
import { loginSchema, signupSchema } from '../schemas.js';

export interface AuthRoutesDeps {
  users: UserRepository;
  tokens: TokenService;
  passwords: PasswordHasher;
  rateLimitPerMinute: number;
}

// Never send password hashes over the wire
const toPublicUser = (user: User) => ({
  id: user.id,
  email: user.email,
  name: user.name,
  timezone: user.timezone,
  createdAt: user.createdAt.toISOString(),
});

export async function authRoutes(app: FastifyInstance, deps: AuthRoutesDeps): Promise<void> {
  const { users, tokens, passwords } = deps;

  // Brute-force protection on credential endpoints (per client IP)
  const credentialRateLimit = { rateLimit: { max: deps.rateLimitPerMinute, timeWindow: '1 minute' } };

  app.post('/signup', { config: credentialRateLimit }, async (request, reply) => {
    const input = signupSchema.parse(request.body);

    if (await users.findByEmail(input.email)) {
      throw new EmailAlreadyRegisteredError();
    }

    const user = await users.create({
      email: input.email,
      name: input.name,
      timezone: input.timezone,
      passwordHash: await passwords.hash(input.password),
    });

    request.log.info({ userId: user.id }, 'user signed up');
    const token = await tokens.issue(user);
    return reply.code(201).send({ user: toPublicUser(user), ...token });
  });

  app.post('/login', { config: credentialRateLimit }, async (request) => {
    const input = loginSchema.parse(request.body);
    const user = await users.findByEmail(input.email);

    const valid = user
      ? await passwords.verify(input.password, user.passwordHash)
      : await passwords.verifyAgainstDummy(input.password);

    if (!user || !valid) {
      request.log.warn({ email: input.email }, 'failed login attempt');
      throw new InvalidCredentialsError();
    }

    request.log.info({ userId: user.id }, 'user logged in');
    const token = await tokens.issue(user);
    return { user: toPublicUser(user), ...token };
  });

  /**
   * Token validation endpoint (required by the case study).
   * Other services normally verify JWTs locally with the public key;
   * this endpoint exists for clients/tools that want a server-side check.
   */
  app.get('/validate', async (request) => {
    const claims = await tokens.verify(extractBearerToken(request.headers.authorization));
    return {
      valid: true,
      claims: {
        userId: claims.sub,
        email: claims.email,
        name: claims.name,
        timezone: claims.tz ?? null,
        expiresAt: new Date(claims.exp * 1000).toISOString(),
      },
    };
  });

  app.get('/me', { preHandler: authenticate(tokens) }, async (request) => {
    const user = await users.findById(request.user!.sub);
    if (!user) throw new NotFoundError('User no longer exists');
    return { user: toPublicUser(user) };
  });

  // Public key for other services to verify tokens (standard JWKS format)
  app.get('/.well-known/jwks.json', async (_request, reply) => {
    reply.header('cache-control', 'public, max-age=300');
    return tokens.jwks();
  });
}
