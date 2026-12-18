/** A guest tenant and its one user, as the sign-in asks for them. */
export interface NewGuest {
  /** The tenant's name, `guest-<random>`. */
  name: string;
  /** The user's login, lower case and unique. */
  email: string;
  /** `scrypt$...` of a password nobody is told. */
  passwordHash: string;
  /** How long the guest lives, from the database clock. */
  ttlSeconds: number;
  /** How many guests may be alive at once, this one included. */
  maxGuests: number;
}

export type GuestCreation =
  | { created: true; tenantId: string; userId: string }
  /** The cap is reached: whole seconds until the oldest guest expires. */
  | { created: false; retryAfterSeconds: number };

/**
 * Creates guest tenants, never more than the cap alive at once, and finds and
 * deletes them once they expire.
 */
export abstract class GuestsRepository {
  abstract create(guest: NewGuest): Promise<GuestCreation>;
  /** Up to `limit` expired guests' tenant ids, the longest expired first. */
  abstract findExpired(limit: number): Promise<string[]>;
  /** Deletes the tenant, and with it everything it owns in Postgres. */
  abstract deleteTenant(tenantId: string): Promise<void>;
}
