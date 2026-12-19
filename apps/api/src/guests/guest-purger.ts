import type { GuestAttempts } from './guest-attempts.js';
import type { GuestsRepository } from './guests.repository.js';

/**
 * Deletes guests whose time is up: their attempts from the attempt log, then
 * their tenant, which takes everything else they own with it in Postgres.
 * In that order, so a failure never leaves attempts without a tenant: a guest
 * whose attempts could not be deleted stays, and the next run tries again.
 */
export class GuestPurger {
  constructor(
    private readonly guests: GuestsRepository,
    private readonly attempts: GuestAttempts,
    /** Guests deleted per run; a full batch means more may be waiting. */
    readonly batchSize = 20,
  ) {}

  async runOnce(): Promise<number> {
    const expired = await this.guests.findExpired(this.batchSize);
    for (const tenantId of expired) {
      await this.attempts.deleteForTenant(tenantId);
      await this.guests.deleteTenant(tenantId);
    }
    return expired.length;
  }
}
