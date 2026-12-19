import { DashboardTokens } from '@wdp/core';
import { FakeGuestQuota } from '@wdp/core/testing';
import {
  GuestCapacityReachedError,
  GuestSignInDisabledError,
  InvalidInviteError,
} from '@wdp/domain';
import { describe, expect, it } from 'vitest';
import {
  type GuestCreation,
  GuestsRepository,
  type NewGuest,
} from './guests.repository.js';
import { GuestsService } from './guests.service.js';

const SECRET = 'a-dashboard-secret-of-at-least-32-chars';

/** Keeps the guests it was asked for, up to a cap it is told. */
class FakeGuestsRepository extends GuestsRepository {
  readonly created: NewGuest[] = [];
  full: { retryAfterSeconds: number } | null = null;

  create(guest: NewGuest): Promise<GuestCreation> {
    if (this.full !== null) {
      return Promise.resolve({ created: false, ...this.full });
    }
    this.created.push(guest);
    return Promise.resolve({
      created: true,
      tenantId: `tenant-${this.created.length}`,
      userId: `user-${this.created.length}`,
    });
  }

  findExpired(): Promise<string[]> {
    return Promise.resolve([]);
  }

  deleteTenant(): Promise<void> {
    return Promise.resolve();
  }
}

function service(inviteCodes: readonly string[]) {
  const guests = new FakeGuestsRepository();
  const tokens = new DashboardTokens(SECRET);
  const quota = new FakeGuestQuota();
  return {
    guests,
    tokens,
    quota,
    signIn: new GuestsService(
      guests,
      tokens,
      quota,
      { inviteCodes, maxGuests: 10, ttlSeconds: 3600 },
      (password) => Promise.resolve(`hashed:${password}`),
    ),
  };
}

describe('GuestsService', () => {
  it('creates a guest tenant for a valid invite, and signs its user in with a token for that tenant', async () => {
    const { guests, tokens, signIn } = service(['alice-code', 'bob-code']);

    const issued = await signIn.signIn('bob-code');

    expect(issued.expiresIn).toBe(3600);
    await expect(tokens.verify(issued.token)).resolves.toMatchObject({
      tenantId: 'tenant-1',
      userId: 'user-1',
    });
    const [guest] = guests.created;
    expect(guest).toMatchObject({ ttlSeconds: 3600, maxGuests: 10 });
    expect(guest?.name).toMatch(/^guest-/);
    expect(guest?.email).toMatch(/^guest-.+@guests\.invalid$/);
  });

  it("starts the guest's quotas, for as long as the guest lives", async () => {
    const { quota, signIn } = service(['code']);

    await signIn.signIn('code');

    expect(quota.opened).toEqual([{ tenantId: 'tenant-1', ttlSeconds: 3600 }]);
  });

  it('gives each guest its own name and email', async () => {
    const { guests, signIn } = service(['code']);

    await signIn.signIn('code');
    await signIn.signIn('code');

    const [first, second] = guests.created;
    expect(first?.name).not.toBe(second?.name);
    expect(first?.email).not.toBe(second?.email);
  });

  it('stores a hash of a random password, never one anybody chose', async () => {
    const { guests, signIn } = service(['code']);

    await signIn.signIn('code');
    await signIn.signIn('code');

    const [first, second] = guests.created;
    expect(first?.passwordHash).toMatch(/^hashed:.{20,}/);
    expect(first?.passwordHash).not.toBe(second?.passwordHash);
  });

  it.each(['wrong', 'alice-cod', 'alice-code ', ''])(
    'refuses the invite %j and creates nothing',
    async (invite) => {
      const { guests, signIn } = service(['alice-code']);

      await expect(signIn.signIn(invite)).rejects.toBeInstanceOf(
        InvalidInviteError,
      );
      expect(guests.created).toEqual([]);
    },
  );

  it('is switched off while no invite code is configured', async () => {
    const { guests, signIn } = service([]);

    await expect(signIn.signIn('anything')).rejects.toBeInstanceOf(
      GuestSignInDisabledError,
    );
    expect(guests.created).toEqual([]);
  });

  it('says when to try again while the demo is full', async () => {
    const { guests, signIn } = service(['code']);
    guests.full = { retryAfterSeconds: 42 };

    const refusal = signIn.signIn('code');

    await expect(refusal).rejects.toBeInstanceOf(GuestCapacityReachedError);
    await expect(refusal).rejects.toMatchObject({ retryAfterSeconds: 42 });
  });
});
