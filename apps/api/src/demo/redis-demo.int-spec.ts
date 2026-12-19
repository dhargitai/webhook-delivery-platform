import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { RedisDemoRunLock } from './redis-demo-run-lock.js';
import { RedisDemoRunStore } from './redis-demo-run-store.js';

describe('the demo run lock and store (real Redis)', () => {
  let redis: Redis;

  beforeAll(() => {
    redis = new Redis(inject('redisUrl'));
  });

  afterAll(async () => {
    await redis.quit();
  });

  // Each test its own keys, so specs sharing the server never meet.
  const prefix = () => `t-${randomUUID()}:`;

  describe('RedisDemoRunLock', () => {
    it('lets one run hold it, and tells another how long to wait', async () => {
      const lock = new RedisDemoRunLock(redis, prefix());

      await expect(lock.acquire('run-a', 60_000)).resolves.toEqual({
        acquired: true,
      });
      const second = await lock.acquire('run-b', 60_000);

      expect(second.acquired).toBe(false);
      if (!second.acquired) {
        expect(second.retryAfterMs).toBeGreaterThan(55_000);
        expect(second.retryAfterMs).toBeLessThanOrEqual(60_000);
      }
    });

    it('is free again once its holder releases it', async () => {
      const lock = new RedisDemoRunLock(redis, prefix());
      await lock.acquire('run-a', 60_000);

      await lock.release('run-a');

      await expect(lock.acquire('run-b', 60_000)).resolves.toEqual({
        acquired: true,
      });
    });

    it('is not freed by a run that no longer holds it', async () => {
      const lock = new RedisDemoRunLock(redis, prefix());
      await lock.acquire('run-a', 60_000);

      await lock.release('run-late');

      expect((await lock.acquire('run-b', 60_000)).acquired).toBe(false);
    });

    it('expires, so a run that died cannot hold the demo forever', async () => {
      const lock = new RedisDemoRunLock(redis, prefix());
      await lock.acquire('run-a', 100);

      await new Promise((resolve) => setTimeout(resolve, 200));

      await expect(lock.acquire('run-b', 60_000)).resolves.toEqual({
        acquired: true,
      });
    });
  });

  describe('RedisDemoRunStore', () => {
    it('keeps a run, its narration in order, and its outcome', async () => {
      const store = new RedisDemoRunStore(redis, 3600, prefix());
      await store.create({
        id: 'run-1',
        tenantId: 'tenant-1',
        scene: 2,
        startedAt: '2026-12-18T10:00:00.000Z',
      });
      await store.narrate('run-1', {
        at: '2026-12-18T10:00:01.000Z',
        line: 'one',
      });
      await store.narrate('run-1', {
        at: '2026-12-18T10:00:02.000Z',
        line: 'two',
      });

      await expect(store.get('run-1')).resolves.toEqual({
        id: 'run-1',
        tenantId: 'tenant-1',
        scene: 2,
        state: 'running',
        startedAt: '2026-12-18T10:00:00.000Z',
        narration: [
          { at: '2026-12-18T10:00:01.000Z', line: 'one' },
          { at: '2026-12-18T10:00:02.000Z', line: 'two' },
        ],
        evidence: [],
        reasons: [],
      });

      await store.finish('run-1', {
        state: 'failed',
        evidence: ['saw it once'],
        reasons: ['0 deliveries, not 1'],
      });

      await expect(store.get('run-1')).resolves.toMatchObject({
        state: 'failed',
        evidence: ['saw it once'],
        reasons: ['0 deliveries, not 1'],
      });
    });

    it('answers null for a run it does not have', async () => {
      const store = new RedisDemoRunStore(redis, 3600, prefix());

      await expect(store.get('missing')).resolves.toBeNull();
    });

    it('keeps a run for as long as it is told, its narration too', async () => {
      const keys = prefix();
      const store = new RedisDemoRunStore(redis, 600, keys);
      await store.create({
        id: 'run-1',
        tenantId: 'tenant-1',
        scene: 1,
        startedAt: '2026-12-18T10:00:00.000Z',
      });
      await store.narrate('run-1', {
        at: '2026-12-18T10:00:01.000Z',
        line: 'x',
      });

      const ttls = await Promise.all(
        (await redis.keys(`${keys}*`)).map((key) => redis.ttl(key)),
      );
      expect(ttls).toHaveLength(2);
      for (const ttl of ttls) {
        expect(ttl).toBeGreaterThan(590);
        expect(ttl).toBeLessThanOrEqual(600);
      }
    });
  });
});
