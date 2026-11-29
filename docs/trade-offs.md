# Design Decisions & Trade-offs

| # | Decision | Why | Trade-off / alternative |
|---|---|---|---|
| 1 | **Monorepo, fully independent services** (own `package.json`, lockfile, Dockerfile, schema, ECR repo, ECS service; no shared code package) | One zip, easy review, but every service builds and deploys on its own | Small duplication (JWT verifier, error format) is intentional: a shared library would couple release cycles |
| 2 | **One RDS instance, one schema per service** (`auth`, `activity`, `tracking`) | Database-per-service ownership at free-tier cost; no cross-schema queries or foreign keys | One instance is a shared failure/scaling domain; split into separate instances when load requires it |
| 3 | **RS256 JWT**, private key only in Auth; others verify locally with the public key (JWKS endpoint also served) | No per-request call to Auth; a compromised downstream service cannot mint tokens | Tokens can't be revoked before expiry (1 h). Refresh tokens / a deny-list would be the next step |
| 4 | `userId` and **time zone** come only from the token (`sub`, `tz`) | Nothing user-controlled decides ownership; "today" is the user's local day | A time-zone change takes effect at the next login |
| 5 | **Ownership returns 404, not 403** | Doesn't reveal which ids exist | Slightly less explicit for clients |
| 6 | **Soft delete** (archive) for habits | Streaks and history stay correct | Archived rows stay in the table |
| 7 | Tracking checks the activity by **calling the Activity Service with the user's own token** | No internal super-user credentials; Activity Service stays the owner of that rule | Synchronous dependency: if Activity is down, tracking returns 503 (nothing half-saved). A local read-model of activities fed by events would remove it |
| 8 | **Transactional outbox** → EventBridge | DB change and event can't diverge; no lost events | At-least-once delivery → consumer must be idempotent (it is: `eventId` markers + `occurredAt` ordering) |
| 9 | **Self-contained events** (schedule + time zone inside) | Lambda never calls back into services | Larger events; schedule snapshot is "as of the event" |
| 10 | **Lambda recomputes from the day history** instead of incrementing counters | Correct with duplicates, out-of-order events and edits/undo | More reads per event (bounded: one habit's days) |
| 11 | **DynamoDB single table**, keyed by `USER#<id>` | Every read is one `Query`; ownership enforced by the key | Ad-hoc analytics queries are harder than in SQL |
| 12 | Analytics/Recommendation are **read-only services** over the Lambda's output (CQRS-style) | Fast reads, scale independently from writes | Eventual consistency: insights appear ~1–2 s after a change (UI refreshes after a delay). Streaks are re-checked at read time so an idle user's streak doesn't stay "alive" |
| 13 | **Frontend as a static SvelteKit build on S3** with client-side form handling | Matches "Frontend hosting on S3"; no server to run | SvelteKit **form actions** need a Node server, which S3 can't run. Alternative: `adapter-node` on ECS behind the ALB (form actions + SSR), S3/CloudFront only for assets |
| 14 | **Lit** for the four reusable widgets | Framework-agnostic, shadow-DOM-scoped styles, tiny runtime | Two component models in one app |
| 15 | **One NAT gateway (in 1 AZ)** for outbound traffic from private subnets; S3 gateway endpoint | Simple, cheap enough for a demo (~$1.5/day) | Single-AZ egress is a failure point; production: NAT per AZ, or interface VPC endpoints (ECR, logs, secrets, events) and no NAT at all |
| 16 | Queue-depth metric via **CloudWatch Embedded Metric Format** | No `PutMetricData` calls or extra IAM permission | Metric granularity = publish interval (60 s) |
| 17 | Dependency security: **zod 4**, `deepmerge-ts` override for the Prisma CLI | `npm audit --omit=dev` = 0 vulnerabilities in every service | Override must be re-checked when Prisma is upgraded |
| 18 | **CloudFront in front of both S3 and the ALB** *(designed, not deployed: the deployed site uses the S3 website endpoint + ALB over HTTP with CORS; switching is a config change, see aws-setup section 8)* | HTTPS with the default certificate (no domain needed), one origin for site + API → no CORS | API paths and page routes must not overlap (pages use `/habits`, `/suggestions`) |
| 19 | **RDS TLS** with `sslmode=require` | Encryption in transit to the database (RDS PG 16 enforces it) | Certificate chain not verified (`sslaccept=accept_invalid_certs`); production: ship the RDS CA bundle and verify |
| 20 | **Back-fill up to 30 days, with an optional completion time**, also before the habit was created | Users start tracking habits they already have; times feed the "best time" suggestion | Users could log fake history — acceptable for a personal tracker |
| 21 | **Docker Compose mirrors AWS** (DynamoDB Local, the Lambda handler behind `POST /events` instead of EventBridge) | The whole system, including the async pipeline, runs with one command | The local runner has no retries/DLQ; EventBridge behaviour is covered by the outbox tests and the AWS deployment |

## Known gaps / next steps

- CI/CD pipeline (GitHub Actions → ECR → ECS) instead of `scripts/push-images.sh` + manual service updates.
- Refresh tokens and logout-everywhere.
- Reminders at the preferred time (EventBridge Scheduler → notification service).
- Nightly job to recompute streaks for idle users (today handled at read time).
- Integration tests against a real Postgres / DynamoDB Local; contract tests for the event schema.
