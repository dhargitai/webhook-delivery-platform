import { z } from 'zod';

/**
 * Only the shape: the login answers a malformed email like an unknown one.
 * The caps keep an oversized password from costing scrypt work.
 */
export const loginSchema = z.strictObject({
  email: z.string().min(1).max(320),
  password: z.string().min(1).max(1024),
});

export type LoginBody = z.output<typeof loginSchema>;
