# User Walkthrough — end-to-end scenario

**Persona:** Mayank wants to read every evening and start working out three times a week.
The scenario follows the brief: *register → create activities → mark them done / missed → view analytics → open Recommendations → accept a personalised timing suggestion.*

Each step lists what the user does, the API call behind it, and what happens in the system.

![End-to-end sequence](sequence.png)

---

### 1. Register

**UI:** `/signup` → name *Mayank*, email, password → **Create account**. The browser's time zone (`Asia/Kolkata`) is sent automatically.

```http
POST /auth/signup
{ "name": "Mayank", "email": "mayank@example.com", "password": "secret123", "timezone": "Asia/Kolkata" }
→ 201 { "user": { … }, "accessToken": "eyJhbGciOiJSUzI1NiIs…", "tokenType": "Bearer", "expiresAt": "…" }
```

**Behind the scenes:** the **Auth Service** hashes the password with bcrypt, stores the user in the `auth` schema and signs an **RS256 JWT** (`sub`, `email`, `name`, `tz`). The frontend keeps it in the `auth` Svelte store. From now on every request carries `Authorization: Bearer …`, and every service verifies it locally with the public key.

### 2. Create activities

**UI:** `/habits` → *New habit*:

| Name | Category | Frequency | Days | Preferred time |
|---|---|---|---|---|
| Read book | Learning | Daily | — | 07:00 |
| Workout | Fitness | Custom days | Mon · Wed · Fri | 06:30 |

```http
POST /activities
{ "name": "Read book", "category": "LEARNING", "frequency": "DAILY", "preferredTime": "07:00" }
→ 201 { "activity": { "id": "…", "daysOfWeek": [], "archived": false, … } }
```

**Behind the scenes:** the **Activity Service** validates the schedule (WEEKLY needs exactly one day, CUSTOM at least one), rejects duplicate names per user, and stores the habit in the `activity` schema with the `userId` taken from the token — never from the request body.

### 3. Mark activities done / missed

**UI — today:** the dashboard (`/`) lists the habits due today as `<activity-card>` web components with **Done** / **Missed** buttons (and **Undo**).

**UI — earlier days:** Mayank already has these habits, so he fills in the last few days with **Log an earlier day** (it is Sunday, 29 Nov):

| Habit | Date | Status | Time |
|---|---|---|---|
| Read book | Thu 26 Nov | Done | 19:00 |
| Read book | Fri 27 Nov | Done | 19:20 |
| Read book | Sat 28 Nov | Done | 19:10 |
| Workout | Wed 25 Nov | **Missed** | — |
| Workout | Fri 27 Nov | Done | 06:40 |

```http
PUT /tracking/entries
{ "activityId": "<read-book-id>", "date": "2026-11-26", "status": "DONE", "completedTime": "19:00" }
→ 201 { "entry": { "status": "DONE", "completedAt": "2026-11-26T13:30:00.000Z", … }, "changed": true }

PUT /tracking/entries
{ "activityId": "<workout-id>", "date": "2026-11-25", "status": "MISSED" }
→ 201 { "entry": { "status": "MISSED", "completedAt": null, … }, "changed": true }
```

**Behind the scenes:**

1. The **Tracking Service** asks the **Activity Service** for the habit using Mayank's own token (ownership, archived flag, schedule).
2. In **one PostgreSQL transaction** it stores the entry *and* an outbox event `ActivityCompleted` (or `ActivityMissed`).
3. The outbox publisher sends the event to the **EventBridge** bus `activityual-events` (retries with backoff if AWS is unreachable — nothing is lost).
4. The EventBridge rule invokes the **Lambda** `activity-event-processor`, which skips duplicates, stores the day, recomputes streak / consistency / best time for the habit, and writes `ANALYTICS#…` and `RECOMMENDATION#…` items to **DynamoDB**.

Clicking the same button twice changes nothing (idempotent `PUT`). **Undo** removes the entry and publishes `ActivityEntryCleared`.

### 4. View analytics

**UI:** `/analytics` — a Chart.js line chart of completions per day, a bar chart of consistency per habit, and a table with `<streak-badge>` components.

```http
GET /analytics/summary
→ 200 {
  "overall": { "trackedHabits": 2, "averageConsistency": 75, "bestCurrentStreak": 3, "totalCompleted": 4 },
  "activities": [
    { "activityName": "Read book", "currentStreak": 3, "longestStreak": 3, "consistencyRate": 100, "bestTime": "19:10", … },
    { "activityName": "Workout",   "currentStreak": 1, "consistencyRate": 50, "scheduledDays": 2, "completedDays": 1, … }
  ]
}
```

**Behind the scenes:** the **Analytics Service** reads the precomputed items with a single DynamoDB `Query` (`PK = USER#<id>`). Streaks are schedule-aware — Workout's streak survives Saturday and Sunday because it is only scheduled Mon/Wed/Fri — and today (not tracked yet) doesn't break Read book's streak.

### 5. Visit Recommendations

**UI:** `/suggestions` (also the banner at the top of the dashboard):

> 💡 **READ BOOK** — You plan "Read book" for 07:00 but usually finish it around 19:10. Moving it to 19:10 may fit your day better.
> **[ Accept · plan it for 19:10 ]**

```http
GET /recommendations
→ 200 { "recommendations": [
  { "activityName": "Read book", "type": "BEST_TIME", "priority": "medium", "suggestedTime": "19:10", "message": "…" },
  { "activityName": "Read book", "type": "STREAK", "priority": "low", "message": "3-day streak on \"Read book\" — your best ever. Keep going!" }
] }
```

**Behind the scenes:** the Lambda found 3 completion times for *Read book* (19:00, 19:20, 19:10), took the median (19:10), saw it is more than an hour away from the planned 07:00, and produced a `BEST_TIME` suggestion with `suggestedTime`. Other rules: lighter frequency when consistency < 50 % over ≥ 7 scheduled days, a weekday that is missed repeatedly, streak motivation, "add a new habit" at ≥ 90 %.

### 6. Accept the personalised timing recommendation

**UI:** Mayank clicks **Accept · plan it for 19:10** → *"Read book" is now planned for 19:10.* The suggestion disappears, and *Habits* shows the new time.

```http
PATCH /activities/<read-book-id>
{ "preferredTime": "19:10" }
→ 200 { "activity": { "preferredTime": "19:10", … } }
```

**Behind the scenes:** the **Activity Service** updates the habit. The next tracking event carries the new preferred time, so the Lambda no longer produces the timing suggestion.

### 7. Next day

On Monday, *Workout* appears under "Today" again. Mayank ticks it off in the morning and *Read book* at 19:05 → Read book's streak becomes 4 (🔥 4 days · best) and Workout's 2. The suggestion list now congratulates him instead of correcting him.

---

## Try it

- **Locally:** `node scripts/setup-local.mjs && docker compose up --build`, then open <http://localhost:5173>.
- **On AWS:** `https://<cloudfront-domain>` (see `docs/aws-setup.md`).
