<script lang="ts">
  import { onMount } from 'svelte';
  import { errorMessage } from '$lib/api';
  import { activities, archiveActivity, createActivity, loadActivities } from '$lib/stores/data';
  import { CATEGORIES, WEEKDAYS, scheduleLabel, type Category, type Frequency } from '$lib/types';

  let name = $state('');
  let category = $state<Category>('HEALTH');
  let frequency = $state<Frequency>('DAILY');
  let days = $state<number[]>([]);
  let preferredTime = $state('');
  let notes = $state('');
  let error = $state('');
  let saving = $state(false);

  const needsDays = $derived(frequency !== 'DAILY');
  const daysHint = $derived(frequency === 'WEEKLY' ? 'Pick exactly one day' : 'Pick one or more days');

  onMount(() => loadActivities().catch((e) => (error = errorMessage(e))));

  function toggleDay(day: number) {
    if (frequency === 'WEEKLY') days = [day];
    else days = days.includes(day) ? days.filter((d) => d !== day) : [...days, day];
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    error = '';
    saving = true;
    try {
      await createActivity({
        name,
        category,
        frequency,
        daysOfWeek: needsDays ? days : [],
        preferredTime: preferredTime || null,
        notes: notes || null,
      });
      name = '';
      notes = '';
      preferredTime = '';
      days = [];
    } catch (e) {
      error = errorMessage(e);
    } finally {
      saving = false;
    }
  }

  async function archive(id: string, label: string) {
    if (!confirm(`Archive "${label}"? Its history and streaks are kept.`)) return;
    try {
      await archiveActivity(id);
    } catch (e) {
      error = errorMessage(e);
    }
  }
</script>

<h1>Habits</h1>
<p class="muted">Create habits with a schedule. Analytics only count the days a habit is scheduled.</p>

<section class="panel">
  <h2>New habit</h2>
  <form class="stack" onsubmit={submit}>
    <div class="row">
      <label>Name <input bind:value={name} required maxlength="80" placeholder="e.g. Workout" /></label>
      <label>Category
        <select bind:value={category}>
          {#each CATEGORIES as c (c)}<option value={c}>{c.charAt(0) + c.slice(1).toLowerCase()}</option>{/each}
        </select>
      </label>
      <label>Frequency
        <select bind:value={frequency} onchange={() => (days = [])}>
          <option value="DAILY">Daily</option>
          <option value="WEEKLY">Weekly (one day)</option>
          <option value="CUSTOM">Custom days</option>
        </select>
      </label>
      <label>Preferred time <input type="time" bind:value={preferredTime} /></label>
    </div>
    {#if needsDays}
      <div>
        <span class="muted">{daysHint}</span>
        <div class="days">
          {#each WEEKDAYS as label, i (label)}
            <label class="day"><input type="checkbox" checked={days.includes(i)} onchange={() => toggleDay(i)} />{label}</label>
          {/each}
        </div>
      </div>
    {/if}
    <label>Notes <textarea bind:value={notes} maxlength="500" rows="2" placeholder="Optional"></textarea></label>
    {#if error}<div class="error" role="alert">{error}</div>{/if}
    <div><button class="btn" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Add habit'}</button></div>
  </form>
</section>

<section class="panel">
  <h2>Your habits ({$activities.length})</h2>
  {#if $activities.length === 0}
    <div class="empty">No habits yet.</div>
  {:else}
    <table>
      <thead><tr><th>Name</th><th>Category</th><th>Schedule</th><th>Time</th><th></th></tr></thead>
      <tbody>
        {#each $activities as a (a.id)}
          <tr>
            <td><b>{a.name}</b>{#if a.notes}<div class="muted">{a.notes}</div>{/if}</td>
            <td>{a.category}</td>
            <td>{scheduleLabel(a)}</td>
            <td>{a.preferredTime ?? '–'}</td>
            <td style="text-align:right"><button class="btn ghost" onclick={() => archive(a.id, a.name)}>Archive</button></td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
</section>
