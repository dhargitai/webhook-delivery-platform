import { z } from 'zod';

/**
 * The body of a replay. With no body, or no `endpoint_id`, the event goes to
 * its current subscribers; with one, only its delivery to that endpoint is
 * replayed.
 */
export const createReplaySchema = z
  .strictObject({
    endpoint_id: z.uuid().optional(),
  })
  .optional()
  .transform((body) => body ?? {});

export type CreateReplayBody = z.output<typeof createReplaySchema>;
