import { z } from 'zod';

/** PRD: pages of 50 by default, at most 200. */
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/**
 * The query string of `GET /v1/attempts`. The cursor is only checked for
 * presence here: it is decoded by the controller, where a malformed one is a
 * 400 (`InvalidCursorError`), not a validation 422.
 */
export const listAttemptsSchema = z.strictObject({
  endpoint_id: z.uuid().optional(),
  event_id: z.uuid().optional(),
  status: z.enum(['success', 'failure']).optional(),
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
});

export type ListAttemptsQuery = z.output<typeof listAttemptsSchema>;
