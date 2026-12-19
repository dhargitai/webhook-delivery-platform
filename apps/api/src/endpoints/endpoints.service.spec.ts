import { randomBytes } from 'node:crypto';
import {
  type CircuitStatus,
  EnvKeyProvider,
  type HostResolver,
  SECRET_ROTATION_OVERLAP_SECONDS,
  type SealedSecret,
  SecretCipher,
  secretAad,
  SsrfGuard,
} from '@wdp/core';
import {
  CircuitStatusUnavailableError,
  EndpointNotFoundError,
  GuestQuotaExceededError,
  SecretRotationInProgressError,
  UrlNotAllowedError,
} from '@wdp/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { CircuitStatusReader } from './circuit-status.reader.js';
import {
  type Endpoint,
  type EndpointChanges,
  EndpointsRepository,
  type NewEndpoint,
  type SecretRotation,
} from './endpoints.repository.js';
import { EndpointsService } from './endpoints.service.js';

/** In-memory repository that applies the same tenant scoping as the real one. */
class FakeEndpointsRepository extends EndpointsRepository {
  readonly endpoints = new Map<string, Endpoint>();
  readonly subscriptions = new Map<string, string[]>();
  /** What the service handed over, by endpoint id. Never part of an `Endpoint`. */
  readonly secrets = new Map<string, SealedSecret>();
  /** The secret kept through a rotation's overlap, by endpoint id. */
  readonly previous = new Map<
    string,
    { secret: SealedSecret; expiresAt: Date }
  >();
  /** The overlap each rotation was asked for, in seconds. */
  readonly overlaps: number[] = [];
  /** Tenants that are public demo guests; only they have an endpoint limit. */
  readonly guests = new Set<string>();
  now = new Date('2026-11-28T12:00:00Z');
  private counter = 0;

  async create(
    tenantId: string,
    id: string,
    input: NewEndpoint,
    signingSecret: SealedSecret,
    { guestLimit }: { guestLimit?: number } = {},
  ): Promise<Endpoint> {
    const owned = [...this.endpoints.values()].filter(
      (endpoint) => endpoint.tenantId === tenantId,
    ).length;
    if (
      guestLimit !== undefined &&
      this.guests.has(tenantId) &&
      owned >= guestLimit
    ) {
      throw new GuestQuotaExceededError('endpoints', guestLimit);
    }
    this.counter += 1;
    const endpoint: Endpoint = {
      id,
      tenantId,
      url: input.url,
      description: input.description,
      status: 'active',
      createdAt: new Date(2026, 0, this.counter),
    };
    this.endpoints.set(endpoint.id, endpoint);
    this.secrets.set(endpoint.id, signingSecret);
    return endpoint;
  }

  async rotateSecret(
    tenantId: string,
    id: string,
    next: SealedSecret,
    overlapSeconds: number,
  ): Promise<SecretRotation> {
    this.overlaps.push(overlapSeconds);
    const current = this.secrets.get(id);
    if ((await this.find(tenantId, id)) === null || current === undefined) {
      return { kind: 'not_found' };
    }
    const live = this.previous.get(id);
    if (live !== undefined && live.expiresAt > this.now) {
      return { kind: 'in_progress', until: live.expiresAt };
    }
    const expiresAt = new Date(this.now.getTime() + overlapSeconds * 1000);
    this.previous.set(id, { secret: current, expiresAt });
    this.secrets.set(id, next);
    return { kind: 'rotated', previousExpiresAt: expiresAt };
  }

  async list(tenantId: string): Promise<Endpoint[]> {
    return [...this.endpoints.values()].filter((e) => e.tenantId === tenantId);
  }

  async find(tenantId: string, id: string): Promise<Endpoint | null> {
    const endpoint = this.endpoints.get(id);
    return endpoint?.tenantId === tenantId ? endpoint : null;
  }

  async update(
    tenantId: string,
    id: string,
    changes: EndpointChanges,
  ): Promise<Endpoint | null> {
    const endpoint = await this.find(tenantId, id);
    if (endpoint === null) return null;
    const updated = { ...endpoint, ...changes };
    this.endpoints.set(id, updated);
    return updated;
  }

  async delete(tenantId: string, id: string): Promise<boolean> {
    if ((await this.find(tenantId, id)) === null) return false;
    this.endpoints.delete(id);
    this.subscriptions.delete(id);
    return true;
  }

  async replaceSubscriptions(
    tenantId: string,
    id: string,
    eventTypes: string[],
  ): Promise<boolean> {
    if ((await this.find(tenantId, id)) === null) return false;
    this.subscriptions.set(id, eventTypes);
    return true;
  }

  async listSubscriptions(
    tenantId: string,
    id: string,
  ): Promise<string[] | null> {
    if ((await this.find(tenantId, id)) === null) return null;
    return this.subscriptions.get(id) ?? [];
  }
}

/** Answers with a set status, or fails as Redis would; counts the reads. */
class FakeCircuitStatusReader extends CircuitStatusReader {
  answer: CircuitStatus | Error = { state: 'closed' };
  readonly asked: string[] = [];

  async status(endpointId: string): Promise<CircuitStatus> {
    this.asked.push(endpointId);
    if (this.answer instanceof Error) throw this.answer;
    return this.answer;
  }
}

/** A resolver that finds no host, so only literal IP hosts can be refused. */
const unresolvable: HostResolver = () =>
  Promise.reject(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }));

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('EndpointsService', () => {
  let repo: FakeEndpointsRepository;
  let service: EndpointsService;
  let circuits: FakeCircuitStatusReader;
  const cipher = new SecretCipher(
    new EnvKeyProvider({ kekId: 'v1', key: randomBytes(32) }),
  );

  beforeEach(() => {
    repo = new FakeEndpointsRepository();
    circuits = new FakeCircuitStatusReader();
    service = new EndpointsService(
      repo,
      new SsrfGuard({ resolve: unresolvable }),
      cipher,
      circuits,
      2,
    );
  });

  const input = { url: 'https://hooks.acme.test/in', description: null };
  const create = async (tenantId: string) =>
    (await service.create(tenantId, input)).endpoint;

  it('creates an active endpoint owned by the tenant', async () => {
    const { endpoint } = await service.create('tenant-a', input);

    expect(endpoint).toMatchObject({
      tenantId: 'tenant-a',
      url: 'https://hooks.acme.test/in',
      description: null,
      status: 'active',
    });
  });

  describe("a public demo guest's endpoint limit", () => {
    it('refuses a guest at its limit of endpoints alive', async () => {
      repo.guests.add('guest');
      await create('guest');
      await create('guest');

      const refused = service.create('guest', input);

      await expect(refused).rejects.toBeInstanceOf(GuestQuotaExceededError);
      await expect(refused).rejects.toMatchObject({
        kind: 'endpoints',
        limit: 2,
      });
      expect(repo.endpoints.size).toBe(2);
    });

    it('frees a place when the guest deletes an endpoint', async () => {
      repo.guests.add('guest');
      const first = await create('guest');
      await create('guest');

      await service.delete('guest', first.id);

      await expect(create('guest')).resolves.toMatchObject({
        tenantId: 'guest',
      });
    });

    it('leaves a tenant that is not a guest without a limit', async () => {
      for (let i = 0; i < 3; i++) await create('tenant-a');

      expect(repo.endpoints.size).toBe(3);
    });
  });

  describe('target check', () => {
    it('refuses a URL whose host resolves to a blocked address, and stores nothing', async () => {
      const guarded = new EndpointsService(
        repo,
        new SsrfGuard({
          resolve: () => Promise.resolve([{ address: '10.0.0.5', family: 4 }]),
        }),
        cipher,
        circuits,
        2,
      );

      const refused = guarded.create('tenant-a', input);

      await expect(refused).rejects.toBeInstanceOf(UrlNotAllowedError);
      await expect(refused).rejects.toMatchObject({
        reason:
          'hooks.acme.test resolves to 10.0.0.5, which is private network (RFC 1918)',
      });
      expect(repo.endpoints.size).toBe(0);
    });

    it('refuses a literal IP host that is not public', async () => {
      await expect(
        service.create('tenant-a', {
          url: 'https://169.254.169.254/',
          description: null,
        }),
      ).rejects.toMatchObject({ reason: '169.254.169.254 is link-local' });
      expect(repo.endpoints.size).toBe(0);
    });

    it('creates an endpoint whose host does not resolve yet', async () => {
      await expect(service.create('tenant-a', input)).resolves.toMatchObject({
        endpoint: { url: input.url },
      });
    });
  });

  describe('signing secret', () => {
    it('hands out the secret it stored, sealed, for the endpoint', async () => {
      const { endpoint, secret } = await service.create('tenant-a', input);
      const stored = repo.secrets.get(endpoint.id);

      expect(secret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
      expect(stored?.ciphertext.includes(Buffer.from(secret))).toBe(false);
      await expect(
        stored && cipher.open(stored, secretAad('tenant-a', endpoint.id)),
      ).resolves.toBe(secret);
    });

    it('binds the stored secret to its own tenant and endpoint', async () => {
      const first = await service.create('tenant-a', input);
      const second = await service.create('tenant-a', input);
      const stored = repo.secrets.get(first.endpoint.id);
      if (stored === undefined) throw new Error('nothing stored');

      await expect(
        cipher.open(stored, secretAad('tenant-a', second.endpoint.id)),
      ).rejects.toThrow();
      await expect(
        cipher.open(stored, secretAad('tenant-b', first.endpoint.id)),
      ).rejects.toThrow();
    });

    it('creates every endpoint under a fresh UUID of its own', async () => {
      const first = await service.create('tenant-a', input);
      const second = await service.create('tenant-a', input);

      expect(first.endpoint.id).toMatch(UUID);
      expect(second.endpoint.id).toMatch(UUID);
      expect(first.endpoint.id).not.toBe(second.endpoint.id);
    });

    it('gives every endpoint its own secret', async () => {
      const first = await service.create('tenant-a', input);
      const second = await service.create('tenant-a', input);

      expect(first.secret).not.toBe(second.secret);
    });

    it('never exposes the secret when reading', async () => {
      const { endpoint, secret } = await service.create('tenant-a', input);

      const found = await service.get('tenant-a', endpoint.id);
      const listed = await service.list('tenant-a');

      expect(JSON.stringify([found, listed])).not.toContain(secret);
    });
  });

  describe('rotateSecret', () => {
    it('hands out a new secret and stores it sealed for the endpoint', async () => {
      const created = await service.create('tenant-a', input);

      const rotated = await service.rotateSecret(
        'tenant-a',
        created.endpoint.id,
      );

      expect(rotated.secret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
      expect(rotated.secret).not.toBe(created.secret);
      const stored = repo.secrets.get(created.endpoint.id);
      await expect(
        stored &&
          cipher.open(stored, secretAad('tenant-a', created.endpoint.id)),
      ).resolves.toBe(rotated.secret);
    });

    it('keeps the old secret for the 24 h overlap and says when it ends', async () => {
      const endpoint = await create('tenant-a');

      const rotated = await service.rotateSecret('tenant-a', endpoint.id);

      expect(repo.overlaps).toEqual([SECRET_ROTATION_OVERLAP_SECONDS]);
      expect(SECRET_ROTATION_OVERLAP_SECONDS).toBe(24 * 60 * 60);
      expect(rotated.previousExpiresAt).toEqual(
        repo.previous.get(endpoint.id)?.expiresAt,
      );
    });

    it('refuses a second rotation while the overlap lasts, saying until when', async () => {
      const endpoint = await create('tenant-a');
      const first = await service.rotateSecret('tenant-a', endpoint.id);

      const second = service.rotateSecret('tenant-a', endpoint.id);

      await expect(second).rejects.toBeInstanceOf(
        SecretRotationInProgressError,
      );
      await expect(second).rejects.toMatchObject({
        until: first.previousExpiresAt,
      });
    });

    it('throws not found for an unknown endpoint id', async () => {
      await expect(
        service.rotateSecret('tenant-a', 'nope'),
      ).rejects.toBeInstanceOf(EndpointNotFoundError);
    });
  });

  it("lists only the tenant's own endpoints", async () => {
    const mine = await create('tenant-a');
    await create('tenant-b');

    expect(await service.list('tenant-a')).toEqual([mine]);
  });

  describe('reaching another tenant’s endpoint', () => {
    it.each([
      {
        name: 'get',
        act: (s: EndpointsService, id: string) => s.get('tenant-b', id),
      },
      {
        name: 'delete',
        act: (s: EndpointsService, id: string) => s.delete('tenant-b', id),
      },
      {
        name: 'replaceSubscriptions',
        act: (s: EndpointsService, id: string) =>
          s.replaceSubscriptions('tenant-b', id, ['x']),
      },
      {
        name: 'listSubscriptions',
        act: (s: EndpointsService, id: string) =>
          s.listSubscriptions('tenant-b', id),
      },
      {
        name: 'rotateSecret',
        act: (s: EndpointsService, id: string) =>
          s.rotateSecret('tenant-b', id),
      },
      {
        name: 'update',
        act: (s: EndpointsService, id: string) =>
          s.update('tenant-b', id, { status: 'disabled' }),
      },
    ])(
      '$name throws not found and leaves the endpoint alone',
      async ({ act }) => {
        const owned = await create('tenant-a');
        await service.replaceSubscriptions('tenant-a', owned.id, [
          'invoice.paid',
        ]);

        await expect(act(service, owned.id)).rejects.toBeInstanceOf(
          EndpointNotFoundError,
        );

        expect(await service.get('tenant-a', owned.id)).toEqual(owned);
        expect(await service.listSubscriptions('tenant-a', owned.id)).toEqual([
          'invoice.paid',
        ]);
      },
    );
  });

  it('throws not found for an unknown endpoint id', async () => {
    await expect(service.get('tenant-a', 'nope')).rejects.toBeInstanceOf(
      EndpointNotFoundError,
    );
  });

  describe('update', () => {
    it('changes only the fields given and returns the endpoint', async () => {
      const endpoint = (
        await service.create('tenant-a', { ...input, description: 'billing' })
      ).endpoint;

      const updated = await service.update('tenant-a', endpoint.id, {
        status: 'disabled',
      });

      expect(updated).toEqual({ ...endpoint, status: 'disabled' });
      expect(await service.get('tenant-a', endpoint.id)).toEqual(updated);
    });

    it('clears the description when given null', async () => {
      const endpoint = (
        await service.create('tenant-a', { ...input, description: 'billing' })
      ).endpoint;

      const updated = await service.update('tenant-a', endpoint.id, {
        description: null,
      });

      expect(updated).toEqual({ ...endpoint, description: null });
    });

    it('throws not found for an unknown endpoint id', async () => {
      await expect(
        service.update('tenant-a', 'nope', { status: 'active' }),
      ).rejects.toBeInstanceOf(EndpointNotFoundError);
    });
  });

  it('deletes an endpoint together with its subscriptions', async () => {
    const endpoint = await create('tenant-a');
    await service.replaceSubscriptions('tenant-a', endpoint.id, ['x']);

    await service.delete('tenant-a', endpoint.id);

    await expect(service.get('tenant-a', endpoint.id)).rejects.toBeInstanceOf(
      EndpointNotFoundError,
    );
    expect(repo.subscriptions.has(endpoint.id)).toBe(false);
  });

  describe('replaceSubscriptions', () => {
    it('stores each event type once, sorted', async () => {
      const endpoint = await create('tenant-a');

      const result = await service.replaceSubscriptions(
        'tenant-a',
        endpoint.id,
        ['invoice.paid', 'card.moved', 'invoice.paid'],
      );

      expect(result).toEqual(['card.moved', 'invoice.paid']);
      expect(repo.subscriptions.get(endpoint.id)).toEqual([
        'card.moved',
        'invoice.paid',
      ]);
    });

    it('replaces the previous set instead of adding to it', async () => {
      const endpoint = await create('tenant-a');
      await service.replaceSubscriptions('tenant-a', endpoint.id, ['a', 'b']);

      await service.replaceSubscriptions('tenant-a', endpoint.id, ['c']);

      expect(await service.listSubscriptions('tenant-a', endpoint.id)).toEqual([
        'c',
      ]);
    });

    it('clears every subscription when given an empty list', async () => {
      const endpoint = await create('tenant-a');
      await service.replaceSubscriptions('tenant-a', endpoint.id, ['a']);

      await service.replaceSubscriptions('tenant-a', endpoint.id, []);

      expect(await service.listSubscriptions('tenant-a', endpoint.id)).toEqual(
        [],
      );
    });
  });

  describe('circuit', () => {
    it("returns the breaker's status for the tenant's endpoint", async () => {
      const endpoint = await create('tenant-a');
      const open: CircuitStatus = {
        state: 'open',
        level: 2,
        openUntil: new Date('2026-12-09T10:00:00.000Z'),
      };
      circuits.answer = open;

      expect(await service.circuit('tenant-a', endpoint.id)).toEqual(open);
      expect(circuits.asked).toEqual([endpoint.id]);
    });

    it("refuses another tenant's or an unknown endpoint without reading its circuit", async () => {
      const endpoint = await create('tenant-a');

      await expect(
        service.circuit('tenant-b', endpoint.id),
      ).rejects.toBeInstanceOf(EndpointNotFoundError);
      await expect(
        service.circuit('tenant-a', '00000000-0000-4000-8000-000000000000'),
      ).rejects.toBeInstanceOf(EndpointNotFoundError);
      expect(circuits.asked).toEqual([]);
    });

    it('reports the status as unavailable when the breaker cannot be read', async () => {
      const endpoint = await create('tenant-a');
      const outage = new Error('Connection is closed.');
      circuits.answer = outage;

      const read = service.circuit('tenant-a', endpoint.id);

      await expect(read).rejects.toBeInstanceOf(CircuitStatusUnavailableError);
      await expect(read).rejects.toMatchObject({ cause: outage });
    });
  });
});
