import { DependencyUnavailableError, UnauthorizedError } from '../lib/errors.js';

/** The fields of an activity this service relies on (subset of the Activity Service response). */
export interface ActivitySnapshot {
  id: string;
  name: string;
  category: string;
  frequency: string;
  daysOfWeek: number[];
  preferredTime: string | null;
  archived: boolean;
  createdAt: string;
}

export interface ActivityClient {
  /** Returns null when the activity doesn't exist OR belongs to someone else (the Activity Service answers 404 for both). */
  getActivity(activityId: string, authorization: string, requestId: string): Promise<ActivitySnapshot | null>;
}

/**
 * Calls the Activity Service with the caller's own token.
 * The Activity Service then enforces ownership itself - this service never needs
 * elevated "internal" credentials to read someone's activities.
 */
export class HttpActivityClient implements ActivityClient {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
  ) {}

  async getActivity(activityId: string, authorization: string, requestId: string): Promise<ActivitySnapshot | null> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/activities/${encodeURIComponent(activityId)}`, {
        headers: { authorization, accept: 'application/json', 'x-request-id': requestId },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new DependencyUnavailableError('Activity service');
    }

    if (response.status === 404) return null;
    if (response.status === 401) throw new UnauthorizedError();
    if (!response.ok) throw new DependencyUnavailableError('Activity service');

    const body = (await response.json()) as { activity: ActivitySnapshot };
    return body.activity;
  }
}
