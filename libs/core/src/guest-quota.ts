import type { Redis } from 'ioredis';

/**
 * What a public demo guest may do a limited number of times. Its endpoints are
 * limited too, but counted in Postgres, where they live, so registering one
 * never depends on Redis.
 */
export type GuestQuotaKind = 'events' | 'runs';

export type GuestQuotaAnswer =
  /** Not a guest: no quota applies. */
  | 'not_guest'
  /** Within the limit, and now counted. */
  | 'taken'
  /** At the limit already: refused, and not counted. */
  | 'exceeded';

/**
 * KEYS[1] the guest's quota hash; ARGV[1] the counter; ARGV[2] its limit.
 * One step, so concurrent takes cannot all read the same count and overshoot.
 * Returns 0 for no hash (not a guest), 1 taken, 2 exceeded.
 */
const TAKE_LUA = `
if redis.call('EXISTS', KEYS[1]) == 0 then
  return 0
end
local used = tonumber(redis.call('HGET', KEYS[1], ARGV[1]) or '0')
if used >= tonumber(ARGV[2]) then
  return 2
end
redis.call('HINCRBY', KEYS[1], ARGV[1], 1)
return 1
`;

const ANSWERS: Record<number, GuestQuotaAnswer> = {
  0: 'not_guest',
  1: 'taken',
  2: 'exceeded',
};

/**
 * A public demo guest's quotas. The counters count attempts: something
 * refused later (an event rejected with 422) still used its place.
 */
export abstract class GuestQuota {
  /** Starts a guest's quotas at zero, kept for `ttlSeconds`, its lifetime. */
  abstract open(tenantId: string, ttlSeconds: number): Promise<void>;
  /** Counts one more of `kind` if the guest is below `limit`. */
  abstract take(
    tenantId: string,
    kind: GuestQuotaKind,
    limit: number,
  ): Promise<GuestQuotaAnswer>;
  /** How much of each quota the guest has used. */
  abstract used(tenantId: string): Promise<Record<GuestQuotaKind, number>>;
}

/**
 * One Redis hash per guest that expires with it. A tenant without the hash is
 * not a guest, so ordinary tenants pay one Redis call and never meet a limit.
 */
export class RedisGuestQuota extends GuestQuota {
  constructor(
    private readonly redis: Redis,
    private readonly prefix = 'demo:quota:',
  ) {
    super();
  }

  private key(tenantId: string) {
    return `${this.prefix}{${tenantId}}`;
  }

  async open(tenantId: string, ttlSeconds: number): Promise<void> {
    const key = this.key(tenantId);
    await this.redis
      .multi()
      .hset(key, { events: 0, runs: 0 })
      .expire(key, ttlSeconds)
      .exec();
  }

  async take(
    tenantId: string,
    kind: GuestQuotaKind,
    limit: number,
  ): Promise<GuestQuotaAnswer> {
    const answer = await this.redis.eval(
      TAKE_LUA,
      1,
      this.key(tenantId),
      kind,
      limit,
    );
    const known = typeof answer === 'number' ? ANSWERS[answer] : undefined;
    if (known === undefined) {
      throw new Error(`unexpected guest quota answer ${String(answer)}`);
    }
    return known;
  }

  async used(tenantId: string): Promise<Record<GuestQuotaKind, number>> {
    const hash = await this.redis.hgetall(this.key(tenantId));
    return {
      events: Number(hash['events'] ?? 0),
      runs: Number(hash['runs'] ?? 0),
    };
  }
}
