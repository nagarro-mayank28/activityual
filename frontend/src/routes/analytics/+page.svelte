<script lang="ts">
  import { onMount } from 'svelte';
  import { api, errorMessage } from '$lib/api';
  import { analytics, loadAnalytics } from '$lib/stores/data';
  import { WEEKDAYS, localDate, type Entry } from '$lib/types';

  let entries = $state<Entry[]>([]);
  let error = $state('');
  let loading = $state(true);

  onMount(async () => {
    try {
      const [, res] = await Promise.all([
        loadAnalytics(),
        api<{ entries: Entry[] }>('tracking', `/tracking/entries?from=${localDate(-29)}&to=${localDate()}`),
      ]);
      entries = res.entries;
    } catch (e) {
      error = errorMessage(e);
    } finally {
      loading = false;
    }
  });

  // Completions per day for the last 30 days (from the Tracking Service)
  const last30 = $derived(Array.from({ length: 30 }, (_, i) => localDate(i - 29)));
  const dailyDone = $derived(last30.map((d) => entries.filter((e) => e.date === d && e.status === 'DONE').length));
  const dayLabels = $derived(last30.map((d) => d.slice(5).replace('-', '/')));

  // Consistency per habit (from the Analytics Service, computed by the Lambda)
  const rows = $derived($analytics?.activities ?? []);
  const habitNames = $derived(rows.map((r) => r.activityName));
  const consistency = $derived(rows.map((r) => r.consistencyRate ?? 0));
</script>

<h1>Analytics</h1>
<p class="muted">Streaks and consistency are calculated asynchronously (EventBridge → Lambda → DynamoDB) after every change.</p>

{#if error}<div class="error" role="alert" style="margin-top:16px">{error}</div>{/if}

<section class="panel">
  <h2>Completions — last 30 days</h2>
  {#if loading}<p class="muted">Loading…</p>{:else}
    <progress-chart type="line" labels={dayLabels} values={dailyDone} label="Habits completed per day"></progress-chart>
  {/if}
</section>

<section class="panel">
  <h2>Consistency by habit</h2>
  {#if rows.length === 0}
    <div class="empty">No analytics yet — mark a habit as done or missed on the Today page.</div>
  {:else}
    <progress-chart type="bar" labels={habitNames} values={consistency} max={100} label="Consistency %"></progress-chart>
    <table style="margin-top:16px">
      <thead>
        <tr><th>Habit</th><th>Current streak</th><th>Longest</th><th>Consistency</th><th>Missed (30d)</th><th>Most missed</th><th>Usually done at</th></tr>
      </thead>
      <tbody>
        {#each rows as r (r.activityId)}
          <tr>
            <td><b>{r.activityName}</b></td>
            <td><streak-badge streak={r.currentStreak} best={r.longestStreak}></streak-badge></td>
            <td>{r.longestStreak}</td>
            <td>{r.consistencyRate === null ? '–' : `${r.consistencyRate}%`} <span class="muted">({r.completedDays}/{r.scheduledDays})</span></td>
            <td>{r.missedDays}</td>
            <td>{r.mostMissedWeekday === null ? '–' : WEEKDAYS[r.mostMissedWeekday]}</td>
            <td>{r.bestTime ?? '–'}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
</section>
