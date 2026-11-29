import { writable } from 'svelte/store';
import type { User } from '../types';

export interface Session {
  accessToken: string;
  expiresAt: string;
  user: User;
}

const KEY = 'activityual.session';

function read(): Session | null {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    const session = raw ? (JSON.parse(raw) as Session) : null;
    return session && new Date(session.expiresAt) > new Date() ? session : null;
  } catch {
    return null;
  }
}

/**
 * Auth state store. Persisted to localStorage so a refresh keeps you logged in;
 * expired sessions are dropped on load.
 */
function createAuthStore() {
  const { subscribe, set } = writable<Session | null>(read());

  const persist = (session: Session | null) => {
    try {
      if (session) localStorage.setItem(KEY, JSON.stringify(session));
      else localStorage.removeItem(KEY);
    } catch {
      /* private mode etc. - stay logged in for this tab only */
    }
    set(session);
  };

  return {
    subscribe,
    login: (session: Session) => persist(session),
    logout: () => persist(null),
  };
}

export const auth = createAuthStore();
