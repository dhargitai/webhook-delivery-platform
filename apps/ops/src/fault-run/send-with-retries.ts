import type { SendResult } from '../load-test/api-client.js';

export interface RetriedSend {
  /** The last answer: accepted, rate-limited, or still failed. */
  result: SendResult;
  /** Why each failed try failed, in order. */
  failures: string[];
}

/**
 * Sends one event, sending it again with the same `Idempotency-Key` while it
 * fails, up to `tries` times. A failed send (a broken connection, a `5xx`) may
 * have been accepted before it failed, which would leave the run with an event
 * it does not know; the API answers a repeat of the key with the original
 * `event_id`, so the retry tells the run either way. A `429` is an answer and
 * is not retried.
 */
export async function sendWithRetries(
  send: (idempotencyKey: string) => Promise<SendResult>,
  idempotencyKey: string,
  tries: number,
): Promise<RetriedSend> {
  const failures: string[] = [];
  for (;;) {
    const result = await send(idempotencyKey);
    if (result.kind !== 'failed') return { result, failures };
    failures.push(result.reason);
    if (failures.length >= tries) return { result, failures };
  }
}
