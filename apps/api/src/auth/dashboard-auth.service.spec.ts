import { DashboardTokens, hashPassword, verifyPassword } from '@wdp/core';
import { InvalidCredentialsError } from '@wdp/domain';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DashboardAuthService } from './dashboard-auth.service.js';
import { type UserRecord, UsersRepository } from './users.repository.js';

const SECRET = 'a-dashboard-secret-of-at-least-32-chars';

class FakeUsersRepository extends UsersRepository {
  readonly users = new Map<string, UserRecord>();
  readonly lookedUp: string[] = [];

  async findByEmail(email: string): Promise<UserRecord | null> {
    this.lookedUp.push(email);
    return this.users.get(email) ?? null;
  }
}

describe('DashboardAuthService', () => {
  const tokens = new DashboardTokens(SECRET);
  let repo: FakeUsersRepository;

  beforeAll(async () => {
    repo = new FakeUsersRepository();
    repo.users.set('ops@acme.test', {
      userId: 'user-1',
      tenantId: 'tenant-a',
      passwordHash: await hashPassword('right password', { cost: 1024 }),
    });
  });

  it("issues a token for the user's tenant on the right password", async () => {
    const service = new DashboardAuthService(repo, tokens);

    const { token, expiresIn } = await service.login(
      'ops@acme.test',
      'right password',
    );

    expect(expiresIn).toBe(3600);
    await expect(tokens.verify(token)).resolves.toEqual({
      userId: 'user-1',
      tenantId: 'tenant-a',
    });
  });

  it('looks the email up in lower case', async () => {
    const service = new DashboardAuthService(repo, tokens);

    await expect(
      service.login('Ops@ACME.test', 'right password'),
    ).resolves.toHaveProperty('token');
    expect(repo.lookedUp.at(-1)).toBe('ops@acme.test');
  });

  it('refuses a wrong password', async () => {
    const service = new DashboardAuthService(repo, tokens);

    await expect(
      service.login('ops@acme.test', 'wrong password'),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);
  });

  it('refuses an unknown email after checking the password all the same', async () => {
    // A spy around the real check: an unknown email that skipped it would
    // answer faster than a wrong password, telling a caller which emails exist.
    const verify = vi.fn(verifyPassword);
    const service = new DashboardAuthService(repo, tokens, verify);

    await expect(
      service.login('nobody@acme.test', 'right password'),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify.mock.calls[0]?.[0]).toBe('right password');
    expect(verify.mock.calls[0]?.[1]).toMatch(/^scrypt\$16384\$8\$1\$/);
  });
});
