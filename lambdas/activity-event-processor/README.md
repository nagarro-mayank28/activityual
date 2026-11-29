# activity-event-processor (AWS Lambda)

Consumes tracking events from EventBridge and maintains, in DynamoDB, each habit's **streaks, consistency and recommendations**. The Analytics and Recommendation services only read what this Lambda writes.

```
Tracking Service ──PutEvents──▶ EventBridge bus "activityual-events"
                                   │ rule: source = activityual.tracking
                                   ▼
                         Lambda activity-event-processor ──▶ DynamoDB "activityual-analytics"
                                                                 ▲            ▲
                                              Analytics Service ─┘            └─ Recommendation Service
```

## What it does per event

1. **Idempotency** – skips an `eventId` it has already processed (marker item with a 7-day TTL).
2. **Ordering** – stores the day's status with a conditional write (`occurredAt` must be newer), so a late, older event can't overwrite a newer one.
3. **Recompute** – loads that habit's day history and computes, schedule-aware and in the user's time zone:
   - current / longest streak (today doesn't break a streak until it's tracked),
   - consistency % over the last 30 days, missed days, most-missed weekday,
   - median completion time ("best time").
4. **Recommendations** – lighter frequency when consistency < 50 %, a weekday that keeps being missed, a better time when the user finishes ≥ 1 h away from the planned time, streak motivation, "add a new habit" at ≥ 90 %.
5. Writes `ANALYTICS#<activityId>` and `RECOMMENDATION#<activityId>` items, then marks the event processed.

A thrown error makes Lambda retry the event; after retries it goes to the DLQ.

The logic in `src/compute.ts` is pure and unit tested (`npm test`).

## DynamoDB single-table design

| PK | SK | Item |
|---|---|---|
| `USER#<userId>` | `ACTIVITY#<activityId>#DAY#<date>` | one tracked day |
| `USER#<userId>` | `ANALYTICS#<activityId>` | streak / consistency |
| `USER#<userId>` | `RECOMMENDATION#<activityId>` | suggestions |
| `EVENT#<eventId>` | `EVENT` | processed marker (`expiresAt` TTL) |

## Build

```bash
sudo apt install -y zip     # once
npm install
npm test
npm run package             # -> dist/function.zip (bundled with esbuild; AWS SDK v3 comes from the Node 22 runtime)
```

## Deploy (AWS console, ap-south-1)

1. **DynamoDB** → Create table `activityual-analytics`, partition key `PK` (String), sort key `SK` (String), capacity **On-demand**. Then *Additional settings → Time to Live* → attribute `expiresAt`.
2. **Lambda** → Create function `activity-event-processor`, runtime **Node.js 22.x**.
   - Code → Upload from → `.zip` → `dist/function.zip`. Runtime settings → handler `index.handler`.
   - Configuration → Environment variables → `TABLE_NAME = activityual-analytics`.
   - Configuration → General → timeout **10 s**.
   - Configuration → Permissions → role → *Add permissions → Create inline policy* (JSON):
     ```json
     {
       "Version": "2012-10-17",
       "Statement": [{
         "Effect": "Allow",
         "Action": ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query"],
         "Resource": "arn:aws:dynamodb:ap-south-1:<ACCOUNT_ID>:table/activityual-analytics"
       }]
     }
     ```
3. **SQS** → Create queue `activityual-events-dlq` (Standard) – dead-letter queue for events that keep failing.
4. **EventBridge** → Event buses → Create `activityual-events`. Then Rules → Create rule on that bus:
   - Event pattern:
     ```json
     { "source": ["activityual.tracking"], "detail-type": ["ActivityCompleted", "ActivityMissed", "ActivityEntryCleared"] }
     ```
   - Target: Lambda `activity-event-processor`; *Additional settings → Dead-letter queue* → `activityual-events-dlq`.
5. Test: Lambda → Test tab, paste an event from `docs/event-contracts.md` wrapped as `{ "id": "test", "detail-type": "ActivityCompleted", "source": "activityual.tracking", "detail": { ... } }`, then check the items in DynamoDB → Explore items.
