import { z } from 'zod';

const pemKey = z
  .string()
  .min(1)
  .transform((key) => key.replace(/\\n/g, '\n').trim());

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(3005),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  JWT_PUBLIC_KEY: pemKey,
  JWT_ISSUER: z.string().default('activityual-auth'),
  JWT_AUDIENCE: z.string().default('activityual'),

  // Read-only access to the table the analytics Lambda writes
  DYNAMODB_TABLE: z.string().default('activityual-analytics'),
  AWS_REGION: z.string().default('ap-south-1'),
  // Optional, e.g. http://localhost:8000 for DynamoDB Local
  DYNAMODB_ENDPOINT: z.string().url().optional(),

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
    const problems = result.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  return result.data;
}
