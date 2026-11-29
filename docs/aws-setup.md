# Cloud Deployment — AWS (manual, AWS Console)

Region **`ap-south-1` (Mumbai)** · account `723259098780`. Every resource was created by hand in the AWS Console, as the brief requires (no Terraform / CDK / CloudFormation). Screenshots of each step are in [`docs/screenshots/`](screenshots/).

> **Deployment status.** Everything below is deployed except **CloudFront** (section 8). The frontend is served from the S3 static website endpoint and calls the ALB directly over HTTP, with CORS allowing only the S3 website origin. The CloudFront/HTTPS setup is designed and documented but **not deployed** because of time; see [trade-offs](trade-offs.md).
>
> - App: http://activityual-frontend-723259098780.s3-website.ap-south-1.amazonaws.com
> - API (ALB): http://activityual-alb-2071471883.ap-south-1.elb.amazonaws.com

![Network architecture](network.png)

| Layer | AWS service | Name |
|---|---|---|
| Edge / TLS | CloudFront | *designed, not deployed*: `activityual` distribution (HTTPS, routes site vs API) |
| Frontend | S3 static website | `activityual-frontend-723259098780` |
| Network | VPC, subnets, IGW, NAT, route tables, SGs, NACLs | `activityual` |
| Load balancing | Application Load Balancer | `activityual-alb` |
| Containers | ECR (5 repos) · ECS Fargate cluster (5 services) | `activityual/*` · `activityual` |
| Relational data | RDS PostgreSQL 16 | `activityual-db` |
| Events | EventBridge bus + rule · SQS DLQ | `activityual-events` · `activityual-events-dlq` |
| Serverless | Lambda | `activity-event-processor` |
| NoSQL | DynamoDB | `activityual-analytics` |
| Secrets | Secrets Manager | `activityual/app` |
| Identity | IAM roles (least privilege) | see §9 |
| Observability | CloudWatch Logs, metrics, alarms, dashboard | `activityual` |

---

## 1. VPC and subnets

VPC → **Create VPC → VPC and more**

| Setting | Value |
|---|---|
| Name tag | `activityual` |
| IPv4 CIDR | `10.0.0.0/16` |
| AZs | 2 (`ap-south-1a`, `ap-south-1b`) |
| Public subnets | 2 → `10.0.0.0/20`, `10.0.16.0/20` (ALB, NAT) |
| Private subnets | 4 → app tier `10.0.128.0/20`, `10.0.144.0/20` · data tier `10.0.160.0/20`, `10.0.176.0/20` |
| NAT gateways | In 1 AZ |
| VPC endpoints | S3 Gateway |

Result: Internet Gateway; public route table `0.0.0.0/0 → IGW`; private route tables `0.0.0.0/0 → NAT`. Rename the subnets to `public-a/b`, `app-a/b`, `data-a/b`.

**Data-tier isolation:** edit the route tables of `data-a`/`data-b` and remove the `0.0.0.0/0 → NAT` route — the database tier has no internet path at all.

### NACLs

Create NACL `activityual-data-nacl`, associate `data-a`, `data-b`:

| Rule | Direction | Protocol / port | Source / destination | Action |
|---|---|---|---|---|
| 100 | Inbound | TCP 5432 | `10.0.128.0/20` | Allow |
| 110 | Inbound | TCP 5432 | `10.0.144.0/20` | Allow |
| 100 | Outbound | TCP 1024–65535 | `10.0.128.0/19` | Allow |
| * | both | all | all | Deny |

### Security groups (chained — each tier only accepts the tier in front of it)

| SG | Inbound | Source |
|---|---|---|
| `alb-sg` | HTTP 80 | `0.0.0.0/0` (CloudFront + the tracking service's call via NAT) |
| `app-sg` | TCP 3001–3005 | `alb-sg` |
| `db-sg` | PostgreSQL 5432 | `app-sg` |

Hardening option: replace `0.0.0.0/0` on `alb-sg` with the managed prefix list `com.amazonaws.global.cloudfront.origin-facing` plus the NAT gateway's Elastic IP.

## 2. RDS PostgreSQL

1. RDS → Subnet groups → **Create** `activityual-db-subnets` with `data-a`, `data-b`.
2. RDS → **Create database**: Standard create · PostgreSQL 16 · **Free tier** · identifier `activityual-db` · master user `activityual` · `db.t4g.micro` · 20 GB gp3 · VPC `activityual` · subnet group above · **Public access: No** · SG `db-sg` · Additional configuration → initial DB name `activityual` · backups 1 day · encryption on.

RDS for PostgreSQL 16 enforces TLS (`rds.force_ssl=1`), so connection strings use `sslmode=require`. Each service creates and migrates its own schema (`auth`, `activity`, `tracking`) on start (`prisma migrate deploy`).

## 3. Secrets Manager

Secrets Manager → **Store a new secret** → *Other type of secret* → name `activityual/app`, key/value pairs:

| Key | Value |
|---|---|
| `AUTH_DATABASE_URL` | `postgresql://activityual:<pw>@<rds-endpoint>:5432/activityual?schema=auth&sslmode=require&sslaccept=accept_invalid_certs` |
| `ACTIVITY_DATABASE_URL` | same with `schema=activity` |
| `TRACKING_DATABASE_URL` | same with `schema=tracking` |
| `JWT_PRIVATE_KEY` | from `services/auth-service/.env` after `npm run keys:generate` (single line with `\n`) |
| `JWT_PUBLIC_KEY` | same file |

Task definitions reference single keys (`<secret-arn>:JWT_PUBLIC_KEY::`), so each container receives only what it needs — only the auth container ever gets the private key.

## 4. ECR — container images

Create 5 private repositories (*Scan on push* on): `activityual/auth-service`, `activityual/activity-service`, `activityual/tracking-service`, `activityual/analytics-service`, `activityual/recommendation-service`.

```bash
aws configure                                   # region ap-south-1
AWS_ACCOUNT_ID=723259098780 ./scripts/push-images.sh
```

The script logs Docker into ECR, builds every service's multi-stage, non-root image and pushes `:<git sha>` and `:latest`.

## 5. Event pipeline (EventBridge → Lambda → DynamoDB)

Details: [`lambdas/activity-event-processor/README.md`](../lambdas/activity-event-processor/README.md).

1. **DynamoDB** → Create table `activityual-analytics`, partition key `PK` (String), sort key `SK` (String), on-demand. *Additional settings → TTL* → `expiresAt`.
2. **SQS** → Create queue `activityual-events-dlq` (Standard).
3. **Lambda** → Create function `activity-event-processor`, Node.js 22.x. Upload `dist/function.zip` (`npm run package`), handler `index.handler`, env `TABLE_NAME=activityual-analytics`, timeout 10 s. Role: basic execution + inline policy `dynamodb:GetItem/PutItem/Query` on the table.
4. **EventBridge** → Event buses → Create `activityual-events`. Rules → Create `tracking-to-processor` on that bus, pattern
   ```json
   { "source": ["activityual.tracking"], "detail-type": ["ActivityCompleted", "ActivityMissed", "ActivityEntryCleared"] }
   ```
   Target: the Lambda; retry policy 24 h / 185 attempts; dead-letter queue `activityual-events-dlq`.

## 6. Application Load Balancer

1. EC2 → Target groups → create 5, each *IP addresses*, HTTP, VPC `activityual`, health check path **`/health`**:

   | Target group | Port |
   |---|---|
   | `tg-auth` | 3001 |
   | `tg-activity` | 3002 |
   | `tg-tracking` | 3003 |
   | `tg-analytics` | 3004 |
   | `tg-recommendation` | 3005 |

   (no targets yet — ECS registers the tasks.)
2. Load balancers → **Create ALB** `activityual-alb`: internet-facing, IPv4, VPC `activityual`, subnets `public-a`, `public-b`, SG `alb-sg`. Listener HTTP:80, default action → fixed response 404.
3. Listener → **Rules** (path-based routing):

   | Priority | Path | Forward to |
   |---|---|---|
   | 10 | `/auth/*` | `tg-auth` |
   | 20 | `/activities`, `/activities/*` | `tg-activity` |
   | 30 | `/tracking/*` | `tg-tracking` |
   | 40 | `/analytics/*` | `tg-analytics` |
   | 50 | `/recommendations`, `/recommendations/*` | `tg-recommendation` |

## 7. ECS Fargate

### IAM roles

| Role | Trusted by | Permissions |
|---|---|---|
| `ecsTaskExecutionRole` | `ecs-tasks.amazonaws.com` | `AmazonECSTaskExecutionRolePolicy` (pull from ECR, write logs) + inline `secretsmanager:GetSecretValue` on `activityual/app*` |
| `activityual-tracking-task-role` | `ecs-tasks.amazonaws.com` | inline `events:PutEvents` on `arn:aws:events:ap-south-1:723259098780:event-bus/activityual-events` |
| `activityual-readmodel-task-role` | `ecs-tasks.amazonaws.com` | inline `dynamodb:GetItem`, `dynamodb:Query` on `arn:aws:dynamodb:ap-south-1:723259098780:table/activityual-analytics` |

The execution role is what ECS uses to *start* the task; the task role is what the *code* may call. Auth and activity need no task role.

### Cluster

ECS → Clusters → **Create** `activityual`, infrastructure **AWS Fargate** only. (Optional: Container Insights.)

### Task definitions (one per service)

ECS → Task definitions → **Create new** (Fargate, Linux/X86_64, 0.25 vCPU, 0.5 GB, execution role `ecsTaskExecutionRole`). Container: image `723259098780.dkr.ecr.ap-south-1.amazonaws.com/activityual/<service>:latest`, port mapping below, log collection on (log group `/ecs/<family>`).

| Family | Port | Task role | Environment variables | Secrets (`valueFrom` = `<secret-arn>:<KEY>::`) |
|---|---|---|---|---|
| `activityual-auth` | 3001 | — | `NODE_ENV=production` | `DATABASE_URL` ← `AUTH_DATABASE_URL`, `JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY` |
| `activityual-activity` | 3002 | — | `NODE_ENV=production` | `DATABASE_URL` ← `ACTIVITY_DATABASE_URL`, `JWT_PUBLIC_KEY` |
| `activityual-tracking` | 3003 | tracking role | `NODE_ENV=production`, `EVENT_BUS_MODE=eventbridge`, `EVENT_BUS_NAME=activityual-events`, `AWS_REGION=ap-south-1`, `ACTIVITY_SERVICE_URL=http://<alb-dns>`, `EMIT_METRICS=true` | `DATABASE_URL` ← `TRACKING_DATABASE_URL`, `JWT_PUBLIC_KEY` |
| `activityual-analytics` | 3004 | read-model role | `NODE_ENV=production`, `AWS_REGION=ap-south-1`, `DYNAMODB_TABLE=activityual-analytics` | `JWT_PUBLIC_KEY` |
| `activityual-recommendation` | 3005 | read-model role | same as analytics | `JWT_PUBLIC_KEY` |

### Services

Cluster `activityual` → Services → **Create** (one per task definition): launch type Fargate · desired tasks 1 · *Deployment failure detection*: circuit breaker + rollback · Networking: VPC `activityual`, subnets **`app-a`, `app-b`**, SG `app-sg`, **public IP off** · Load balancing: ALB `activityual-alb`, existing listener 80, existing target group (`tg-<service>`), health check grace period 60 s.

Check: every target group shows the task as **healthy**; `http://<alb-dns>/auth/.well-known/jwks.json` returns the public key.

## 8. Frontend — S3 (deployed) + CloudFront/HTTPS (designed, not deployed)

### S3

1. Create bucket `activityual-frontend-723259098780`; untick *Block all public access*.
2. Properties → **Static website hosting**: index `index.html`, error `index.html` (SPA fallback).
3. Permissions → bucket policy:
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [{ "Effect": "Allow", "Principal": "*", "Action": "s3:GetObject",
       "Resource": "arn:aws:s3:::activityual-frontend-723259098780/*" }]
   }
   ```
4. Build and upload. `frontend/.env.aws` sets `VITE_API_BASE_URL` to the ALB, and every ECS task definition sets `CORS_ORIGINS` to the S3 website origin:
   ```bash
   cd frontend && npm run build:aws
   aws s3 sync build/ s3://activityual-frontend-723259098780 --delete
   ```

### CloudFront (one HTTPS origin for site + API — no CORS needed) — *designed, not deployed*

To switch over: create the distribution below, set `VITE_API_BASE_URL=/` in `frontend/.env.aws`, rebuild and sync, and set `CORS_ORIGINS` to the CloudFront URL (or drop it, since calls become same-origin).

CloudFront → **Create distribution**:

- **Origin 1:** S3 *website endpoint* `activityual-frontend-723259098780.s3-website.ap-south-1.amazonaws.com` (HTTP only).
- **Default behaviour** → origin 1, *Redirect HTTP to HTTPS*, cache policy `CachingOptimized`.
- **Origin 2:** the ALB DNS name, protocol HTTP only.
- **Behaviours** for `/auth/*`, `/activities*`, `/tracking/*`, `/analytics/*`, `/recommendations*` → origin 2: *Redirect HTTP to HTTPS*, allowed methods **GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE**, cache policy **`CachingDisabled`**, origin request policy **`AllViewerExceptHostHeader`** (forwards the `Authorization` header).
- Default root object `index.html`.

Frontend page routes (`/`, `/habits`, `/analytics`, `/suggestions`, `/login`, `/signup`) never overlap with the API paths, so a page refresh is always served by S3. The app is used at `https://<distribution>.cloudfront.net`; TLS terminates at CloudFront, and the DB connection is TLS as well.

## 9. CloudWatch

- **Logs:** `/ecs/activityual-*` (one per service, JSON) and `/aws/lambda/activity-event-processor`; retention 14 days. Logs Insights example:
  ```
  fields @timestamp, msg, email | filter msg = "failed login attempt" | stats count() by bin(5m)
  ```
- **Metric filter** on `/ecs/activityual-auth`: pattern `{ $.msg = "failed login attempt" }` → metric `Activityual / AuthFailures`, value 1.
- **Custom metrics** (Embedded Metric Format, no extra IAM): `Activityual / OutboxPending`, `EventsPublished`, `EventPublishFailures` (dimension `Service=tracking-service`).
- **SNS** topic `activityual-alarms` with an e-mail subscription.
- **Alarms** → SNS:

  | Alarm | Metric | Condition |
  |---|---|---|
  | `high-latency` | ALB `TargetResponseTime` (p95) | > 1 s for 5 min |
  | `api-5xx` | ALB `HTTPCode_Target_5XX_Count` | > 5 in 5 min |
  | `auth-failures` | `Activityual/AuthFailures` | > 20 in 5 min |
  | `event-queue-depth` | `Activityual/OutboxPending` | > 50 for 10 min |
  | `events-dlq` | SQS `ApproximateNumberOfMessagesVisible` (DLQ) | > 0 |
  | `service-unhealthy` | ALB `UnHealthyHostCount` per target group | > 0 for 2 min (task crash / restart) |
  | `lambda-errors` | Lambda `Errors` | > 0 in 5 min |

- **Dashboard** `activityual`: request count + latency, 5xx, healthy hosts per service, Lambda invocations/errors/duration, OutboxPending, DLQ depth, auth failures.

## 10. Verification (end to end)

1. Open the S3 website URL (`http://activityual-frontend-723259098780.s3-website.ap-south-1.amazonaws.com`) → sign up → create a habit.
2. Mark it **Done** → tracking log: `entry created`, `events published`.
3. Lambda log: `event processed` with `currentStreak`, `consistencyRate`.
4. DynamoDB → Explore items: `ANALYTICS#…`, `RECOMMENDATION#…`.
5. Analytics and Suggestions pages show the results; accept a timing suggestion → the habit's preferred time changes.

## 11. Screenshot checklist (`docs/screenshots/`)

`01-vpc-resource-map` · `02-subnets` · `03-route-tables` · `04-security-groups` · `05-nacl` · `06-rds` · `07-secrets` · `08-ecr-repos` · `09-ecs-cluster-services` · `10-task-definition` · `11-alb-listener-rules` · `12-target-groups-healthy` · `13-eventbridge-rule` · `14-lambda-config` · `15-dynamodb-items` · `16-s3-website` · `17-cloudfront-behaviours` · `18-cloudwatch-logs` · `19-cloudwatch-alarms` · `20-cloudwatch-dashboard` · `21-iam-roles` · `22-app-dashboard` · `23-app-analytics` · `24-app-suggestions`

## 12. Cost control & teardown

Budget alert at $20. After the demo: ECS services → desired 0 · delete ALB · delete NAT gateway and release its Elastic IP · stop/delete RDS · disable the CloudFront distribution. DynamoDB on-demand, Lambda, EventBridge, SQS and S3 cost close to nothing when idle.
