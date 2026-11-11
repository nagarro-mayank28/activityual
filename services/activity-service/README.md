# Activity Service

Create, list, update and archive habits ("activities") for the logged-in user.

**Stack:** Node 22 · TypeScript · Fastify 5 · Prisma (PostgreSQL, schema `activity`) · jose (RS256 verify) · Zod

## Data model

| Field | Type | Notes |
|---|---|---|
| `name` | string (≤ 80) | Unique per user among active habits (case-insensitive) |
| `category` | `HEALTH` `FITNESS` `LEARNING` `PRODUCTIVITY` `MINDFULNESS` `SLEEP` `OTHER` | |
| `frequency` | `DAILY` `WEEKLY` `CUSTOM` | |
| `daysOfWeek` | int[] (0 = Sun … 6 = Sat) | `DAILY` → `[]`, `WEEKLY` → exactly 1 day, `CUSTOM` → ≥ 1 day |
| `preferredTime` | `"HH:mm"` or null | In the user's own time zone |
| `notes` | string (≤ 500) or null | |
| `archivedAt` | timestamp or null | Soft delete |

The schedule (`frequency` + `daysOfWeek`) tells the analytics Lambda which days a habit was *expected*, which is what consistency % is calculated against.

## API

All `/activities` routes need `Authorization: Bearer <token>` from the Auth Service.

| Method | Path | Description |
|---|---|---|
| POST | `/activities` | Create → `201 { activity }` |
| GET | `/activities?category=FITNESS&includeArchived=true` | List the caller's habits → `{ activities, count }` |
| GET | `/activities/:id` | One habit (archived ones too, for history screens) |
| PATCH | `/activities/:id` | Partial update → `{ activity }` |
| DELETE | `/activities/:id` | Archive → `204` |
| GET | `/health`, `/health/ready` | Liveness / readiness |

### Example

```bash
TOKEN=<accessToken from /auth/login>

curl -X POST http://localhost:3002/activities \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"name":"Workout","category":"FITNESS","frequency":"CUSTOM","daysOfWeek":[1,3,5],"preferredTime":"07:30"}'
```

## Design decisions

- **Verifies JWTs locally** with the Auth Service's public key — no call to Auth per request. The verifier is a small local copy, not a shared package, so the services stay independently deployable.
- **`userId` only ever comes from the token.** Bodies are parsed with `.strict()`, so a client sending its own `userId` gets a 400.
- **Ownership enforced in the repository**: every query is scoped by `userId`. Another user's activity returns **404, not 403**, so ids can't be probed.
- **No foreign key to `auth.users`** — that table belongs to the Auth Service. The verified JWT is the contract.
- **Soft delete (archive)**: tracking history and streaks of a removed habit stay valid. Archived habits are read-only, and their name can be reused.
- **Schedule re-validated on PATCH** against the merged record (e.g. `DAILY → WEEKLY` without a day fails).

## Run locally

```bash
sudo service postgresql start
npm install
npm run env:setup      # creates .env, copies the PUBLIC key from ../auth-service/.env
npm run db:migrate
npm test
npm run dev            # http://localhost:3002
```
