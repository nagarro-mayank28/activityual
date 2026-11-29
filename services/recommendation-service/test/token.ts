import { generateKeyPairSync } from 'node:crypto';
import { SignJWT, importPKCS8, type KeyLike } from 'jose';

export const keys = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

let signingKey: KeyLike | undefined;

export async function tokenFor(userId: string, tz = 'Asia/Kolkata'): Promise<string> {
  signingKey ??= await importPKCS8(keys.privateKey, 'RS256');
  return new SignJWT({ email: 'u@test.com', name: 'Test', tz })
    .setProtectedHeader({ alg: 'RS256' })
    .setSubject(userId)
    .setIssuer('activityual-auth')
    .setAudience('activityual')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(signingKey);
}
