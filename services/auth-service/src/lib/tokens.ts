import {
  SignJWT,
  jwtVerify,
  importPKCS8,
  importSPKI,
  exportJWK,
  decodeJwt,
  errors as joseErrors,
  type JWK,
  type KeyLike,
} from 'jose';
import { UnauthorizedError } from './errors.js';

const ALGORITHM = 'RS256';

/** Claims every Activityual service can rely on after verifying a token. */
export interface AccessTokenClaims {
  sub: string; // user id
  email: string;
  name: string;
  tz?: string; // IANA time zone, e.g. "Asia/Kolkata" - lets other services work in the user's local day
  exp: number;
  iat: number;
}

export interface IssuedToken {
  accessToken: string;
  tokenType: 'Bearer';
  expiresAt: string; // ISO timestamp
}

export interface TokenServiceOptions {
  privateKeyPem: string;
  publicKeyPem: string;
  keyId: string;
  issuer: string;
  audience: string;
  expiresIn: string; // e.g. "1h", "15m"
}

/**
 * Issues and verifies RS256 JWTs.
 *
 * Why RS256 (asymmetric) and not HS256 (shared secret)?
 * Only the Auth Service holds the PRIVATE key and can mint tokens. Every other
 * service gets only the PUBLIC key (or fetches it from the JWKS endpoint) and can
 * verify tokens locally - no network call to Auth per request, and a compromised
 * downstream service still cannot forge tokens.
 */
export class TokenService {
  private constructor(
    private readonly privateKey: KeyLike,
    private readonly publicKey: KeyLike,
    private readonly options: TokenServiceOptions,
  ) {}

  static async create(options: TokenServiceOptions): Promise<TokenService> {
    const privateKey = await importPKCS8(options.privateKeyPem, ALGORITHM);
    const publicKey = await importSPKI(options.publicKeyPem, ALGORITHM, { extractable: true });
    return new TokenService(privateKey, publicKey, options);
  }

  async issue(user: { id: string; email: string; name: string; timezone: string }): Promise<IssuedToken> {
    const accessToken = await new SignJWT({ email: user.email, name: user.name, tz: user.timezone })
      .setProtectedHeader({ alg: ALGORITHM, kid: this.options.keyId, typ: 'JWT' })
      .setSubject(user.id)
      .setIssuer(this.options.issuer)
      .setAudience(this.options.audience)
      .setIssuedAt()
      .setExpirationTime(this.options.expiresIn)
      .sign(this.privateKey);

    const { exp } = decodeJwt(accessToken);
    return {
      accessToken,
      tokenType: 'Bearer',
      expiresAt: new Date((exp ?? 0) * 1000).toISOString(),
    };
  }

  async verify(token: string): Promise<AccessTokenClaims> {
    try {
      const { payload } = await jwtVerify(token, this.publicKey, {
        algorithms: [ALGORITHM],
        issuer: this.options.issuer,
        audience: this.options.audience,
      });

      if (
        typeof payload.sub !== 'string' ||
        typeof payload.email !== 'string' ||
        typeof payload.name !== 'string' ||
        typeof payload.exp !== 'number' ||
        typeof payload.iat !== 'number'
      ) {
        throw new UnauthorizedError('Token is missing required claims');
      }

      return {
        sub: payload.sub,
        email: payload.email,
        name: payload.name,
        tz: typeof payload.tz === 'string' ? payload.tz : undefined,
        exp: payload.exp,
        iat: payload.iat,
      };
    } catch (error) {
      if (error instanceof UnauthorizedError) throw error;
      if (error instanceof joseErrors.JWTExpired) {
        throw new UnauthorizedError('Access token has expired');
      }
      throw new UnauthorizedError('Invalid access token');
    }
  }

  /** Public key in JWKS format, served at /auth/.well-known/jwks.json */
  async jwks(): Promise<{ keys: JWK[] }> {
    const jwk = await exportJWK(this.publicKey);
    return {
      keys: [{ ...jwk, kid: this.options.keyId, alg: ALGORITHM, use: 'sig' }],
    };
  }
}

/** Extracts the token from an `Authorization: Bearer <token>` header. */
export function extractBearerToken(header: string | undefined): string {
  if (!header) throw new UnauthorizedError();
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) {
    throw new UnauthorizedError('Authorization header must be: Bearer <token>');
  }
  return token;
}
