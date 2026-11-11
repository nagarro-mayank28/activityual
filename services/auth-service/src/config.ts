import { z } from 'zod';

/**
 * All configuration comes from environment variables.
 * - Locally: from .env (see .env.example)
 * - On ECS: plain values from the task definition, secrets (JWT keys, DB URL)
 *   injected from AWS Secrets Manager. Nothing sensitive is baked into the image.
 */

// PEM keys often arrive with escaped newlines ("\n") when stored as a single-line env value.
const pemKey = z
  .string()
  .min(1)
  .transform((key) => key.replace(/\\n/g, '\n').trim());

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(3001),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

  JWT_PRIVATE_KEY: pemKey,
  JWT_PUBLIC_KEY: pemKey,
  JWT_KEY_ID: z.string().default('activityual-key-1'),
  JWT_ISSUER: z.string().default('activityual-auth'),
  JWT_AUDIENCE: z.string().default('activityual'),
  JWT_EXPIRES_IN: z.string().default('1h'),

  BCRYPT_ROUNDS: z.coerce.number().int().min(8).max(14).default(10),

  // Max sign-up/login attempts per client IP per minute
  AUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(10),

  // Comma-separated list of allowed frontend origins
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
});

export type Config = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  return result.data;
}
