import type { Redis } from 'ioredis';
import { DemoRunLock, type LockAttempt } from './demo-run-lock.js';

// Deletes the lock only while it still holds this run's token, in one step,
// so a run whose lock expired cannot free the next run's.
const RELEASE = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

export class RedisDemoRunLock extends DemoRunLock {
  private readonly key: string;

  constructor(
    private readonly redis: Redis,
    prefix = 'demo:',
  ) {
    super();
    this.key = `${prefix}run-lock`;
  }

  async acquire(token: string, ttlMs: number): Promise<LockAttempt> {
    const taken = await this.redis.set(this.key, token, 'PX', ttlMs, 'NX');
    if (taken === 'OK') return { acquired: true };
    const left = await this.redis.pttl(this.key);
    // Expired between the two calls (-2): it is about to be free.
    return { acquired: false, retryAfterMs: left > 0 ? left : 1000 };
  }

  async release(token: string): Promise<void> {
    await this.redis.eval(RELEASE, 1, this.key, token);
  }
}
