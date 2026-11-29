<script lang="ts">
  import { onMount } from 'svelte';
  import { errorMessage } from '$lib/api';
  import { acceptTimeRecommendation, activities, loadActivities, loadRecommendations, recommendations } from '$lib/stores/data';
  import type { Recommendation } from '$lib/types';

  let error = $state('');
  let notice = $state('');
  let loading = $state(true);
  let busyKey = $state<string | null>(null);
  let filter = $state<'all' | 'high' | 'medium' | 'low'>('all');

  const key = (r: Recommendation) => `${r.activityId}:${r.type}`;
  const preferredTimes = $derived(Object.fromEntries($activities.map((a) => [a.id, a.preferredTime])));

  // A timing suggestion that was already accepted (preferred time == suggested time) is hidden
  // right away; the Lambda drops it for good on the next tracking event.
  const open = $derived(
    $recommendations.filter((r) => !(r.suggestedTime && preferredTimes[r.activityId] === r.suggestedTime)),
  );
  const visible = $derived(filter === 'all' ? open : open.filter((r) => r.priority === filter));

  onMount(async () => {
    try {
      await Promise.all([loadRecommendations(), loadActivities()]);
    } catch (e) {
      error = errorMessage(e);
    } finally {
      loading = false;
    }
  });

  async function accept(r: Recommendation) {
    if (!r.suggestedTime) return;
    busyKey = key(r);
    error = '';
    try {
      await acceptTimeRecommendation(r.activityId, r.suggestedTime);
      notice = `“${r.activityName}” is now planned for ${r.suggestedTime}.`;
    } catch (e) {
      error = errorMessage(e);
    } finally {
      busyKey = null;
    }
  }
</script>

<h1>Suggestions</h1>
<p class="muted">Personalised from your history: better times, lighter schedules, patterns in missed days.</p>

<div class="row" style="margin-top:16px; max-width:260px">
  <label>Show
    <select bind:value={filter}>
      <option value="all">All</option>
      <option value="high">Needs attention</option>
      <option value="medium">Tips</option>
      <option value="low">Wins</option>
    </select>
  </label>
</div>

{#if notice}<div class="notice" role="status">✓ {notice}</div>{/if}
{#if error}<div class="error" role="alert" style="margin-top:16px">{error}</div>{/if}

<section class="panel">
  {#if loading}
    <p class="muted">Loading…</p>
  {:else if visible.length === 0}
    <div class="empty">No suggestions right now. Keep tracking for a few days and they will appear here.</div>
  {:else}
    <div class="stack">
      {#each visible as r (key(r))}
        <recommendation-banner
          priority={r.priority}
          activity={r.activityName}
          message={r.message}
          action-label={r.suggestedTime ? `Accept · plan it for ${r.suggestedTime}` : ''}
          busy={busyKey === key(r)}
          onaccept={() => accept(r)}
        ></recommendation-banner>
      {/each}
    </div>
  {/if}
</section>

<style>
  .notice { margin-top: 16px; background: #f0fdfa; color: #0f766e; border-radius: 8px; padding: 10px 12px; font-size: 14px; }
</style>
