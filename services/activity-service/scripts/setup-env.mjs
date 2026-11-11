#!/usr/bin/env node
/**
 * LOCAL DEV ONLY: creates .env from .env.example and copies the Auth Service's
 * PUBLIC key into it, so this service can verify tokens issued locally.
 *
 *   npm run env:setup
 *
 * On AWS the public key comes from Secrets Manager instead - this script
 * is not part of the service at runtime.
 */
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = join(root, '.env');
const authEnvPath = join(root, '..', 'auth-service', '.env');

if (!existsSync(authEnvPath)) {
  console.error('✖ ../auth-service/.env not found. Run `npm run keys:generate` in auth-service first.');
  process.exit(1);
}

const publicKeyLine = readFileSync(authEnvPath, 'utf8').match(/^JWT_PUBLIC_KEY=.*$/m)?.[0];
if (!publicKeyLine) {
  console.error('✖ JWT_PUBLIC_KEY missing in auth-service/.env');
  process.exit(1);
}

if (!existsSync(envPath)) copyFileSync(join(root, '.env.example'), envPath);

let env = readFileSync(envPath, 'utf8');
env = /^JWT_PUBLIC_KEY=.*$/m.test(env)
  ? env.replace(/^JWT_PUBLIC_KEY=.*$/m, () => publicKeyLine)
  : `${env.trimEnd()}\n${publicKeyLine}\n`;
writeFileSync(envPath, env);

console.log('✔ .env ready - JWT_PUBLIC_KEY copied from auth-service (public key only).');
