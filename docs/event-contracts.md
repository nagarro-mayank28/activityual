# Event Contracts

Events are the asynchronous contract between the Tracking Service (producer) and the analytics Lambda (consumer). They travel over a custom **Amazon EventBridge** bus.

| Property | Value |
|---|---|
| Event bus | `activityual-events` |
| `source` | `activityual.tracking` |
| `detail-type` | `ActivityCompleted` · `ActivityMissed` · `ActivityEntryCleared` |
| Delivery | **At least once** (transactional outbox + retries) |
| Ordering | **Not guaranteed** |

## When each event is published

| User action (Tracking API) | Event |
|---|---|
| Marks a day as DONE (new entry, or MISSED → DONE) | `ActivityCompleted` |
| Marks a day as MISSED (new entry, or DONE → MISSED) | `ActivityMissed` |
| Removes the entry for a day (undo) | `ActivityEntryCleared` |
| Sends the same status again / edits only the note | *nothing* |

## `detail` payload (version 1)

All three event types share one shape:

```json
{
  "eventId": "9b2f0c2e-6a51-4c8e-a6a4-1f0f5d3b7c11",
  "eventType": "ActivityCompleted",
  "version": 1,
  "occurredAt": "2026-11-11T04:00:00.000Z",
  "userId": "0e2653b2-9520-424e-b3d1-a65a8130e6d3",
  "timezone": "Asia/Kolkata",
  "activity": {
    "id": "f28c3df0-4f3a-4afa-884d-5faaa88a0010",
    "name": "Workout",
    "category": "FITNESS",
    "frequency": "CUSTOM",
    "daysOfWeek": [1, 3, 5],
    "preferredTime": "07:30"
  },
  "entry": {
    "id": "5d1c2a77-0e7b-4c1d-9a55-2b8e6f3c9d10",
    "date": "2026-11-11",
    "status": "DONE",
    "completedAt": "2026-11-11T04:00:00.000Z",
    "localTime": "09:30"
  }
}
```

| Field | Notes |
|---|---|
| `eventId` | Unique per event. **Consumers must de-duplicate on it.** |
| `version` | Bumped only on breaking changes; consumers ignore versions they don't know. |
| `occurredAt` | When the change happened. Because ordering isn't guaranteed, consumers keep, per `(activity.id, entry.date)`, only the change with the latest `occurredAt`. |
| `timezone` | The user's IANA zone. `entry.date` and `entry.localTime` are already in this zone. |
| `activity.*` | Snapshot of the habit's schedule at the time of the event, so the consumer can compute consistency (expected days) without calling the Activity Service. `daysOfWeek`: 0 = Sunday … 6 = Saturday, empty for `DAILY`. |
| `entry.status` | For `ActivityEntryCleared`, the status the entry had before it was removed. |
| `entry.completedAt` / `localTime` | Only set when the habit was marked DONE on the day itself (null for back-filled days). Used for "best time" recommendations. |

## Why a transactional outbox

Saving the entry (Postgres) and publishing the event (EventBridge) are two different systems — there is no transaction across both. Publishing directly after the DB write could lose events (crash or network error in between), and publishing before it could announce changes that were then rolled back.

Instead, the entry change and the event are written to the `entries` and `outbox_events` tables **in one database transaction**. A background publisher in the Tracking Service then:

1. claims due events with `FOR UPDATE SKIP LOCKED` and a 30 s lease (safe with several ECS tasks),
2. sends them with `PutEvents` (max 10 per call, per-entry error handling),
3. marks them published, or schedules a retry with exponential backoff (1 s → 5 min).

Result: **no event is ever lost, but one may be delivered twice** — hence the `eventId` de-duplication and `occurredAt` ordering rules above.

The backlog size is reported as the CloudWatch metric `Activityual / OutboxPending` (Embedded Metric Format), which a CloudWatch alarm watches.
