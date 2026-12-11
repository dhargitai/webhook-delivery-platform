import {
  type DashboardTokens,
  type IssuedDashboardToken,
  verifyPassword,
} from '@wdp/core';
import { InvalidCredentialsError } from '@wdp/domain';
import type { UsersRepository } from './users.repository.js';

/**
 * A hash, with the default scrypt parameters, of a random password nobody
 * knows. An unknown email is checked against it, so it costs the same scrypt
 * work as a wrong password and the response time does not tell which emails
 * exist.
 */
const UNKNOWN_USER_HASH =
  'scrypt$16384$8$1$Llt9/g/T/nNhQRo5mRGd0Q==$VpHPTG9GsAY9tnH1Jh3CS1IJPiVSsxthWID3/4eMFjw=';

/** The dashboard login: email and password in, a 1 h access token out. */
export class DashboardAuthService {
  constructor(
    private readonly users: UsersRepository,
    private readonly tokens: DashboardTokens,
    private readonly checkPassword: typeof verifyPassword = verifyPassword,
  ) {}

  async login(email: string, password: string): Promise<IssuedDashboardToken> {
    const user = await this.users.findByEmail(email.toLowerCase());
    const matches = await this.checkPassword(
      password,
      user?.passwordHash ?? UNKNOWN_USER_HASH,
    );
    if (user === null || !matches) {
      throw new InvalidCredentialsError();
    }
    return this.tokens.issue({ userId: user.userId, tenantId: user.tenantId });
  }
}
