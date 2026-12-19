import type { ExecutionContext } from '@nestjs/common';
import { FakeGuestQuota } from '@wdp/core/testing';
import { GuestQuotaExceededError } from '@wdp/domain';
import { describe, expect, it } from 'vitest';
import { GuestEventQuotaGuard } from './guest-event-quota.guard.js';

/** Just enough of a context: the guard reads the request's tenant. */
const contextFor = (tenantId: string) =>
  ({
    switchToHttp: () => ({ getRequest: () => ({ tenantId }) }),
  }) as unknown as ExecutionContext;

describe('GuestEventQuotaGuard', () => {
  it("lets a guest's events through up to its quota, then refuses", async () => {
    const quota = new FakeGuestQuota();
    await quota.open('guest', 3600);
    const guard = new GuestEventQuotaGuard(quota, 2);

    await expect(guard.canActivate(contextFor('guest'))).resolves.toBe(true);
    await expect(guard.canActivate(contextFor('guest'))).resolves.toBe(true);
    const refused = guard.canActivate(contextFor('guest'));

    await expect(refused).rejects.toBeInstanceOf(GuestQuotaExceededError);
    await expect(refused).rejects.toMatchObject({ kind: 'events', limit: 2 });
  });

  it('never limits a tenant that is not a guest', async () => {
    const guard = new GuestEventQuotaGuard(new FakeGuestQuota(), 1);

    for (let i = 0; i < 3; i++) {
      await expect(guard.canActivate(contextFor('seeded'))).resolves.toBe(true);
    }
  });
});
