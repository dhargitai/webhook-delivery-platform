import { z } from 'zod';

/** Which of the three demo scenes to run. */
export const startRunSchema = z.strictObject({
  scene: z.union([z.literal(1), z.literal(2), z.literal(3)]),
});

export type StartRunBody = z.output<typeof startRunSchema>;
