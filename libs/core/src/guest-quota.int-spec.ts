import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { RedisGuestQuota } from './guest-quota.js';

describe('GuestQuota (real Redis)', () => {
  let redis: Redis;
  let redisB: Redis;

  beforeAll(() => {
    redis = new Redis(inject('redisUrl'));
    // A second connection, so concurrent takes really race on the server.
    redisB = new Redis(inject('redisUrl'));
  });

  afterAll(async () => {
    await Promise.all([redis.quit(), redisB.quit()]);
  });

  // Each test its own prefix, so specs sharing the server never meet.
  const quota = (client = redis, prefix = `t-${randomUUID()}:`) =>
    new RedisGuestQuota(client, prefix);

  it('lets a tenant that is not a guest through, every time', async () => {
    const q = quota();

    for (let i = 0; i < 5; i++) {
      await expect(q.take('seeded', 'events', 1)).resolves.toBe('not_guest');
    }
  });

  it('gives a guest exactly its limit, then refuses without counting further', async () => {
    const q = quota();
    await q.open('guest', 3600);

    const answers = [];
    for (let i = 0; i < 5; i++)
      answers.push(await q.take('guest', 'events', 3));

    expect(answers).toEqual([
      'taken',
      'taken',
      'taken',
      'exceeded',
      'exceeded',
    ]);
    await expect(q.used('guest')).resolves.toEqual({ events: 3, runs: 0 });
  });

  it('counts each kind on its own', async () => {
    const q = quota();
    await q.open('guest', 3600);

    await q.take('guest', 'events', 1);

    await expect(q.take('guest', 'runs', 1)).resolves.toBe('taken');
    await expect(q.take('guest', 'events', 1)).resolves.toBe('exceeded');
  });

  it('never gives concurrent takes more than the limit', async () => {
    const prefix = `t-${randomUUID()}:`;
    const a = quota(redis, prefix);
    const b = quota(redisB, prefix);
    await a.open('guest', 3600);

    const answers = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        (i % 2 === 0 ? a : b).take('guest', 'events', 7),
      ),
    );

    expect(answers.filter((answer) => answer === 'taken')).toHaveLength(7);
  });

  it('expires with the guest', async () => {
    const prefix = `t-${randomUUID()}:`;
    const q = quota(redis, prefix);
    await q.open('guest', 600);

    const ttl = await redis.ttl(`${prefix}{guest}`);

    expect(ttl).toBeGreaterThan(590);
    expect(ttl).toBeLessThanOrEqual(600);
  });
});
