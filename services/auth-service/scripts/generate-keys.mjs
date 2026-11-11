#!/usr/bin/env node
/**
 * Generates an RSA key pair for signing JWTs and writes them into .env
 * (creating .env from .env.example if it doesn't exist yet).
 *
 *   npm run keys:generate
 *
 * The same values go into AWS Secrets Manager later - never commit .env.
 */
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = join(root, '.env');
const examplePath = join(root, '.env.example');

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

// Store as single-line values with escaped newlines (config.ts un-escapes them)
const oneLine = (pem) => pem.trim().replace(/\n/g, '\\n');

if (!existsSync(envPath)) copyFileSync(examplePath, envPath);

let env = readFileSync(envPath, 'utf8');
const setVar = (name, value) => {
  const line = `${name}="${value}"`;
  const pattern = new RegExp(`^${name}=.*$`, 'm');
  env = pattern.test(env) ? env.replace(pattern, () => line) : `${env.trimEnd()}\n${line}\n`;
};

setVar('JWT_PRIVATE_KEY', oneLine(privateKey));
setVar('JWT_PUBLIC_KEY', oneLine(publicKey));
writeFileSync(envPath, env);

console.log('✔ RSA key pair written to .env (JWT_PRIVATE_KEY, JWT_PUBLIC_KEY)');
console.log('  Share only JWT_PUBLIC_KEY with other services.');
