export interface UserRecord {
  userId: string;
  tenantId: string;
  /** `scrypt$N$r$p$<salt>$<hash>`. */
  passwordHash: string;
}

/** Looks dashboard users up by their login. */
export abstract class UsersRepository {
  /** `email` is already lower case, as stored. */
  abstract findByEmail(email: string): Promise<UserRecord | null>;
}
