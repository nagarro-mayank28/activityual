<script lang="ts">
  import '../app.css';
  import '$lib/components';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { auth } from '$lib/stores/auth';

  let { children } = $props();

  const PUBLIC_ROUTES = ['/login', '/signup'];
  const isPublic = $derived(PUBLIC_ROUTES.includes(page.url.pathname));

  // Route guard: no session -> login; logged in -> keep away from login/signup
  $effect(() => {
    if (!$auth && !isPublic) void goto('/login');
    if ($auth && isPublic) void goto('/');
  });

  const links = [
    { href: '/', label: 'Today' },
    { href: '/habits', label: 'Habits' },
    { href: '/analytics', label: 'Analytics' },
    { href: '/suggestions', label: 'Suggestions' },
  ];
</script>

{#if $auth}
  <header>
    <nav class="bar">
      <a class="brand" href="/">✓ Activityual</a>
      <div class="links">
        {#each links as link (link.href)}
          <a href={link.href} class:active={page.url.pathname === link.href}>{link.label}</a>
        {/each}
      </div>
      <div class="user">
        <span class="muted">{$auth.user.name}</span>
        <button class="btn ghost" onclick={() => auth.logout()}>Log out</button>
      </div>
    </nav>
  </header>
{/if}

{#if $auth || isPublic}
  <main class="page">
    {@render children()}
  </main>
{/if}

<style>
  header { background: #fff; border-bottom: 1px solid var(--line); position: sticky; top: 0; z-index: 5; }
  .bar { max-width: 960px; margin: 0 auto; padding: 10px 16px; display: flex; gap: 16px; align-items: center; flex-wrap: wrap; }
  .brand { font-weight: 800; text-decoration: none; color: var(--brand); font-size: 18px; }
  .links { display: flex; gap: 4px; flex: 1; flex-wrap: wrap; }
  .links a { text-decoration: none; color: var(--muted); padding: 6px 10px; border-radius: 8px; font-weight: 600; font-size: 14px; }
  .links a.active { background: var(--brand-soft); color: var(--brand); }
  .user { display: flex; gap: 10px; align-items: center; }
  .user .btn { padding: 6px 12px; font-size: 13px; }
</style>
