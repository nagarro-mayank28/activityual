import { z } from 'zod';

const isValidTimeZone = (tz: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const email = z.string().trim().toLowerCase().email('Enter a valid email').max(254);

export const signupSchema = z.object({
  email,
  // bcrypt only uses the first 72 bytes, so cap the length
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(72, 'Password must be at most 72 characters')
    .regex(/[A-Za-z]/, 'Password must contain a letter')
    .regex(/[0-9]/, 'Password must contain a number'),
  name: z.string().trim().min(1, 'Name is required').max(100),
  timezone: z.string().refine(isValidTimeZone, 'Invalid IANA time zone').optional(),
});

export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Password is required').max(72),
});

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
