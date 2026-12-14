import { laneRoutingKey } from '@wdp/domain';
import { describe, expect, it } from 'vitest';
import {
  attemptRoutingKey,
  RETRY_READY_ROUTING_KEY,
  topologyNames,
} from './names.js';
import { DELIVERY_LIMIT, quorumQueueArguments } from './topology.js';

describe('topologyNames', () => {
  it('uses the wdp namespace by default', () => {
    const names = topologyNames();

    expect(names).toMatchObject({
      eventsExchange: 'wdp.events',
      dispatchQueue: 'wdp.dispatch',
      deliveriesExchange: 'wdp.deliveries',
      deadLetterExchange: 'wdp.dlx',
      deadLetterQueue: 'wdp.dlq',
    });
  });

  it('prefixes every name with a given namespace', () => {
    const names = topologyNames('t1');

    expect(names.eventsExchange).toBe('t1.events');
    expect(names.dispatchQueue).toBe('t1.dispatch');
    expect(names.deliveriesExchange).toBe('t1.deliveries');
    expect(names.deadLetterQueue).toBe('t1.dlq');
    expect(names.laneQueue(0)).toBe('t1.fresh.shard.00');
  });

  it.each([
    { index: 0, name: 'wdp.fresh.shard.00' },
    { index: 7, name: 'wdp.fresh.shard.07' },
    { index: 15, name: 'wdp.fresh.shard.15' },
  ])('names lane $index as $name', ({ index, name }) => {
    expect(topologyNames().laneQueue(index)).toBe(name);
  });
});

describe('topologyNames, retry and delay queues', () => {
  it('names the retry and delay queues under the wdp namespace by default', () => {
    const names = topologyNames();

    expect(names.retryReadyQueue).toBe('wdp.retry.ready');
    expect(names.retryTierQueue(5000)).toBe('wdp.retry.5000');
    expect(names.parkQueue(5000, 0)).toBe('wdp.delay.5000.fresh.shard.00');
  });

  it('prefixes them with a given namespace', () => {
    const names = topologyNames('t1');

    expect(names.retryReadyQueue).toBe('t1.retry.ready');
    expect(names.retryTierQueue(300)).toBe('t1.retry.300');
    expect(names.parkQueue(300, 12)).toBe('t1.delay.300.fresh.shard.12');
  });

  it('puts the delay in the name, so a new time scale makes new queues instead of clashing', () => {
    const names = topologyNames();

    expect(names.retryTierQueue(500)).not.toBe(names.retryTierQueue(1000));
    expect(names.parkQueue(500, 1)).not.toBe(names.parkQueue(1000, 1));
  });

  it('gives each lane its own delay queue, named after the lane it returns to', () => {
    const names = topologyNames();

    expect(names.parkQueue(500, 0)).not.toBe(names.parkQueue(500, 1));
    expect(names.parkQueue(500, 3)).toBe(`wdp.delay.500.${laneRoutingKey(3)}`);
  });

  it('names one retry delay queue per delay, apart from every lane delay queue', () => {
    const names = topologyNames();

    expect(names.retryParkQueue(5000)).toBe('wdp.delay.5000.retry');
    expect(topologyNames('t1').retryParkQueue(300)).toBe('t1.delay.300.retry');
    expect(names.retryParkQueue(500)).not.toBe(names.retryParkQueue(1000));
    for (const lane of [0, 1, 15]) {
      expect(names.retryParkQueue(500)).not.toBe(names.parkQueue(500, lane));
    }
  });

  it('keeps retry.ready apart from every tier queue', () => {
    const names = topologyNames();

    // A tier queue is retry.<digits>, so it can never be retry.ready.
    expect(names.retryTierQueue(1)).not.toBe(names.retryReadyQueue);
    expect(names.retryTierQueue(1)).toMatch(/^wdp\.retry\.\d+$/);
  });

  it('routes retry.ready by a fixed key', () => {
    expect(RETRY_READY_ROUTING_KEY).toBe('retry.ready');
  });
});

describe('quorumQueueArguments', () => {
  it('makes a quorum queue that dead-letters to the given exchange', () => {
    expect(quorumQueueArguments('wdp.dlx')).toEqual({
      'x-queue-type': 'quorum',
      'x-delivery-limit': DELIVERY_LIMIT,
      'x-dead-letter-exchange': 'wdp.dlx',
    });
  });

  it('limits redeliveries to 5, as the PRD locks', () => {
    expect(DELIVERY_LIMIT).toBe(5);
  });
});

describe('the attempt feed names', () => {
  it('names the attempts exchange in the namespace', () => {
    expect(topologyNames().attemptsExchange).toBe('wdp.attempts');
    expect(topologyNames('t1').attemptsExchange).toBe('t1.attempts');
  });

  it("routes a tenant's attempts by tenant.<id>.attempt", () => {
    expect(attemptRoutingKey('0193b1f0-0000-7000-8000-000000000001')).toBe(
      'tenant.0193b1f0-0000-7000-8000-000000000001.attempt',
    );
  });

  it.each([
    { name: 'a dot, which would add a word to the key', tenantId: 'a.b' },
    { name: 'a star, a one-word wildcard in a binding', tenantId: '*' },
    { name: 'a hash, a many-word wildcard in a binding', tenantId: '#' },
    { name: 'nothing', tenantId: '' },
  ])('refuses a tenant id with $name', ({ tenantId }) => {
    expect(() => attemptRoutingKey(tenantId)).toThrow(RangeError);
  });
});
