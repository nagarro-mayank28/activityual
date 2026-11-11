# Auth Service

Handles sign-up, login, JWT issuance and token validation for Activityual.

**Stack:** Node 22 · TypeScript · Fastify 5 · Prisma (PostgreSQL, schema `auth`) · jose (RS256 JWT) · bcrypt · Zod

## API

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/auth/signup` | – | Create account → returns user + access token |
| POST | `/auth/login` | – | Email + password → returns user + access token |
| GET | `/auth/validate` | Bearer | Verifies a token and returns its claims |
| GET | `/auth/me` | Bearer | Current user's profile |
| GET | `/auth/.well-known/jwks.json` | – | Public key for other services to verify tokens |
| GET | `/health` | – | Liveness (ALB target group health check) |
| GET | `/health/ready` | – | Readiness (includes DB check) |

Errors always look like `{ "error": { "code": "INVALID_CREDENTIALS", "message": "..." } }`.

### Example

```bash
curl -X POST http://localhost:3001/auth/signup \
  -H 'content-type: application/json' \
  -d '{"email":"mayank@example.com","password":"secret123","name":"Mayank","timezone":"Asia/Kolkata"}'
```

```json
{
  "user": { "id": "…", "email": "mayank@example.com", "name": "Mayank", "timezone": "Asia/Kolkata", "createdAt": "…" },
  "accessToken": "eyJhbGciOiJSUzI1NiIs…",
  "tokenType": "Bearer",
  "expiresAt": "2026-11-04T09:30:00.000Z"
}
```

## Design decisions

- **RS256, not HS256.** Only this service holds the private key and can mint tokens. Other services get the public key (env var or JWKS endpoint) and verify tokens locally — no per-request call to Auth, and a compromised downstream service cannot forge tokens.
- **Own schema (`auth`).** No other service reads the `users` table; they only see the claims inside the JWT (`sub`, `email`, `name`).
- **No user enumeration.** Wrong password and unknown email return the identical 401, and unknown emails still run a bcrypt comparison so response times match.
- **Rate limiting** on `/signup` and `/login` (10 req/min per IP; real IP read from the ALB's `X-Forwarded-For`).
- **Repository interface** between routes and Prisma, so business logic is tested without a database.
- **Structured JSON logs** (pino) with the `Authorization` header redacted — ready for CloudWatch Logs Insights.
- **Graceful shutdown** on `SIGTERM`, which ECS sends before stopping a task.
- **Non-root container**, multi-stage build, migrations applied on start.

## Run locally

```bash
npm install
npm run keys:generate        # creates .env with a fresh RSA key pair
docker compose up -d postgres   # from the repo root
npm run db:migrate
npm run dev                  # http://localhost:3001
npm test
```

## Configuration

See `.env.example`. On AWS, `DATABASE_URL`, `JWT_PRIVATE_KEY` and `JWT_PUBLIC_KEY` come from **Secrets Manager**; the rest are plain environment variables in the ECS task definition.
