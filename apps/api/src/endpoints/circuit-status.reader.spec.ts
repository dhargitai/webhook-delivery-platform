import type { CircuitStatus } from '@wdp/core';
import { describe, expect, it } from 'vitest';
import {
  type CircuitStatusSource,
  RedisCircuitStatusReader,
} from './circuit-status.reader.js';

/** A breaker whose reads answer as told: at once, or never. */
const source = (status: () => Promise<CircuitStatus>): CircuitStatusSource => ({
  status,
});

describe('RedisCircuitStatusReader', () => {
  it('passes a prompt status straight through', async () => {
    const closed: CircuitStatus = { state: 'closed' };
    const reader = new RedisCircuitStatusReader(
      source(() => Promise.resolve(closed)),
      50,
    );

    expect(await reader.status('ep-1')).toEqual(closed);
  });

  it('gives up on a read that outlasts its deadline', async () => {
    // A client that queues commands while it reconnects never settles them.
    const reader = new RedisCircuitStatusReader(
      source(() => new Promise<CircuitStatus>(() => {})),
      50,
    );

    await expect(reader.status('ep-1')).rejects.toThrow(
      'circuit status read timed out after 50 ms',
    );
  });

  it('passes a failed read on as it is', async () => {
    const outage = new Error('Connection is closed.');
    const reader = new RedisCircuitStatusReader(
      source(() => Promise.reject(outage)),
      50,
    );

    await expect(reader.status('ep-1')).rejects.toBe(outage);
  });
});
