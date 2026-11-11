import type { PrismaClient } from '@prisma/client';
import { EmailAlreadyRegisteredError } from '../lib/errors.js';

export interface User {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  timezone: string;
  createdAt: Date;
}

export interface CreateUserInput {
  email: string;
  name: string;
  passwordHash: string;
  timezone?: string;
}

/**
 * Routes depend on this interface, not on Prisma directly.
 * That keeps business logic testable (in-memory implementation in tests)
 * and the persistence technology swappable.
 */
export interface UserRepository {
  findByEmail(email: string): Promise<User | null>;
  findById(id: string): Promise<User | null>;
  create(input: CreateUserInput): Promise<User>;
}

export class PrismaUserRepository implements UserRepository {
  constructor(private readonly prisma: PrismaClient) {}

  findByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { email } });
  }

  findById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { id } });
  }

  async create(input: CreateUserInput): Promise<User> {
    try {
      return await this.prisma.user.create({ data: input });
    } catch (error) {
      // P2002 = unique constraint violation (two sign-ups racing for the same email)
      if ((error as { code?: string }).code === 'P2002') {
        throw new EmailAlreadyRegisteredError();
      }
      throw error;
    }
  }
}
