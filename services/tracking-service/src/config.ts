import { z } from 'zod';

const pemKey = z
  .string()
  .min(1)
  .transform((key) => key.replace(/\\n/g, '\n').trim());

const bool = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(3003),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

  JWT_PUBLIC_KEY: pemKey,
  JWT_ISSUER: z.string().default('activityual-auth'),
  JWT_AUDIENCE: z.string().default('activityual'),

  // Activity Service, used to check that an activity exists, belongs to the caller and is not archived
  ACTIVITY_SERVICE_URL: z.string().url().default('http://localhost:3002'),
  ACTIVITY_SERVICE_TIMEOUT_MS: z.coerce.number().int().positive().default(3000),

  // How many days back a user may fill in
  BACKFILL_DAYS: z.coerce.number().int().min(0).max(365).default(30),

  // "log" = print events (local dev), "http" = POST to the local event processor (Docker Compose),
  // "eventbridge" = send to Amazon EventBridge (AWS)
  EVENT_BUS_MODE: z.enum(['log', 'http', 'eventbridge']).default('log'),
  EVENT_BUS_URL: z.string().url().default('http://localhost:4000/events'),
  EVENT_BUS_NAME: z.string().default('activityual-events'),
  EVENT_SOURCE: z.string().default('activityual.tracking'),
  AWS_REGION: z.string().default('ap-south-1'),

  OUTBOX_PUBLISHER_ENABLED: bool.default(true),
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(2000),
  OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(25),
  // While a batch is being sent, its rows are "leased" so a second task doesn't pick them up
  OUTBOX_LEASE_SECONDS: z.coerce.number().int().min(5).default(30),

  // Emit CloudWatch Embedded Metric Format lines (OutboxPending etc.) - enable on AWS
  EMIT_METRICS: bool.default(false),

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
