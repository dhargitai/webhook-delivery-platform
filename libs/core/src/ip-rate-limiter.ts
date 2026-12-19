import type { Redis } from 'ioredis';

/** What the public demo limits per visitor's IP address. */
export type IpLimitKind = 'guest_sign_ins' | 'scene_runs';

export type IpLimitAnswer =
  | { allowed: true }
  /** Over the limit: whole seconds until the window starts afresh. */
  | { allowed: false; retryAfterSeconds: number };

/** A limit per visitor's IP address, over a fixed window. */
export abstract class IpRateLimiter {
  abstract take(
    kind: IpLimitKind,
    ip: string,
    limit: number,
    windowSeconds: number,
  ): Promise<IpLimitAnswer>;
}

/**
 * KEYS[1] the IP's counter; ARGV[1] the limit; ARGV[2] the window in seconds.
 * The first take opens the window; one step, so concurrent takes cannot
 * overshoot. A refused take is not counted. Returns { allowed (1|0), ttl }.
 */
const TAKE_LUA = `
local used = tonumber(redis.call('GET', KEYS[1]) or '0')
if used >= tonumber(ARGV[1]) then
  return { 0, redis.call('TTL', KEYS[1]) }
end
if redis.call('INCR', KEYS[1]) == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[2])
end
return { 1, 0 }
`;

/**
 * One counter per kind and IP, opened by its first take and gone when its
 * window ends. A fixed window, not a sliding one: a visitor at the limit waits
 * for the window to end, which is what the demo needs to stay fair.
 */
export class RedisIpRateLimiter extends IpRateLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly prefix = 'demo:ip:',
  ) {
    super();
  }

  async take(
    kind: IpLimitKind,
    ip: string,
    limit: number,
    windowSeconds: number,
  ): Promise<IpLimitAnswer> {
    const answer = await this.redis.eval(
      TAKE_LUA,
      1,
      `${this.prefix}${kind}:${ip}`,
      limit,
      windowSeconds,
    );
    if (!Array.isArray(answer) || typeof answer[0] !== 'number') {
      throw new Error(`unexpected IP limit answer ${String(answer)}`);
    }
    if (answer[0] === 1) return { allowed: true };
    const ttl = Number(answer[1]);
    // A window that has just ended (-2) is free again in a moment.
    return { allowed: false, retryAfterSeconds: ttl > 0 ? ttl : 1 };
  }
}
