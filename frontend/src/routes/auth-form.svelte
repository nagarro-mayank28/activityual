<script lang="ts">
  import { goto } from '$app/navigation';
  import { api, errorMessage } from '$lib/api';
  import { auth, type Session } from '$lib/stores/auth';

  let { mode }: { mode: 'login' | 'signup' } = $props();

  let name = $state('');
  let email = $state('');
  let password = $state('');
  let error = $state('');
  let submitting = $state(false);

  /**
   * Client-side form handling with progressive feedback. (SvelteKit server form actions need a
   * Node server; the frontend is a static build on S3 - see docs/trade-offs.md.)
   */
  async function submit(event: SubmitEvent) {
    event.preventDefault();
    error = '';
    submitting = true;
    try {
      const body =
        mode === 'signup'
          ? { name, email, password, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }
          : { email, password };
      const session = await api<Session>('auth', `/auth/${mode}`, { method: 'POST', body });
      auth.login({ accessToken: session.accessToken, expiresAt: session.expiresAt, user: session.user });
      await goto('/');
    } catch (e) {
      error = errorMessage(e);
    } finally {
      submitting = false;
    }
  }
</script>

<div class="wrap">
  <div class="panel">
    <h1>{mode === 'login' ? 'Welcome back' : 'Start building habits'}</h1>
    <p class="muted">Activityual · track habits, keep streaks, get smarter suggestions.</p>

    <form class="stack" onsubmit={submit}>
      {#if mode === 'signup'}
        <label>Name <input bind:value={name} required maxlength="100" autocomplete="name" /></label>
      {/if}
      <label>Email <input type="email" bind:value={email} required autocomplete="email" /></label>
      <label>
        Password
        <input type="password" bind:value={password} required minlength={mode === 'signup' ? 8 : 1}
          autocomplete={mode === 'signup' ? 'new-password' : 'current-password'} />
      </label>
      {#if mode === 'signup'}<span class="muted">At least 8 characters, with a letter and a number.</span>{/if}
      {#if error}<div class="error" role="alert">{error}</div>{/if}
      <button class="btn" type="submit" disabled={submitting}>
        {submitting ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account'}
      </button>
    </form>

    <p class="muted">
      {#if mode === 'login'}New here? <a href="/signup">Create an account</a>
      {:else}Already have an account? <a href="/login">Log in</a>{/if}
    </p>
  </div>
</div>

<style>
  .wrap { max-width: 420px; margin: 8vh auto 0; }
</style>
