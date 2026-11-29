# Activityual — Cloud-Native Habit Tracking Platform

**NAGP 2026 Technology Band II · Case Study 1**

Activityual helps people build habits: create activities with a schedule, mark them done or missed every day, follow streaks and consistency, and get personalised suggestions — such as the time of day they actually do a habit, which they can accept with one click.

| Deliverable | Where |
|---|---|
| 1. Source code with commits | this repository |
| 2. Architecture overview & microservice interactions | [this README](#architecture) |
| 3. Setup guide (Docker Compose) | [Getting started](#getting-started-docker-compose) |
| 4. API documentation (OpenAPI 3) | [`docs/openapi.yaml`](docs/openapi.yaml) |
| 5. User walkthrough | [`docs/user-walkthrough.md`](docs/user-walkthrough.md) |
| 6. Network architecture diagram | [`docs/network.png`](docs/network.png) |
| 7. Cloud deployment documentation (screenshots) | [`docs/aws-setup.md`](docs/aws-setup.md) · [`docs/screenshots/`](docs/screenshots/) |
| 8. Demo recording | see the link in the submission form |

---

## Architecture

![Architecture](docs/architecture.png)

| Layer | Technology |
|---|---|
| Frontend | SvelteKit (Svelte 5 runes + Svelte stores) · Lit web components · Chart.js — static build on **S3** (static website hosting); CloudFront/HTTPS designed, not deployed (see `docs/aws-setup.md`) |
| Backend | 5 microservices — Node 22 · TypeScript · Fastify 5 · Zod — Docker images in **ECR**, running on **ECS Fargate** behind an **Application Load Balancer** |
| Data | **RDS PostgreSQL** (one schema per service, Prisma) · **DynamoDB** single table for analytics & recommendations |
| Events | Tracking Service → transactional outbox → **EventBridge** → **Lambda** → DynamoDB · **SQS** dead-letter queue |
| Security | VPC with public / app / data subnets, chained security groups, NACLs, RS256 JWT, per-task IAM roles, **Secrets Manager**, TLS to RDS (CloudFront/HTTPS for the site designed, not deployed) |
| Observability | **CloudWatch** JSON logs, Embedded-Metric-Format metrics, alarms, dashboard |

### Microservices

| Service | Port | Owns | Responsibility |
|---|---|---|---|
| **auth-service** | 3001 | Postgres `auth` | Sign-up, login (bcrypt, rate-limited), RS256 JWT issuing (`sub`, `email`, `name`, `tz`), token validation, JWKS |
| **activity-service** | 3002 | Postgres `activity` | Habit CRUD: category, frequency (daily / weekly / custom days), preferred time, notes; soft delete |
| **tracking-service** | 3003 | Postgres `tracking` | One DONE/MISSED entry per habit per local day (incl. back-fill with time); publishes events via a transactional outbox |
| **analytics-service** | 3004 | reads DynamoDB | Streaks, consistency %, missed days, best time — per habit and overall |
| **recommendation-service** | 3005 | reads DynamoDB | Personalised suggestions: better timing (acceptable), lighter frequency, missed-weekday patterns, streak motivation |
| **activity-event-processor** (Lambda) | — | writes DynamoDB | Consumes events, recomputes analytics and recommendations |

Services never read each other's data. Each has its own `package.json`, lockfile, Dockerfile, data store, ECR repository and ECS service.

### How the services interact

![Sequence](docs/sequence.png)

1. **Authentication.** The Auth Service signs JWTs with its private key. All other services verify tokens **locally** with the public key — no call to Auth per request — and take `userId` and time zone only from the token.
2. **Synchronous.** The frontend calls each service through the ALB (path routing: `/auth`, `/activities`, `/tracking`, `/analytics`, `/recommendations`). The Tracking Service calls the Activity Service with the **user's own token** to confirm ownership and read the habit's schedule.
3. **Asynchronous.** When an entry changes, the Tracking Service writes the entry **and** an event to its outbox in one transaction; a background publisher sends `ActivityCompleted` / `ActivityMissed` / `ActivityEntryCleared` to EventBridge (at-least-once, retries with backoff). Contract: [`docs/event-contracts.md`](docs/event-contracts.md).
4. **Analytics pipeline.** An EventBridge rule invokes the Lambda, which de-duplicates by `eventId`, ignores out-of-order older events, recomputes the habit's streak / consistency / best time from its day history, and writes `ANALYTICS#<id>` and `RECOMMENDATION#<id>` items.
5. **Recommendation Microservice.** Reads `RECOMMENDATION#*` items for the user (one DynamoDB query) and returns them sorted by priority. A `BEST_TIME` suggestion carries `suggestedTime`; **accepting** it in the UI calls `PATCH /activities/{id}` on the Activity Service, and the next event confirms the change (the suggestion disappears).

Design decisions and alternatives: [`docs/trade-offs.md`](docs/trade-offs.md).

---

## Getting started (Docker Compose)

**Prerequisites:** Docker with Docker Compose v2, Node.js 22 (only for the one-time key generation), free ports 3001–3005, 4000, 5173, 5432, 8000.

```bash
git clone https://github.com/nagarro-mayank28/activityual.git
cd activityual

# 1. One-time: generate the JWT signing key pair into .env (never committed)
node scripts/setup-local.mjs

# 2. Build and start everything
docker compose up --build
```

Open **<http://localhost:5173>**, sign up and follow the [user walkthrough](docs/user-walkthrough.md).

| Container | AWS equivalent | URL |
|---|---|---|
| `frontend` (nginx) | S3 + CloudFront | http://localhost:5173 |
| `auth-service` … `recommendation-service` | ECS Fargate services | http://localhost:3001 … 3005 |
| `postgres` | RDS PostgreSQL | localhost:5432 (`activityual` / `activityual`) |
| `dynamodb` (DynamoDB Local) | DynamoDB | http://localhost:8000 |
| `event-processor` | EventBridge rule + Lambda (same handler code) | http://localhost:4000/events |

Check it works:

```bash
curl http://localhost:3001/health
docker compose logs -f tracking-service event-processor   # watch events flow after clicking "Done"
```

Stop with `docker compose down` (add `-v` to delete the database volume).

### Running without Docker (development)

Node 22 and a local PostgreSQL (`activityual`/`activityual`, database `activityual`):

```bash
cd services/auth-service     && npm install && npm run keys:generate && npm run db:migrate && npm run dev
cd services/activity-service && npm install && npm run env:setup && npm run db:migrate && npm run dev
cd services/tracking-service && npm install && npm run env:setup && npm run db:migrate && npm run dev
cd services/analytics-service       && npm install && npm run env:setup && npm run dev
cd services/recommendation-service  && npm install && npm run env:setup && npm run dev
cd frontend && cp .env.example .env && npm install && npm run dev
```

Without the event processor, set `EVENT_BUS_MODE=log` in tracking's `.env` (events are printed), or point the analytics/recommendation services and the tracking service at AWS (see their READMEs).

### Tests

```bash
for d in services/* lambdas/activity-event-processor; do (cd "$d" && npm test); done
```

Vitest suites cover the HTTP APIs (via `app.inject` with in-memory repositories), ownership and validation rules, time-zone handling, the outbox publisher's retry/backoff, and the pure analytics + recommendation logic.

---

## API documentation

[`docs/openapi.yaml`](docs/openapi.yaml) — OpenAPI 3.0 for all five services (incl. the Recommendation endpoints), with schemas, examples and error codes. View it by pasting into <https://editor.swagger.io> or with the *OpenAPI (Swagger) Editor* VS Code extension.

| Service | Endpoints |
|---|---|
| Auth | `POST /auth/signup` · `POST /auth/login` · `GET /auth/validate` · `GET /auth/me` · `GET /auth/.well-known/jwks.json` |
| Activity | `GET/POST /activities` · `GET/PATCH/DELETE /activities/{id}` |
| Tracking | `PUT/GET /tracking/entries` · `DELETE /tracking/entries/{id}` |
| Analytics | `GET /analytics/summary` · `GET /analytics/activities/{id}` |
| Recommendation | `GET /recommendations` · `GET /recommendations/activities/{id}` |
| All | `GET /health` · `GET /health/ready` |

## Cloud deployment

Deployed manually in the AWS Console (`ap-south-1`) — step-by-step runbook with every configuration in [`docs/aws-setup.md`](docs/aws-setup.md), network diagram in [`docs/network.png`](docs/network.png), screenshots in [`docs/screenshots/`](docs/screenshots/).

## Security & quality highlights

- RS256 JWT, private key only in the Auth task; public key / JWKS for everyone else.
- Ownership enforced in every query; other users' resources answer **404**; `userId` never accepted from request bodies.
- bcrypt, login rate limiting, identical responses for unknown e-mail / wrong password.
- helmet security headers, strict Zod validation, consistent error format.
- `npm audit --omit=dev` → 0 vulnerabilities in every service.
- Non-root multi-stage containers, secrets only from Secrets Manager, least-privilege task roles, private subnets, chained security groups, NACL-isolated data tier, TLS end to end at the edge and to RDS.
- Structured JSON logs with request ids, health/readiness endpoints, graceful `SIGTERM` shutdown, CloudWatch alarms for latency, 5xx, auth failures, event backlog, unhealthy tasks.

## Repository layout

```
services/                  five Fastify microservices (each with src/, test/, Dockerfile, README)
lambdas/activity-event-processor/   EventBridge consumer (+ local HTTP runner for Docker Compose)
frontend/                  SvelteKit + Lit
docs/                      architecture · network · sequence diagrams, OpenAPI, walkthrough, AWS runbook, trade-offs, screenshots
scripts/                   setup-local.mjs (dev keys) · push-images.sh (build & push to ECR)
docker-compose.yml         full local stack
```
