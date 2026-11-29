import { describe, expect, it } from 'vitest';
import { addDays, computeAnalytics, computeRecommendations, type DayRecord } from '../src/compute.js';

const TODAY = '2026-11-29'; // a Sunday
const daily = { frequency: 'DAILY', daysOfWeek: [] };
const monWedFri = { frequency: 'CUSTOM', daysOfWeek: [1, 3, 5] };

const done = (date: string, localTime: string | null = null): DayRecord => ({ date, status: 'DONE', localTime });
const missed = (date: string): DayRecord => ({ date, status: 'MISSED', localTime: null });
const lastNDays = (n: number, make: (date: string) => DayRecord) =>
  Array.from({ length: n }, (_, i) => make(addDays(TODAY, -i)));

describe('computeAnalytics', () => {
  it('returns empty analytics without data', () => {
    expect(computeAnalytics([], daily, TODAY)).toMatchObject({ currentStreak: 0, consistencyRate: null });
  });

  it('counts a daily streak up to today', () => {
    const a = computeAnalytics(lastNDays(5, (d) => done(d)), daily, TODAY);
    expect(a).toMatchObject({ currentStreak: 5, longestStreak: 5, consistencyRate: 100, totalCompleted: 5 });
  });

  it('does not break the streak just because today is not tracked yet', () => {
    const days = lastNDays(4, (d) => done(d)).filter((d) => d.date !== TODAY);
    expect(computeAnalytics(days, daily, TODAY).currentStreak).toBe(3);
  });

  it('a missed day resets the current streak but keeps the longest', () => {
    const days = [done('2026-11-20'), done('2026-11-21'), done('2026-11-22'), missed('2026-11-23'), done('2026-11-24')];
    const a = computeAnalytics(days, daily, '2026-11-24');
    expect(a.currentStreak).toBe(1);
    expect(a.longestStreak).toBe(3);
  });

  it('a skipped (untracked) scheduled day also breaks the streak', () => {
    const a = computeAnalytics([done('2026-11-26'), done('2026-11-28')], daily, '2026-11-28');
    expect(a.currentStreak).toBe(1);
  });

  it('only counts scheduled days for CUSTOM habits', () => {
    // Mon 23, Wed 25, Fri 27 all done; Tue/Thu/Sat untracked must not break anything
    const days = [done('2026-11-23'), done('2026-11-25'), done('2026-11-27')];
    const a = computeAnalytics(days, monWedFri, TODAY);
    expect(a).toMatchObject({ currentStreak: 3, scheduledDays: 3, consistencyRate: 100 });
  });

  it('ignores cleared days', () => {
    const days: DayRecord[] = [done('2026-11-28'), { date: TODAY, status: 'CLEARED', localTime: null }];
    expect(computeAnalytics(days, daily, TODAY)).toMatchObject({ currentStreak: 1, totalCompleted: 1 });
  });

  it('computes consistency over the last 30 days only', () => {
    const days = [...lastNDays(60, (d) => missed(d))].map((d, i) => (i < 15 ? done(d.date) : d));
    const a = computeAnalytics(days, daily, TODAY);
    expect(a).toMatchObject({ windowDays: 30, scheduledDays: 30, completedDays: 15, consistencyRate: 50 });
  });

  it('finds the median completion time and the most missed weekday', () => {
    const days = [
      done('2026-11-26', '07:10'),
      done('2026-11-27', '07:40'),
      done('2026-11-28', '09:00'),
      missed('2026-11-23'), // Monday
      missed('2026-11-16'), // Monday
    ];
    const a = computeAnalytics(days, daily, '2026-11-28');
    expect(a.bestTime).toBe('07:40');
    expect(a.mostMissedWeekday).toBe(1);
  });
});

describe('computeRecommendations', () => {
  it('suggests a lighter schedule when consistency is low', () => {
    const days = lastNDays(10, (d) => missed(d)).map((d, i) => (i % 4 === 0 ? done(d.date) : d));
    const a = computeAnalytics(days, daily, TODAY);
    const recs = computeRecommendations('Workout', a, daily, null);
    expect(recs[0]).toMatchObject({ type: 'ADJUST_FREQUENCY', priority: 'high' });
  });

  it('suggests a better time when the user finishes far from the planned time', () => {
    const days = [done('2026-11-27', '19:00'), done('2026-11-28', '19:30'), done(TODAY, '19:10')];
    const recs = computeRecommendations('Read', computeAnalytics(days, daily, TODAY), daily, '07:00');
    expect(recs.find((r) => r.type === 'BEST_TIME')?.message).toContain('19:10');
    expect(recs.find((r) => r.type === 'BEST_TIME')?.suggestedTime).toBe('19:10');
  });

  it('celebrates streaks', () => {
    const recs = computeRecommendations('Meditate', computeAnalytics(lastNDays(5, (d) => done(d)), daily, TODAY), daily, null);
    expect(recs.some((r) => r.type === 'STREAK')).toBe(true);
  });
});
