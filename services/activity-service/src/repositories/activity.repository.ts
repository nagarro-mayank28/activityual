import type { PrismaClient } from '@prisma/client';
import type { Category, Frequency } from '../schemas.js';

export interface Activity {
  id: string;
  userId: string;
  name: string;
  category: Category;
  frequency: Frequency;
  daysOfWeek: number[];
  preferredTime: string | null;
  notes: string | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewActivity {
  userId: string;
  name: string;
  category: Category;
  frequency: Frequency;
  daysOfWeek: number[];
  preferredTime?: string | null;
  notes?: string | null;
}

export type ActivityChanges = Partial<
  Pick<Activity, 'name' | 'category' | 'frequency' | 'daysOfWeek' | 'preferredTime' | 'notes'>
>;

export interface ListFilter {
  category?: Category;
  includeArchived: boolean;
}

/**
 * Every method takes the userId and scopes its query by it.
 * Ownership is enforced in the data layer, so a route can't forget to check it.
 */
export interface ActivityRepository {
  create(input: NewActivity): Promise<Activity>;
  findById(userId: string, id: string): Promise<Activity | null>;
  findActiveByName(userId: string, name: string): Promise<Activity | null>;
  list(userId: string, filter: ListFilter): Promise<Activity[]>;
  update(userId: string, id: string, changes: ActivityChanges): Promise<Activity | null>;
  archive(userId: string, id: string): Promise<void>;
}

export class PrismaActivityRepository implements ActivityRepository {
  constructor(private readonly prisma: PrismaClient) {}

  create(input: NewActivity): Promise<Activity> {
    return this.prisma.activity.create({ data: input });
  }

  findById(userId: string, id: string): Promise<Activity | null> {
    return this.prisma.activity.findFirst({ where: { id, userId } });
  }

  findActiveByName(userId: string, name: string): Promise<Activity | null> {
    return this.prisma.activity.findFirst({
      where: { userId, archivedAt: null, name: { equals: name, mode: 'insensitive' } },
    });
  }

  list(userId: string, filter: ListFilter): Promise<Activity[]> {
    return this.prisma.activity.findMany({
      where: {
        userId,
        ...(filter.category ? { category: filter.category } : {}),
        ...(filter.includeArchived ? {} : { archivedAt: null }),
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async update(userId: string, id: string, changes: ActivityChanges): Promise<Activity | null> {
    // updateMany lets us put userId in the WHERE clause (update() only accepts unique fields)
    const { count } = await this.prisma.activity.updateMany({ where: { id, userId }, data: changes });
    return count === 0 ? null : this.findById(userId, id);
  }

  async archive(userId: string, id: string): Promise<void> {
    await this.prisma.activity.updateMany({
      where: { id, userId, archivedAt: null },
      data: { archivedAt: new Date() },
    });
  }
}
