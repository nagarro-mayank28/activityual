import { z } from 'zod';
import { ValidationError } from './lib/errors.js';

export const CATEGORIES = ['HEALTH', 'FITNESS', 'LEARNING', 'PRODUCTIVITY', 'MINDFULNESS', 'SLEEP', 'OTHER'] as const;
export const FREQUENCIES = ['DAILY', 'WEEKLY', 'CUSTOM'] as const;

export type Category = (typeof CATEGORIES)[number];
export type Frequency = (typeof FREQUENCIES)[number];

const name = z.string().trim().min(1, 'Name is required').max(80);
const category = z.enum(CATEGORIES);
const frequency = z.enum(FREQUENCIES);
// 0 = Sunday ... 6 = Saturday (same convention as JavaScript's Date#getDay)
const daysOfWeek = z.array(z.number().int().min(0).max(6)).max(7);
const preferredTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:mm format, e.g. 07:30')
  .nullable();
const notes = z.string().trim().max(500).nullable();

// .strict() rejects unknown keys - e.g. a client trying to send its own "userId"
export const createActivitySchema = z
  .object({
    name,
    category,
    frequency,
    daysOfWeek: daysOfWeek.default([]),
    preferredTime: preferredTime.optional(),
    notes: notes.optional(),
  })
  .strict();

export const updateActivitySchema = z
  .object({ name, category, frequency, daysOfWeek, preferredTime, notes })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'Provide at least one field to update');

export const listQuerySchema = z.object({
  category: category.optional(),
  // z.coerce.boolean() would turn the string "false" into true, so parse explicitly
  includeArchived: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
});

export const idParamsSchema = z.object({
  id: z.string().uuid('Activity id must be a UUID'),
});

export type CreateActivityInput = z.infer<typeof createActivitySchema>;
export type UpdateActivityInput = z.infer<typeof updateActivitySchema>;

/**
 * Cross-field rule shared by create and update:
 *   DAILY  -> daysOfWeek is ignored (stored as [])
 *   WEEKLY -> exactly one day
 *   CUSTOM -> at least one day
 * Returns the days de-duplicated and sorted.
 */
export function normaliseSchedule(freq: Frequency, days: number[]): number[] {
  if (freq === 'DAILY') return [];

  const unique = [...new Set(days)].sort((a, b) => a - b);
  if (freq === 'WEEKLY' && unique.length !== 1) {
    throw new ValidationError('daysOfWeek', 'WEEKLY activities need exactly one day, e.g. [0] for Sunday');
  }
  if (freq === 'CUSTOM' && unique.length === 0) {
    throw new ValidationError('daysOfWeek', 'CUSTOM activities need at least one day');
  }
  return unique;
}
