import { z } from 'zod';
import { isRealDate } from './lib/dates.js';

const isoDate = z.string().refine(isRealDate, 'Use a real calendar date in YYYY-MM-DD format');
const uuid = z.string().uuid('Must be a UUID');

export const upsertEntrySchema = z
  .object({
    activityId: uuid,
    date: isoDate,
    status: z.enum(['DONE', 'MISSED']),
    // undefined = keep the existing note, null = clear it
    note: z.string().trim().max(280).nullable().optional(),
    // When a DONE habit was actually done ("HH:mm", user's local time). Lets users back-fill
    // e.g. "yesterday at 19:00"; defaults to now for today's entries.
    completedTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:mm format')
      .optional(),
  })
  .strict()
  .refine((body) => body.completedTime === undefined || body.status === 'DONE', {
    message: 'completedTime is only allowed when status is DONE',
    path: ['completedTime'],
  });

export const listEntriesQuerySchema = z.object({
  activityId: uuid.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

export const entryIdParamsSchema = z.object({ id: uuid });

export type UpsertEntryInput = z.infer<typeof upsertEntrySchema>;
