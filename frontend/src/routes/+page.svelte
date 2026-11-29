<script lang="ts">
  import { onMount } from 'svelte';
  import { errorMessage } from '$lib/api';
  import { auth } from '$lib/stores/auth';
  import {
    acceptTimeRecommendation, activities, analytics, clearToday, loadActivities, loadAnalytics, loadRecommendations,
    loadToday, logEntry, markToday, recommendations, refreshInsightsSoon, streaks, todayEntries,
  } from '$lib/stores/data';
  import { isDueToday, localDate, scheduleLabel, type Activity, type EntryStatus } from '$lib/types';

  let loading = $state(true);
  let error = $state('');
  let busyId = $state<string | null>(null);
  let dismissed = $state<string[]>([]);

  // Runes: derived views over the stores
  const due = $derived($activities.filter(isDueToday));
  const notDue = $derived($activities.filter((a) => !isDueToday(a)));
  const doneCount = $derived(due.filter((a) => $todayEntries[a.id]?.status === 'DONE').length);
  const best = $derived(Object.fromEntries(($analytics?.activities ?? []).map((a) => [a.activityId, a.longestStreak])));
  const preferredTimes = $derived(Object.fromEntries($activities.map((a) => [a.id, a.preferredTime])));
  const topTip = $derived(
    $recommendations.find(
      (r) => !dismissed.includes(r.message) && !(r.suggestedTime && preferredTimes[r.activityId] === r.suggestedTime),
    ),
  );
  let tipBusy = $state(false);

  async function acceptTip() {
    if (!topTip?.suggestedTime) return;
    tipBusy = true;
    try {
      await acceptTimeRecommendation(topTip.activityId, topTip.suggestedTime);
    } catch (e) {
      error = errorMessage(e);
    } finally {
      tipBusy = false;
    }
  }

  // "Log an earlier day" form (back-fill up to 30 days, optionally with the time it was done)
  let pastActivityId = $state('');
  let pastDate = $state(localDate(-1));
  let pastStatus = $state<EntryStatus>('DONE');
  let pastTime = $state('');
  let pastSaving = $state(false);
  let pastNotice = $state('');

  async function logPast(event: SubmitEvent) {
    event.preventDefault();
    pastSaving = true;
    error = '';
    pastNotice = '';
    try {
      await logEntry(pastActivityId, pastDate, pastStatus, pastTime || undefined);
      const name = $activities.find((a) => a.id === pastActivityId)?.name;
      pastNotice = `Logged “${name}” as ${pastStatus === 'DONE' ? 'done' : 'missed'} on ${pastDate}${pastTime && pastStatus === 'DONE' ? ` at ${pastTime}` : ''}.`;
      refreshInsightsSoon();
    } catch (e) {
      error = errorMessage(e);
    } finally {
      pastSaving = false;
    }
  }
  const greeting = $derived(new Date().getHours() < 12 ? 'Good morning' : new Date().getHours() < 17 ? 'Good afternoon' : 'Good evening');

  onMount(async () => {
    try {
      await Promise.all([loadActivities(), loadToday()]);
    } catch (e) {
      error = errorMessage(e);
    } finally {
      loading = false;
    }
    // Insights come from the async pipeline - don't block the page on them
    loadAnalytics().catch(() => {});
    loadRecommendations().catch(() => {});
  });

  async function act(activity: Activity, run: () => Promise<void>) {
    busyId = activity.id;
    error = '';
    try {
      await run();
      refreshInsightsSoon();
    } catch (e) {
      error = errorMessage(e);
    } finally {
      busyId = null;
    }
  }

  const onMark = (activity: Activity) => (event: Event) =>
    act(activity, () => markToday(activity.id, (event as CustomEvent<{ status: EntryStatus }>).detail.status));
  const onClear = (activity: Activity) => () => {
    const entry = $todayEntries[activity.id];
    if (entry) void act(activity, () => clearToday(entry));
  };
</script>

<h1>{greeting}, {$auth?.user.name.split(' ')[0]}</h1>
<p class="muted">
  {new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
  {#if due.length}· {doneCount} of {due.length} habits done today{/if}
</p>

{#if topTip}
  <div style="margin-top:16px">
    <recommendation-banner priority={topTip.priority} activity={topTip.activityName} message={topTip.message}
      action-label={topTip.suggestedTime ? `Accept · plan it for ${topTip.suggestedTime}` : ''} busy={tipBusy}
      onaccept={acceptTip} dismissible={true}
      ondismiss={() => topTip && (dismissed = [...dismissed, topTip.message])}></recommendation-banner>
  </div>
{/if}

{#if $analytics}
  <div class="grid-stats">
    <div class="stat"><b>{$analytics.overall.bestCurrentStreak}🔥</b><span>Best current streak</span></div>
    <div class="stat"><b>{$analytics.overall.averageConsistency ?? '–'}%</b><span>Avg. consistency (30 days)</span></div>
    <div class="stat"><b>{$analytics.overall.totalCompleted}</b><span>Completions</span></div>
  </div>
{/if}

{#if error}<div class="error" role="alert" style="margin-top:16px">{error}</div>{/if}

<section class="panel">
  <h2>Today</h2>
  {#if loading}
    <p class="muted">Loading…</p>
  {:else if $activities.length === 0}
    <div class="empty">No habits yet. <a href="/habits">Create your first one</a> — e.g. “Drink water” or “Read 10 pages”.</div>
  {:else}
    <div class="stack">
      {#each due as activity (activity.id)}
        <activity-card
          name={activity.name}
          category={activity.category}
          schedule={scheduleLabel(activity)}
          preferred-time={activity.preferredTime ?? ''}
          status={$todayEntries[activity.id]?.status ?? ''}
          streak={$streaks[activity.id] ?? 0}
          best={best[activity.id] ?? 0}
          due={true}
          busy={busyId === activity.id}
          onmark={onMark(activity)}
          onclear={onClear(activity)}
        ></activity-card>
      {:else}
        <p class="muted">Nothing scheduled for today. Enjoy the rest day!</p>
      {/each}
    </div>
  {/if}
</section>

{#if notDue.length}
  <section class="panel">
    <h2>Not scheduled today</h2>
    <div class="stack">
      {#each notDue as activity (activity.id)}
        <activity-card name={activity.name} category={activity.category} schedule={scheduleLabel(activity)}
          preferred-time={activity.preferredTime ?? ''} status="" streak={$streaks[activity.id] ?? 0}
          best={best[activity.id] ?? 0} due={false}></activity-card>
      {/each}
    </div>
  </section>
{/if}

{#if $activities.length}
  <section class="panel">
    <h2>Log an earlier day</h2>
    <p class="muted" style="margin-top:-6px">Forgot to tick something off? Log any of the last 30 days — add the time to improve timing suggestions.</p>
    <form class="row" onsubmit={logPast}>
      <label>Habit
        <select bind:value={pastActivityId} required>
          <option value="" disabled>Choose…</option>
          {#each $activities as a (a.id)}<option value={a.id}>{a.name}</option>{/each}
        </select>
      </label>
      <label>Date <input type="date" bind:value={pastDate} min={localDate(-30)} max={localDate()} required /></label>
      <label>Status
        <select bind:value={pastStatus}>
          <option value="DONE">Done</option>
          <option value="MISSED">Missed</option>
        </select>
      </label>
      {#if pastStatus === 'DONE'}
        <label>Time (optional) <input type="time" bind:value={pastTime} /></label>
      {/if}
      <div style="flex:0 0 auto"><button class="btn" type="submit" disabled={pastSaving}>{pastSaving ? 'Saving…' : 'Log'}</button></div>
    </form>
    {#if pastNotice}<p class="muted" role="status">✓ {pastNotice}</p>{/if}
  </section>
{/if}
