import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { EmailAlreadyRegisteredError } from '../src/lib/errors.js';
import { PasswordHasher } from '../src/lib/passwords.js';
import { TokenService } from '../src/lib/tokens.js';
import type { CreateUserInput, User, UserRepository } from '../src/repositories/user.repository.js';

/** In-memory fake so tests need no database. */
class InMemoryUserRepository implements UserRepository {
  users = new Map<string, User>();

  async findByEmail(email: string) {
    return [...this.users.values()].find((u) => u.email === email) ?? null;
  }
  async findById(id: string) {
    return this.users.get(id) ?? null;
  }
  async create(input: CreateUserInput) {
    if (await this.findByEmail(input.email)) throw new EmailAlreadyRegisteredError();
    const user: User = {
      id: randomUUID(),
      email: input.email,
      name: input.name,
      passwordHash: input.passwordHash,
      timezone: input.timezone ?? 'Asia/Kolkata',
      createdAt: new Date(),
    };
    this.users.set(user.id, user);
    return user;
  }
}

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

const config = loadConfig({
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://unused',
  JWT_PRIVATE_KEY: privateKey,
  JWT_PUBLIC_KEY: publicKey,
  BCRYPT_ROUNDS: '8',
  AUTH_RATE_LIMIT_PER_MINUTE: '1000',
});

let app: FastifyInstance;
let users: InMemoryUserRepository;

const validSignup = { email: 'Mayank@Example.com', password: 'secret123', name: 'Mayank' };

beforeAll(async () => {
  users = new InMemoryUserRepository();
  const tokens = await TokenService.create({
    privateKeyPem: config.JWT_PRIVATE_KEY,
    publicKeyPem: config.JWT_PUBLIC_KEY,
    keyId: config.JWT_KEY_ID,
    issuer: config.JWT_ISSUER,
    audience: config.JWT_AUDIENCE,
    expiresIn: config.JWT_EXPIRES_IN,
  });
  app = await buildApp({
    config,
    users,
    tokens,
    passwords: new PasswordHasher(config.BCRYPT_ROUNDS),
    checkDatabase: async () => {},
  });
});

afterAll(() => app.close());
beforeEach(() => users.users.clear());

describe('POST /auth/signup', () => {
  it('creates a user, normalises the email and returns a token', async () => {
    const res = await app.inject({ method: 'POST', url: '/auth/signup', payload: validSignup });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.user.email).toBe('mayank@example.com');
    expect(body.user).not.toHaveProperty('passwordHash');
    expect(body.tokenType).toBe('Bearer');
    expect(typeof body.accessToken).toBe('string');
  });

  it('rejects a duplicate email with 409', async () => {
    await app.inject({ method: 'POST', url: '/auth/signup', payload: validSignup });
    const res = await app.inject({ method: 'POST', url: '/auth/signup', payload: validSignup });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('EMAIL_ALREADY_REGISTERED');
  });

  it('rejects a weak password with 400 and field details', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/signup',
      payload: { ...validSignup, password: 'short' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
    expect(res.json().error.details[0].field).toBe('password');
  });
});

describe('POST /auth/login', () => {
  beforeEach(async () => {
    await app.inject({ method: 'POST', url: '/auth/signup', payload: validSignup });
  });

  it('returns a token for correct credentials', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'mayank@example.com', password: 'secret123' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().accessToken).toBeDefined();
  });

  it('returns the same 401 for wrong password and unknown email', async () => {
    const wrongPassword = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'mayank@example.com', password: 'wrong1234' },
    });
    const unknownEmail = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'nobody@example.com', password: 'secret123' },
    });
    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownEmail.statusCode).toBe(401);
    expect(wrongPassword.json()).toEqual(unknownEmail.json());
  });
});

describe('token validation', () => {
  it('validates a token and returns its claims', async () => {
    const signup = await app.inject({ method: 'POST', url: '/auth/signup', payload: validSignup });
    const { accessToken, user } = signup.json();

    const res = await app.inject({
      method: 'GET',
      url: '/auth/validate',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().claims.userId).toBe(user.id);
    expect(res.json().claims.timezone).toBe('Asia/Kolkata');
  });

  it('rejects a tampered token', async () => {
    const signup = await app.inject({ method: 'POST', url: '/auth/signup', payload: validSignup });
    const tampered = `${signup.json().accessToken}x`;
    const res = await app.inject({
      method: 'GET',
      url: '/auth/validate',
      headers: { authorization: `Bearer ${tampered}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it('protects /auth/me', async () => {
    const res = await app.inject({ method: 'GET', url: '/auth/me' });
    expect(res.statusCode).toBe(401);
  });

  it('serves the public key as JWKS', async () => {
    const res = await app.inject({ method: 'GET', url: '/auth/.well-known/jwks.json' });
    expect(res.statusCode).toBe(200);
    expect(res.json().keys[0]).toMatchObject({ kty: 'RSA', alg: 'RS256', use: 'sig' });
  });
});

describe('health', () => {
  it('responds on /health for the ALB', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('ok');
  });
});
