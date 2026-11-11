import { importSPKI, jwtVerify, errors as joseErrors, type KeyLike } from 'jose';
import { UnauthorizedError } from './errors.js';

const ALGORITHM = 'RS256';

export interface AuthenticatedUser {
  userId: string;
  email: string;
}

/**
 * Verifies access tokens issued by the Auth Service, locally, using its public key.
 * No network call to the Auth Service per request.
 *
 * This is deliberately a small copy of the logic rather than a shared package:
 * services stay independently deployable, and the real contract is the JWT format
 * (RS256, issuer, audience, `sub` = user id) documented in docs/.
 */
export class TokenVerifier {
  private constructor(
    private readonly publicKey: KeyLike,
    private readonly issuer: string,
    private readonly audience: string,
  ) {}

  static async create(options: { publicKeyPem: string; issuer: string; audience: string }): Promise<TokenVerifier> {
    const key = await importSPKI(options.publicKeyPem, ALGORITHM);
    return new TokenVerifier(key, options.issuer, options.audience);
  }

  async verify(token: string): Promise<AuthenticatedUser> {
    try {
      const { payload } = await jwtVerify(token, this.publicKey, {
        algorithms: [ALGORITHM],
        issuer: this.issuer,
        audience: this.audience,
      });
      if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
        throw new UnauthorizedError('Token has no subject');
      }
      return { userId: payload.sub, email: typeof payload.email === 'string' ? payload.email : '' };
    } catch (error) {
      if (error instanceof UnauthorizedError) throw error;
      if (error instanceof joseErrors.JWTExpired) throw new UnauthorizedError('Access token has expired');
      throw new UnauthorizedError('Invalid access token');
    }
  }
}

export function extractBearerToken(header: string | undefined): string {
  if (!header) throw new UnauthorizedError();
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) {
    throw new UnauthorizedError('Authorization header must be: Bearer <token>');
  }
  return token;
}
