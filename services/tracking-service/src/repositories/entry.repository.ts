import { Prisma, type PrismaClient, type TrackingEntry as DbEntry } from '@prisma/client';
import { ConcurrentUpdateError } from '../lib/errors.js';
import { fromDbDate, toDbDate } from '../lib/dates.js';
import type { NewOutboxEvent } from '../events/tracking-events.js';

export type EntryStatus = 'DONE' | 'MISSED';

export interface Entry {
  id: string;
  userId: string;
  activityId: string;
  date: string; // YYYY-MM-DD
  status: EntryStatus;
  note: string | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface EntryWrite {
  id: string;
  userId: string;
  activityId: string;
  date: string;
  status: EntryStatus;
  note: string | null;
  completedAt: Date | null;
}

export interface EntryFilter {
  activityId?: string;
  from: string;
  to: string;
}

/**
 * Writes that change an entry take an optional outbox event and store both
 * in ONE database transaction - either both are saved or neither is.
 */
export interface EntryRepository {
  findById(userId: string, id: string): Promise<Entry | null>;
  findForDay(userId: string, activityId: string, date: string): Promise<Entry | null>;
  list(userId: string, filter: EntryFilter): Promise<Entry[]>;
  save(entry: EntryWrite, event: NewOutboxEvent | null): Promise<Entry>;
  delete(userId: string, id: string, event: NewOutboxEvent): Promise<boolean>;
}

const toEntry = (row: DbEntry): Entry => ({
  id: row.id,
  userId: row.userId,
  activityId: row.activityId,
  date: fromDbDate(row.date),
  status: row.status,
  note: row.note,
  completedAt: row.completedAt,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const outboxRow = (event: NewOutboxEvent) => ({
  id: event.id,
  eventType: event.eventType,
  payload: event.payload as unknown as Prisma.InputJsonValue,
});

export class PrismaEntryRepository implements EntryRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findById(userId: string, id: string): Promise<Entry | null> {
    const row = await this.prisma.trackingEntry.findFirst({ where: { id, userId } });
    return row ? toEntry(row) : null;
  }

  async findForDay(userId: string, activityId: string, date: string): Promise<Entry | null> {
    const row = await this.prisma.trackingEntry.findFirst({ where: { userId, activityId, date: toDbDate(date) } });
    return row ? toEntry(row) : null;
  }

  async list(userId: string, filter: EntryFilter): Promise<Entry[]> {
    const rows = await this.prisma.trackingEntry.findMany({
      where: {
        userId,
        ...(filter.activityId ? { activityId: filter.activityId } : {}),
        date: { gte: toDbDate(filter.from), lte: toDbDate(filter.to) },
      },
      orderBy: [{ date: 'desc' }, { createdAt: 'asc' }],
    });
    return rows.map(toEntry);
  }

  async save(entry: EntryWrite, event: NewOutboxEvent | null): Promise<Entry> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await tx.trackingEntry.upsert({
          where: { activityId_date: { activityId: entry.activityId, date: toDbDate(entry.date) } },
          create: { ...entry, date: toDbDate(entry.date) },
          update: { status: entry.status, note: entry.note, completedAt: entry.completedAt },
        });
        if (event) await tx.outboxEvent.create({ data: outboxRow(event) });
        return toEntry(row);
      });
    } catch (error) {
      // Two requests created the same (activity, day) at the same moment
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConcurrentUpdateError();
      }
      throw error;
    }
  }

  async delete(userId: string, id: string, event: NewOutboxEvent): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.trackingEntry.deleteMany({ where: { id, userId } });
      if (count === 0) return false;
      await tx.outboxEvent.create({ data: outboxRow(event) });
      return true;
    });
  }
}
