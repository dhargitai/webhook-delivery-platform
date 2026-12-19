import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type IpLimitAnswer, type IpLimitKind, IpRateLimiter } from '@wdp/core';
import { IpRateLimitedError } from '@wdp/domain';
import { describe, expect, it } from 'vitest';
import { PerIpLimit, PerIpLimitGuard } from './per-ip-limit.guard.js';

/** Counts per kind and IP in memory, as the contract says. */
class FakeIpRateLimiter extends IpRateLimiter {
  readonly taken: { kind: IpLimitKind; ip: string; limit: number }[] = [];
  private readonly used = new Map<string, number>();

  take(kind: IpLimitKind, ip: string, limit: number): Promise<IpLimitAnswer> {
    this.taken.push({ kind, ip, limit });
    const key = `${kind}:${ip}`;
    const used = this.used.get(key) ?? 0;
    if (used >= limit) {
      return Promise.resolve({ allowed: false, retryAfterSeconds: 900 });
    }
    this.used.set(key, used + 1);
    return Promise.resolve({ allowed: true });
  }
}

// `this: void`: the guard reads only their metadata, never calls them.
class Routes {
  @PerIpLimit('guest_sign_ins')
  signIn(this: void): void {}

  unlimited(this: void): void {}
}

const contextFor = (handler: () => void, ip: string) =>
  ({
    getHandler: () => handler,
    getClass: () => Routes,
    switchToHttp: () => ({ getRequest: () => ({ ip }) }),
  }) as unknown as ExecutionContext;

function guard() {
  const limiter = new FakeIpRateLimiter();
  return {
    limiter,
    guard: new PerIpLimitGuard(limiter, new Reflector(), {
      limits: { guest_sign_ins: 2, scene_runs: 20 },
      windowSeconds: 3600,
    }),
  };
}

describe('PerIpLimitGuard', () => {
  it('lets an IP through up to the route’s limit, then refuses with the wait', async () => {
    const { guard: g, limiter } = guard();
    const signIn = Routes.prototype.signIn;

    await expect(
      g.canActivate(contextFor(signIn, '203.0.113.7')),
    ).resolves.toBe(true);
    await expect(
      g.canActivate(contextFor(signIn, '203.0.113.7')),
    ).resolves.toBe(true);
    const refused = g.canActivate(contextFor(signIn, '203.0.113.7'));

    await expect(refused).rejects.toBeInstanceOf(IpRateLimitedError);
    await expect(refused).rejects.toMatchObject({ retryAfterSeconds: 900 });
    expect(limiter.taken[0]).toEqual({
      kind: 'guest_sign_ins',
      ip: '203.0.113.7',
      limit: 2,
    });
  });

  it('counts each IP apart', async () => {
    const { guard: g } = guard();
    const signIn = Routes.prototype.signIn;
    await g.canActivate(contextFor(signIn, '203.0.113.7'));
    await g.canActivate(contextFor(signIn, '203.0.113.7'));

    await expect(
      g.canActivate(contextFor(signIn, '198.51.100.9')),
    ).resolves.toBe(true);
  });

  it('leaves a route without the decorator alone', async () => {
    const { guard: g, limiter } = guard();

    await expect(
      g.canActivate(contextFor(Routes.prototype.unlimited, '203.0.113.7')),
    ).resolves.toBe(true);
    expect(limiter.taken).toEqual([]);
  });
});
