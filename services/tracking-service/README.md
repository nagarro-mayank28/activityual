# Tracking Service

Records, per habit and per day, whether the user did it (`DONE`) or not (`MISSED`), and publishes events for the analytics pipeline.

**Stack:** Node 22 · TypeScript · Fastify 5 · Prisma (PostgreSQL, schema `tracking`) · AWS SDK v3 (EventBridge) · jose · Zod

## API

All routes need `Authorization: Bearer <token>`.

| Method | Path | Description |
|---|---|---|
| PUT | `/tracking/entries` | Set the status of an activity for a day → `201` (new) / `200` (updated or unchanged) |
| GET | `/tracking/entries?activityId=&from=&to=` | The caller's entries, newest first. Defaults to the last 30 days, max 366 days. |
| DELETE | `/tracking/entries/:id` | Undo an entry → `204` |
| GET | `/health`, `/health/ready` | Liveness / readiness |

```bash
curl -X PUT http://localhost:3003/tracking/entries \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"activityId":"<id>","date":"2026-11-11","status":"DONE","note":"Leg day"}'
```

Response: `{ "entry": { ... }, "changed": true }`

### Rules

- One entry per activity per day; `PUT` is **idempotent** (same status twice = no change, no event).
- The day is the user's **local** date, taken from the `tz` claim in the JWT.
- No future dates, at most `BACKFILL_DAYS` (30) back (also before the habit was created, to log a habit you already had).
- `completedTime` ("HH:mm") records when a DONE habit was done; it feeds timing recommendations.
- Archived activities can't be tracked (`409`); other users' activities return `404`.
- If the Activity Service is unreachable, the request fails with `503` and **nothing is saved**.

## Design decisions

- **Transactional outbox** — the entry and its event are saved in one DB transaction; a background publisher sends events to EventBridge with retries. No lost events. Details in [`docs/event-contracts.md`](../../docs/event-contracts.md).
- **Safe to scale out** — the publisher claims rows with `FOR UPDATE SKIP LOCKED` plus a lease, so several ECS tasks never send the same batch concurrently.
- **Self-contained events** — they carry the habit's schedule and the user's time zone, so the Lambda never calls back into the services.
- **Ownership via the Activity Service** — the caller's token is forwarded; the Activity Service decides whether the activity is theirs. No internal super-user credentials exist.
- **Swappable event bus** — `EVENT_BUS_MODE=log` prints events locally; `eventbridge` uses the ECS task role (no access keys).
- **Queue-depth metric** — `OutboxPending` is emitted as a CloudWatch Embedded Metric Format log line (`EMIT_METRICS=true`), no extra IAM permission needed.
- **Graceful shutdown** — on `SIGTERM`, the in-flight publish batch finishes before the process exits.

## Run locally

Needs auth-service (3001) and activity-service (3002) running.

```bash
npm install
npm run env:setup
npm run db:migrate
npm test
npm run dev        # http://localhost:3003 - events appear in this terminal's log
```

## AWS configuration

| Variable | Value on ECS |
|---|---|
| `EVENT_BUS_MODE` | `eventbridge` |
| `EVENT_BUS_NAME` | `activityual-events` |
| `ACTIVITY_SERVICE_URL` | internal ALB URL |
| `EMIT_METRICS` | `true` |

Task role needs only `events:PutEvents` on the `activityual-events` bus.
