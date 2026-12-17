import { describe, expect, it } from 'vitest';
import type { SendResult } from '../load-test/api-client.js';
import { sendWithRetries } from './send-with-retries.js';

/** A send that answers with `results` in turn, recording each key it got. */
function scripted(results: SendResult[]) {
  const keys: string[] = [];
  return {
    keys,
    send: (key: string): Promise<SendResult> => {
      keys.push(key);
      const result = results[keys.length - 1];
      if (result === undefined)
        throw new Error('sent more often than scripted');
      return Promise.resolve(result);
    },
  };
}

const accepted: SendResult = { kind: 'accepted', eventId: 'evt-1' };
const failed = (reason: string): SendResult => ({ kind: 'failed', reason });

describe('sendWithRetries', () => {
  it('sends once when the first send is answered', async () => {
    const { keys, send } = scripted([accepted]);

    await expect(sendWithRetries(send, 'key-1', 3)).resolves.toEqual({
      result: accepted,
      failures: [],
    });
    expect(keys).toEqual(['key-1']);
  });

  it('resends a failed send with the same key, so an event the API took comes back by it', async () => {
    const { keys, send } = scripted([failed('socket hang up'), accepted]);

    await expect(sendWithRetries(send, 'key-1', 3)).resolves.toEqual({
      result: accepted,
      failures: ['socket hang up'],
    });
    expect(keys).toEqual(['key-1', 'key-1']);
  });

  it('gives up after the tries it is allowed, with every failure', async () => {
    const { keys, send } = scripted([
      failed('socket hang up'),
      failed('ECONNRESET'),
      failed('HTTP 500'),
    ]);

    await expect(sendWithRetries(send, 'key-1', 3)).resolves.toEqual({
      result: failed('HTTP 500'),
      failures: ['socket hang up', 'ECONNRESET', 'HTTP 500'],
    });
    expect(keys).toHaveLength(3);
  });

  it('does not resend a rate-limited send: the API answered, and took nothing', async () => {
    const { keys, send } = scripted([{ kind: 'rate_limited' }]);

    await expect(sendWithRetries(send, 'key-1', 3)).resolves.toEqual({
      result: { kind: 'rate_limited' },
      failures: [],
    });
    expect(keys).toHaveLength(1);
  });
});
