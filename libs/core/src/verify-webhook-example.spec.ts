import { beforeAll, describe, expect, it } from 'vitest';
import { generateEndpointSecret } from './endpoint-secret.js';
import { SignatureService } from './signature-service.js';

interface WebhookRequest {
  headers: Record<string, string | undefined>;
  rawBody: string;
  secrets: string[];
  now?: number;
}
type VerifyWebhook = (request: WebhookRequest) => boolean;

// The README's verification example, the standalone file a receiver copies.
// It is plain JavaScript with no dependency, so it is loaded as such and
// checked against what the platform really signs.
const EXAMPLE = new URL('../../../docs/verify-webhook.mjs', import.meta.url);

describe('the documented webhook verification example', () => {
  const signer = new SignatureService();
  const secret = generateEndpointSecret();
  const id = 'a133d630c7151c1cc37152fbcfb37dda39421624067e01fef30e8532460eb050';
  const rawBody = '{"id":"01a28829","type":"invoice.paid","data":{"n":1}}';
  const nowMs = Date.parse('2026-12-18T10:00:00Z');
  const timestamp = Math.floor(nowMs / 1000);
  let verifyWebhook: VerifyWebhook;

  beforeAll(async () => {
    const example: unknown = await import(EXAMPLE.href);
    const fn: unknown =
      typeof example === 'object' && example !== null
        ? Reflect.get(example, 'verifyWebhook')
        : undefined;
    if (typeof fn !== 'function') {
      throw new Error('docs/verify-webhook.mjs exports no verifyWebhook');
    }
    verifyWebhook = (request) => fn(request) === true;
  });

  const signed = (secrets: string[], at = timestamp, body = rawBody) => ({
    'webhook-id': id,
    'webhook-timestamp': String(at),
    'webhook-signature': signer.sign(secrets, id, at, body),
  });

  it('accepts a request the platform signed', () => {
    expect(
      verifyWebhook({
        headers: signed([secret]),
        rawBody,
        secrets: [secret],
        now: nowMs,
      }),
    ).toBe(true);
  });

  it('accepts either secret while a rotation sends two signatures', () => {
    const next = generateEndpointSecret();
    const headers = signed([next, secret]);

    expect(
      verifyWebhook({ headers, rawBody, secrets: [secret], now: nowMs }),
    ).toBe(true);
    expect(
      verifyWebhook({ headers, rawBody, secrets: [next], now: nowMs }),
    ).toBe(true);
  });

  it('accepts a request signed by either of the secrets the receiver holds', () => {
    const next = generateEndpointSecret();

    expect(
      verifyWebhook({
        headers: signed([secret]),
        rawBody,
        secrets: [next, secret],
        now: nowMs,
      }),
    ).toBe(true);
  });

  it('refuses a timestamp that is not a number, so the freshness check cannot be skipped', () => {
    // Signed over the literal "NaN": only the format check stands between
    // it and a request that never goes stale.
    const headers = {
      'webhook-id': id,
      'webhook-timestamp': 'NaN',
      'webhook-signature': signer.sign([secret], id, Number.NaN, rawBody),
    };

    expect(
      verifyWebhook({ headers, rawBody, secrets: [secret], now: nowMs }),
    ).toBe(false);
  });

  it('refuses a tampered body', () => {
    expect(
      verifyWebhook({
        headers: signed([secret]),
        rawBody: rawBody.replace('"n":1', '"n":2'),
        secrets: [secret],
        now: nowMs,
      }),
    ).toBe(false);
  });

  it('refuses a tampered webhook-id', () => {
    expect(
      verifyWebhook({
        headers: { ...signed([secret]), 'webhook-id': `${id}0` },
        rawBody,
        secrets: [secret],
        now: nowMs,
      }),
    ).toBe(false);
  });

  it('refuses another secret', () => {
    expect(
      verifyWebhook({
        headers: signed([secret]),
        rawBody,
        secrets: [generateEndpointSecret()],
        now: nowMs,
      }),
    ).toBe(false);
  });

  it('refuses a timestamp more than 5 minutes old or ahead, and accepts one just within', () => {
    const at = (offsetSeconds: number) => ({
      headers: signed([secret], timestamp + offsetSeconds),
      rawBody,
      secrets: [secret],
      now: nowMs,
    });

    expect(verifyWebhook(at(-300))).toBe(true);
    expect(verifyWebhook(at(-301))).toBe(false);
    expect(verifyWebhook(at(301))).toBe(false);
  });

  it('refuses a request with a header missing or unusable', () => {
    const headers = signed([secret]);
    for (const name of [
      'webhook-id',
      'webhook-timestamp',
      'webhook-signature',
    ]) {
      expect(
        verifyWebhook({
          headers: { ...headers, [name]: undefined },
          rawBody,
          secrets: [secret],
          now: nowMs,
        }),
      ).toBe(false);
    }
    expect(
      verifyWebhook({
        headers: { ...headers, 'webhook-signature': 'v1,short v2,x junk' },
        rawBody,
        secrets: [secret],
        now: nowMs,
      }),
    ).toBe(false);
    expect(
      verifyWebhook({
        headers: { ...headers, 'webhook-timestamp': 'soon' },
        rawBody,
        secrets: [secret],
        now: nowMs,
      }),
    ).toBe(false);
  });
});
