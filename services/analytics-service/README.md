# Analytics Service

Read-only API over the results the `activity-event-processor` Lambda writes to DynamoDB (table `activityual-analytics`, items under `PK = USER#<userId>`).

**Stack:** Node 22 · TypeScript · Fastify 5 · AWS SDK v3 (DynamoDB DocumentClient) · jose · Zod

## API

All routes need `Authorization: Bearer <token>`.

| Method + path | Description |
|---|---|
| `GET /analytics/summary` | Every tracked habit (streak, consistency, best time) + overall numbers |
| `GET /analytics/activities/:id` | One habit's analytics (404 until it has been tracked once) |
| `GET /health`, `/health/ready` | Liveness / readiness (DynamoDB read) |

## Design decisions

- **CQRS-style read model**: writes happen asynchronously in the Lambda; this service only reads, with a single DynamoDB `Query` per request — fast and independently scalable.
- **Ownership by key design**: the partition key is the user id from the verified JWT, so a user can only ever read their own items.
- **Fresh streaks at read time**: if a scheduled day passed since the last completion (no event arrived to recompute), the current streak is reported as 0.
- **Least privilege**: the ECS task role needs only `dynamodb:GetItem` and `dynamodb:Query` on the table.

## Run locally

```bash
npm install
npm run env:setup     # copies the auth public key into .env
# add AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY of the local-dev IAM user to .env (see docs/aws-setup.md)
npm test
npm run dev           # http://localhost:3004
```
