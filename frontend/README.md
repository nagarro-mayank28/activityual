# Activityual Frontend

**SvelteKit (Svelte 5 runes) · Svelte stores · Lit web components · Chart.js** — built as a static site for **Amazon S3**.

## Pages

| Route | What it shows |
|---|---|
| `/login`, `/signup` | Auth forms (JWT kept in the `auth` store, persisted to localStorage) |
| `/` | Today: habits due today with Done / Missed / Undo, top suggestion (with Accept), overall stats, *Log an earlier day* form |
| `/habits` | Create habits (daily / weekly / custom days, preferred time) and archive them |
| `/analytics` | Completions per day (line chart), consistency per habit (bar chart), streak table |
| `/suggestions` | All suggestions, filterable by priority; **Accept** a timing suggestion to update the habit's preferred time |

## State

- **Runes** (`$state`, `$derived`, `$effect`, `$props`) for component state and derived views.
- **Svelte stores** (`src/lib/stores`) for shared state: `auth`, `activities`, `todayEntries`, `analytics` + derived `streaks`, `recommendations`.

## Web components (Lit, `src/lib/components`)

| Element | Purpose |
|---|---|
| `<activity-card>` | A habit with Done/Missed actions; emits `mark` and `clear` events |
| `<streak-badge>` | Current streak, highlights a personal best |
| `<progress-chart>` | Chart.js line/bar chart |
| `<recommendation-banner>` | Priority-coloured suggestion, optionally dismissible |

They are framework-agnostic: shadow DOM styles, properties in, DOM events out.

## Run

```bash
cp .env.example .env
npm install
npm run dev        # http://localhost:5173 (all five services must be running)
npm run check
npm run build      # -> build/ (upload to S3)
```

On AWS: `npm run build:aws` (uses `.env.aws`: relative API URLs, because CloudFront serves the site and forwards `/auth`, `/activities`, `/tracking`, `/analytics`, `/recommendations` to the ALB — same origin, so no CORS and HTTPS everywhere). Page routes (`/habits`, `/suggestions`) deliberately don't overlap with API paths.

## Form handling

Forms are handled client-side (`onsubmit` + the API client) because the app is a static build on S3. SvelteKit *form actions* need a Node server — see `docs/trade-offs.md`.
