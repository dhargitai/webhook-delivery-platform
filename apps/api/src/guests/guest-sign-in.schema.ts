import { z } from 'zod';

/** The invite code from the link the visitor opened. */
export const guestSignInSchema = z.strictObject({
  invite: z.string().min(1).max(200),
});

export type GuestSignInBody = z.output<typeof guestSignInSchema>;
