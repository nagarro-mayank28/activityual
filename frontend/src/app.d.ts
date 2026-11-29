// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
  namespace App {}
}

// Let svelte-check accept our Lit custom elements in markup
declare module 'svelte/elements' {
  interface SvelteHTMLElements {
    'activity-card': Record<string, unknown>;
    'streak-badge': Record<string, unknown>;
    'progress-chart': Record<string, unknown>;
    'recommendation-banner': Record<string, unknown>;
  }
}

export {};
