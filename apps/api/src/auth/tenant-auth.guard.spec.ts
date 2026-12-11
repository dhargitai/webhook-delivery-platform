import { UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host.js';
import { DashboardTokens, generateApiKey } from '@wdp/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { type ApiKeyRecord, ApiKeyRepository } from './api-key.repository.js';
import type { AuthenticatedRequest } from './authenticated-request.js';
import { ApiKeyOnly } from './api-key-only.decorator.js';
import { Public } from './public.decorator.js';
import { TenantAuthGuard } from './tenant-auth.guard.js';

/** Stand-ins for a controller, so the guard can read route metadata. */
class SomeController {
  guarded(): void {}

  @Public()
  open(): void {}

  @ApiKeyOnly()
  machinesOnly(): void {}
}

const SECRET = 'a-dashboard-secret-of-at-least-32-chars';

class FakeApiKeyRepository extends ApiKeyRepository {
  readonly records = new Map<string, ApiKeyRecord>();

  async findByPrefix(prefix: string): Promise<ApiKeyRecord | null> {
    return this.records.get(prefix) ?? null;
  }
}

function contextFor(
  authorization: string | undefined,
  handler: 'guarded' | 'open' | 'machinesOnly' = 'guarded',
) {
  const request = {
    headers: authorization === undefined ? {} : { authorization },
  } as AuthenticatedRequest;
  const context = new ExecutionContextHost(
    [request],
    SomeController,
    SomeController.prototype[handler],
  );
  return { request, context };
}

describe('TenantAuthGuard', () => {
  const tokens = new DashboardTokens(SECRET);
  let repo: FakeApiKeyRepository;
  let guard: TenantAuthGuard;

  beforeEach(() => {
    repo = new FakeApiKeyRepository();
    guard = new TenantAuthGuard(repo, tokens, new Reflector());
  });

  /** The 401 a refused request gets, whatever the cause. */
  async function refusal(context: ExecutionContextHost): Promise<unknown> {
    return guard.canActivate(context).then(
      () => {
        throw new Error('expected the guard to refuse');
      },
      (error: unknown) => error,
    );
  }

  function issueKey(overrides: Partial<ApiKeyRecord> = {}) {
    const generated = generateApiKey();
    repo.records.set(generated.prefix, {
      tenantId: 'tenant-a',
      keyHash: generated.hash,
      revokedAt: null,
      ...overrides,
    });
    return generated;
  }

  it('admits a valid key and records the tenant on the request', async () => {
    const { key } = issueKey();
    const { request, context } = contextFor(`Bearer ${key}`);

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.tenantId).toBe('tenant-a');
  });

  it('rejects a request without credentials', async () => {
    const { context } = contextFor(undefined);

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it.each([
    { name: 'a non-Bearer scheme', header: (k: string) => `Basic ${k}` },
    { name: 'a Bearer header with no key', header: () => 'Bearer ' },
    { name: 'a malformed key', header: () => 'Bearer whk_nope' },
  ])('rejects $name', async ({ header }) => {
    const { key } = issueKey();
    const { context } = contextFor(header(key));

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects a well-formed key whose prefix is unknown', async () => {
    const { key } = generateApiKey(); // never stored
    const { context } = contextFor(`Bearer ${key}`);

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects a revoked key', async () => {
    const { key } = issueKey({ revokedAt: new Date() });
    const { context } = contextFor(`Bearer ${key}`);

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects the right prefix with the wrong secret', async () => {
    const { key } = issueKey();
    const forged = `${key.slice(0, -1)}${key.endsWith('A') ? 'B' : 'A'}`;
    const { context } = contextFor(`Bearer ${forged}`);

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('lets a request through to a @Public route without credentials', async () => {
    const { request, context } = contextFor(undefined, 'open');

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.tenantId).toBeUndefined();
  });

  describe('dashboard tokens', () => {
    const tokenFor = async (tenantId: string, now?: Date) =>
      (await tokens.issue({ userId: 'user-1', tenantId }, now)).token;

    it("admits a valid token and records the claim's tenant on the request", async () => {
      const { request, context } = contextFor(
        `Bearer ${await tokenFor('tenant-b')}`,
      );

      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(request.tenantId).toBe('tenant-b');
    });

    it.each([
      {
        name: 'an expired token',
        token: () => tokenFor('tenant-b', new Date(Date.now() - 2 * 3600_000)),
      },
      {
        name: 'a token signed with another secret',
        token: async () =>
          (
            await new DashboardTokens(
              'another-secret-that-is-32-chars-long',
            ).issue({ userId: 'user-1', tenantId: 'tenant-b' })
          ).token,
      },
      {
        name: 'a token whose tenant was swapped',
        token: async () => {
          const [header, payload, signature] = (
            await tokenFor('tenant-b')
          ).split('.');
          const claims = JSON.parse(
            Buffer.from(payload ?? '', 'base64url').toString(),
          ) as Record<string, unknown>;
          const swapped = Buffer.from(
            JSON.stringify({ ...claims, tenant_id: 'tenant-c' }),
          ).toString('base64url');
          return `${header}.${swapped}.${signature}`;
        },
      },
      { name: 'garbage', token: async () => 'not-a-token' },
    ])('refuses $name', async ({ token }) => {
      const { request, context } = contextFor(`Bearer ${await token()}`);

      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(request.tenantId).toBeUndefined();
    });

    it('refuses a valid token on an API-key-only route, which still takes a key', async () => {
      const token = contextFor(
        `Bearer ${await tokenFor('tenant-b')}`,
        'machinesOnly',
      );
      const { key } = issueKey();
      const apiKey = contextFor(`Bearer ${key}`, 'machinesOnly');

      await expect(guard.canActivate(token.context)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      await expect(guard.canActivate(apiKey.context)).resolves.toBe(true);
    });

    it('gives a refused token and a refused key the same message', async () => {
      const badToken = await refusal(contextFor('Bearer not-a-token').context);
      const badKey = await refusal(
        contextFor(`Bearer ${generateApiKey().key}`).context,
      );
      const missing = await refusal(contextFor(undefined).context);

      expect(badToken).toBeInstanceOf(UnauthorizedException);
      const message = (badToken as Error).message;
      expect(message).toBe('Invalid or missing credentials');
      expect((badKey as Error).message).toBe(message);
      expect((missing as Error).message).toBe(message);
    });
  });
});
