// Verifies a webhook from the Webhook Delivery Platform. Standalone: Node's
// own crypto, no dependency, so a receiver can copy it as it is. A spec in
// libs/core checks it against what the platform really signs.
//
// Each request carries three headers:
//   webhook-id         stable across retries: deduplicate on it
//   webhook-timestamp  Unix seconds, new on every attempt
//   webhook-signature  "v1,<base64>", space-separated; two of them while a
//                      secret is rotated, one per secret
// The signature is HMAC-SHA256, keyed by the secret's decoded bytes, over
// `${id}.${timestamp}.${rawBody}`. Verify the raw body exactly as received,
// before any JSON parsing.

import { createHmac, timingSafeEqual } from 'node:crypto';

const TOLERANCE_SECONDS = 5 * 60;

/**
 * @param {object} request
 * @param {Record<string, string | undefined>} request.headers lower-case names
 * @param {string | Buffer} request.rawBody the body exactly as received
 * @param {string[]} request.secrets `whsec_...`; during a rotation, both
 * @param {number} [request.now] milliseconds, for tests
 * @returns {boolean} whether the request is authentic and fresh
 */
export function verifyWebhook({ headers, rawBody, secrets, now = Date.now() }) {
  const id = headers['webhook-id'];
  const timestamp = headers['webhook-timestamp'];
  const signatures = headers['webhook-signature'];
  if (!id || !timestamp || !signatures || !/^\d+$/.test(timestamp)) {
    return false;
  }

  // A captured request replayed later is refused, and so is one from the
  // future.
  const age = Math.floor(now / 1000) - Number(timestamp);
  if (Math.abs(age) > TOLERANCE_SECONDS) return false;

  const signed = Buffer.concat([
    Buffer.from(`${id}.${timestamp}.`),
    Buffer.from(rawBody),
  ]);
  const expected = secrets.map((secret) =>
    createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64'))
      .update(signed)
      .digest(),
  );

  return signatures
    .split(' ')
    .filter((entry) => entry.startsWith('v1,'))
    .map((entry) => Buffer.from(entry.slice(3), 'base64'))
    .some((presented) =>
      expected.some(
        // Constant-time, so the comparison does not leak how much matched.
        (wanted) =>
          presented.length === wanted.length &&
          timingSafeEqual(presented, wanted),
      ),
    );
}
