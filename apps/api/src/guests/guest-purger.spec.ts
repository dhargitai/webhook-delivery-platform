import { describe, expect, it } from 'vitest';
import { GuestAttempts } from './guest-attempts.js';
import { GuestPurger } from './guest-purger.js';
import { type GuestCreation, GuestsRepository } from './guests.repository.js';

/** Expired guests by id, and the order in which both stores were changed. */
class FakeGuests extends GuestsRepository {
  constructor(
    readonly expired: string[],
    private readonly log: string[],
  ) {
    super();
  }

  create(): Promise<GuestCreation> {
    return Promise.reject(new Error('not used here'));
  }

  findExpired(limit: number): Promise<string[]> {
    return Promise.resolve(this.expired.slice(0, limit));
  }

  deleteTenant(tenantId: string): Promise<void> {
    this.log.push(`tenant ${tenantId}`);
    this.expired.splice(this.expired.indexOf(tenantId), 1);
    return Promise.resolve();
  }
}

class FakeAttempts extends GuestAttempts {
  failFor: string | null = null;

  constructor(private readonly log: string[]) {
    super();
  }

  deleteForTenant(tenantId: string): Promise<void> {
    if (tenantId === this.failFor) {
      return Promise.reject(new Error('mongo unreachable'));
    }
    this.log.push(`attempts ${tenantId}`);
    return Promise.resolve();
  }
}

function purger(expired: string[], batchSize = 20) {
  const log: string[] = [];
  const guests = new FakeGuests(expired, log);
  const attempts = new FakeAttempts(log);
  return {
    log,
    guests,
    attempts,
    purger: new GuestPurger(guests, attempts, batchSize),
  };
}

describe('GuestPurger', () => {
  it("deletes each expired guest's attempts, then its tenant, and counts them", async () => {
    const { log, purger: p } = purger(['g1', 'g2']);

    await expect(p.runOnce()).resolves.toBe(2);

    expect(log).toEqual([
      'attempts g1',
      'tenant g1',
      'attempts g2',
      'tenant g2',
    ]);
  });

  it('takes one batch a run, leaving the rest for the next', async () => {
    const { guests, purger: p } = purger(['g1', 'g2', 'g3'], 2);

    await expect(p.runOnce()).resolves.toBe(2);
    expect(guests.expired).toEqual(['g3']);
  });

  it('keeps a guest whose attempts could not be deleted, so the next run tries again', async () => {
    const { log, guests, attempts, purger: p } = purger(['g1', 'g2']);
    attempts.failFor = 'g1';

    await expect(p.runOnce()).rejects.toThrow('mongo unreachable');

    expect(guests.expired).toContain('g1');
    expect(log).not.toContain('tenant g1');
  });

  it('does nothing when no guest has expired', async () => {
    const { log, purger: p } = purger([]);

    await expect(p.runOnce()).resolves.toBe(0);
    expect(log).toEqual([]);
  });
});
