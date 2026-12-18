import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  type DashboardTokens,
  generatePassword,
  type GuestQuota,
  hashPassword,
  type IssuedDashboardToken,
} from '@wdp/core';
import {
  GuestCapacityReachedError,
  GuestSignInDisabledError,
  InvalidInviteError,
} from '@wdp/domain';
import type { GuestsRepository } from './guests.repository.js';

export interface GuestsSettings {
  /** The codes invite links carry. None: guest sign-in is off. */
  inviteCodes: readonly string[];
  maxGuests: number;
  ttlSeconds: number;
}

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * The public demo's way in: an invite link makes a fresh guest tenant, with
 * one user, and signs that user in. Nobody creates an account, and every
 * visit gets a tenant of its own, which is deleted once it expires.
 */
export class GuestsService {
  private readonly inviteDigests: readonly Buffer[];

  constructor(
    private readonly guests: GuestsRepository,
    private readonly tokens: DashboardTokens,
    private readonly quota: GuestQuota,
    private readonly settings: GuestsSettings,
    private readonly hash: (password: string) => Promise<string> = hashPassword,
  ) {
    this.inviteDigests = settings.inviteCodes.map(digest);
  }

  async signIn(invite: string): Promise<IssuedDashboardToken> {
    if (this.inviteDigests.length === 0) throw new GuestSignInDisabledError();
    // Digests of equal length, each compared in full, so the time taken says
    // nothing about how close a guess came.
    const presented = digest(invite);
    const valid = this.inviteDigests.reduce(
      (match, code) => timingSafeEqual(code, presented) || match,
      false,
    );
    if (!valid) throw new InvalidInviteError();

    const id = randomUUID();
    const result = await this.guests.create({
      name: `guest-${id.slice(0, 8)}`,
      email: `guest-${id}@guests.invalid`,
      // Nobody signs in with it: a guest comes back through an invite link.
      passwordHash: await this.hash(generatePassword()),
      ttlSeconds: this.settings.ttlSeconds,
      maxGuests: this.settings.maxGuests,
    });
    if (!result.created) {
      throw new GuestCapacityReachedError(result.retryAfterSeconds);
    }
    // Its quotas live as long as it does, and mark the tenant as a guest for
    // the routes that count them.
    await this.quota.open(result.tenantId, this.settings.ttlSeconds);
    return this.tokens.issue({
      userId: result.userId,
      tenantId: result.tenantId,
    });
  }
}
