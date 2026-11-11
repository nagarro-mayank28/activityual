# Activityual — Cloud-Native Habit Tracking Platform

NAGP 2026 Technology Band II — Case Study 1

Users create habits, mark them done or missed, see streaks and consistency analytics, and get personalised timing recommendations.

## Architecture at a glance

| Layer | Technology |
|---|---|
| Frontend | SvelteKit (Svelte 5 runes) + Lit web components, hosted on Amazon S3 |
| Backend | 5 Node.js / TypeScript / Fastify microservices on Amazon ECS (Fargate), images in Amazon ECR |
| Data | Amazon RDS PostgreSQL (one schema per service) + Amazon DynamoDB (analytics & recommendations) |
| Events | Amazon EventBridge → AWS Lambda |
| Security | VPC with public / app / data subnets, ALB, Security Groups, NACLs, IAM least privilege, Secrets Manager, TLS |
| Observability | Amazon CloudWatch logs, metrics, dashboards, alarms |

## Repository layout

```
services/
  auth-service/            sign-up, login, JWT (RS256) issuance & validation
  activity-service/        habit CRUD
  tracking-service/        done / missed log entries, publishes ActivityCompleted
  analytics-service/       reads precomputed streaks & consistency from DynamoDB
  recommendation-service/  reads personalised suggestions from DynamoDB
lambdas/
  activity-event-processor/ computes analytics + recommendations from events
frontend/                  SvelteKit app + Lit components
docs/                      architecture, event contracts, AWS setup, trade-offs
docker-compose.yml         local development
```

Every service is independently buildable and deployable: its own `package.json`, `Dockerfile`, database schema, ECR repository and ECS service. Services never read each other's tables; they communicate over HTTP (via the ALB) and events (EventBridge).

## Progress

- [x] Auth Service
- [x] Activity Service
- [ ] Tracking Service + EventBridge publishing
- [ ] Lambda event processor + DynamoDB
- [ ] Analytics & Recommendation Services
- [ ] SvelteKit frontend + Lit components
- [ ] AWS deployment (manual, documented in `docs/aws-setup.md`)
- [ ] CloudWatch dashboards & alarms

## Running locally

Requires Node 22 and PostgreSQL (local install, or `docker compose up -d postgres`).

```bash
# Auth Service (port 3001) - generates the JWT key pair
cd services/auth-service && npm install && npm run keys:generate && npm run db:migrate && npm run dev

# Activity Service (port 3002) - copies the PUBLIC key from auth-service
cd services/activity-service && npm install && npm run env:setup && npm run db:migrate && npm run dev
```

Each service's README has its own details.
