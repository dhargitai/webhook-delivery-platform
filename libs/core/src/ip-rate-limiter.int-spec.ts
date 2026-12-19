import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { RedisIpRateLimiter } from './ip-rate-limiter.js';

describe('RedisIpRateLimiter (real Redis)', () => {
  let redis: Redis;

  beforeAll(() => {
    redis = new Redis(inject('redisUrl'));
  });

  afterAll(async () => {
    await redis.quit();
  });

  // Each test its own prefix, so specs sharing the server never meet.
  const limiter = () => new RedisIpRateLimiter(redis, `t-${randomUUID()}:`);

  it('allows an IP its limit within the window, then says how long to wait', async () => {
    const l = limiter();

    const answers = [];
    for (let i = 0; i < 4; i++) {
      answers.push(await l.take('guest_sign_ins', '203.0.113.7', 3, 3600));
    }

    expect(answers.slice(0, 3)).toEqual([
      { allowed: true },
      { allowed: true },
      { allowed: true },
    ]);
    const refused = answers[3];
    expect(refused?.allowed).toBe(false);
    if (refused !== undefined && !refused.allowed) {
      expect(refused.retryAfterSeconds).toBeGreaterThan(3590);
      expect(refused.retryAfterSeconds).toBeLessThanOrEqual(3600);
    }
  });

  it('counts each IP and each kind apart', async () => {
    const l = limiter();
    await l.take('guest_sign_ins', '203.0.113.7', 1, 3600);

    await expect(
      l.take('guest_sign_ins', '198.51.100.9', 1, 3600),
    ).resolves.toEqual({ allowed: true });
    await expect(l.take('scene_runs', '203.0.113.7', 1, 3600)).resolves.toEqual(
      { allowed: true },
    );
    await expect(
      l.take('guest_sign_ins', '203.0.113.7', 1, 3600),
    ).resolves.toMatchObject({ allowed: false });
  });

  it('starts afresh once the window has passed', async () => {
    const l = limiter();
    await l.take('scene_runs', '203.0.113.7', 1, 1);

    await new Promise((resolve) => setTimeout(resolve, 1100));

    await expect(l.take('scene_runs', '203.0.113.7', 1, 1)).resolves.toEqual({
      allowed: true,
    });
  });
});
