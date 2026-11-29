import { get } from 'svelte/store';
import { auth } from './stores/auth';

/**
 * One fetch wrapper for all five services.
 * Locally every service has its own port; on AWS everything sits behind one ALB
 * (VITE_API_BASE_URL) that routes by path prefix.
 */
const env = import.meta.env;
// VITE_API_BASE_URL="/" -> same-origin relative calls (AWS: CloudFront serves the site AND proxies the API paths)
const configuredBase = env.VITE_API_BASE_URL as string | undefined;
const base = configuredBase ? configuredBase.replace(/\/$/, '') : null;
const url = (override: string | undefined, localDefault: string) => override || (base !== null ? base : localDefault);

export const SERVICES = {
  auth: url(env.VITE_AUTH_URL, 'http://localhost:3001'),
  activity: url(env.VITE_ACTIVITY_URL, 'http://localhost:3002'),
  tracking: url(env.VITE_TRACKING_URL, 'http://localhost:3003'),
  analytics: url(env.VITE_ANALYTICS_URL, 'http://localhost:3004'),
  recommendation: url(env.VITE_RECOMMENDATION_URL, 'http://localhost:3005'),
} as const;

export type Service = keyof typeof SERVICES;

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: { field: string; message: string }[],
  ) {
    super(message);
  }
}

export async function api<T>(service: Service, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const session = get(auth);
  const headers: Record<string, string> = { accept: 'application/json' };
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  if (session) headers.authorization = `Bearer ${session.accessToken}`;

  let response: Response;
  try {
    response = await fetch(`${SERVICES[service]}${path}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', `Can't reach the ${service} service. Is it running?`);
  }

  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => ({}));

  if (!response.ok) {
    // Expired or invalid token: drop the session so the layout sends the user to /login
    if (response.status === 401 && session) auth.logout();
    const error = body?.error ?? {};
    throw new ApiError(response.status, error.code ?? 'ERROR', error.message ?? response.statusText, error.details);
  }
  return body as T;
}

/** Readable message for a failed call, including field-level validation details. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.details?.length ? error.details.map((d) => `${d.field}: ${d.message}`).join(' · ') : error.message;
  }
  return error instanceof Error ? error.message : 'Something went wrong';
}
