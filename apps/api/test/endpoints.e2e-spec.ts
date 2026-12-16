import { randomUUID } from 'node:crypto';
import { secretAad } from '@wdp/core';
import { sql } from 'kysely';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './support/test-app.js';

const PROBLEM_JSON = /^application\/problem\+json/;

describe('endpoints and subscriptions (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  const call = (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    key: string | null,
    body?: object,
  ) => {
    const req = request(t.app.getHttpServer())[method](`/v1${path}`);
    if (key !== null) req.set('Authorization', `Bearer ${key}`);
    return body === undefined ? req : req.send(body);
  };

  const createEndpoint = async (
    key: string,
    url = 'https://hooks.acme.test/in',
  ) => {
    const res = await call('post', '/endpoints', key, { url });
    expect(res.status).toBe(201);
    return res.body as { id: string };
  };

  it('registers an endpoint, subscribes it, lists it and deletes it', async () => {
    const { key } = await t.seedTenant();

    const created = await call('post', '/endpoints', key, {
      url: 'https://hooks.acme.test/in',
      description: 'billing',
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      url: 'https://hooks.acme.test/in',
      description: 'billing',
      status: 'active',
    });
    expect(new Date(created.body.created_at).toString()).not.toBe(
      'Invalid Date',
    );
    const id = created.body.id as string;

    const subscribed = await call(
      'put',
      `/endpoints/${id}/subscriptions`,
      key,
      {
        event_types: ['invoice.paid', 'invoice.failed', 'invoice.paid'],
      },
    );
    expect(subscribed.status).toBe(200);
    expect(subscribed.body).toEqual({
      event_types: ['invoice.failed', 'invoice.paid'],
    });

    const subscriptions = await call(
      'get',
      `/endpoints/${id}/subscriptions`,
      key,
    );
    expect(subscriptions.body).toEqual({
      event_types: ['invoice.failed', 'invoice.paid'],
    });

    const listed = await call('get', '/endpoints', key);
    expect(listed.body.data.map((e: { id: string }) => e.id)).toEqual([id]);

    const fetched = await call('get', `/endpoints/${id}`, key);
    expect(fetched.status).toBe(200);
    expect(fetched.body.id).toBe(id);

    expect((await call('delete', `/endpoints/${id}`, key)).status).toBe(204);
    expect((await call('get', `/endpoints/${id}`, key)).status).toBe(404);
    expect((await call('get', '/endpoints', key)).body.data).toEqual([]);
  });

  describe('signing secret', () => {
    const SECRET_PATTERN = /^whsec_[A-Za-z0-9+/]{43}=$/;

    it('returns the secret once, when the endpoint is created', async () => {
      const { key } = await t.seedTenant();

      const created = await call('post', '/endpoints', key, {
        url: 'https://hooks.acme.test/in',
      });

      expect(created.status).toBe(201);
      expect(created.body.secret).toMatch(SECRET_PATTERN);
    });

    it('stores no plaintext secret, only one sealed to the endpoint', async () => {
      const { tenantId, key } = await t.seedTenant();
      const created = await call('post', '/endpoints', key, {
        url: 'https://hooks.acme.test/in',
      });
      const secret = created.body.secret as string;

      // The whole row as Postgres renders it: bytea comes out as hex, so the
      // secret's own bytes are searched in hex as well.
      const { rows } = await sql<{ row: string }>`
        SELECT row_to_json(e)::text AS row FROM endpoints e WHERE id = ${created.body.id}
      `.execute(t.db);
      const row = rows[0]?.row ?? '';
      const body = secret.slice('whsec_'.length);
      expect(row).not.toContain(secret);
      expect(row).not.toContain(body);
      expect(row).not.toContain(Buffer.from(body, 'base64').toString('hex'));
      expect(row).not.toContain(Buffer.from(secret).toString('hex'));

      const stored = await t.db
        .selectFrom('endpoints')
        .selectAll()
        .where('id', '=', created.body.id)
        .executeTakeFirstOrThrow();
      expect(stored.signing_secret).toBeNull();
      const {
        secret_kek_id,
        secret_wrapped_dek,
        secret_iv,
        secret_ciphertext,
        secret_tag,
      } = stored;
      if (
        secret_kek_id === null ||
        secret_wrapped_dek === null ||
        secret_iv === null ||
        secret_ciphertext === null ||
        secret_tag === null
      ) {
        throw new Error('no sealed secret stored');
      }
      await expect(
        t.cipher.open(
          {
            kekId: secret_kek_id,
            wrappedDek: secret_wrapped_dek,
            iv: secret_iv,
            ciphertext: secret_ciphertext,
            tag: secret_tag,
          },
          secretAad(tenantId, created.body.id),
        ),
      ).resolves.toBe(secret);
    });

    it('never returns the secret on a later read', async () => {
      const { key } = await t.seedTenant();
      const created = await call('post', '/endpoints', key, {
        url: 'https://hooks.acme.test/in',
      });
      const secret = created.body.secret as string;

      const one = await call('get', `/endpoints/${created.body.id}`, key);
      const all = await call('get', '/endpoints', key);

      expect(one.status).toBe(200);
      expect(all.status).toBe(200);
      expect(JSON.stringify(one.body)).not.toContain(secret);
      expect(JSON.stringify(all.body)).not.toContain(secret);
      expect(one.body).not.toHaveProperty('secret');
    });

    it('gives each endpoint its own secret', async () => {
      const { key } = await t.seedTenant();

      const first = await call('post', '/endpoints', key, {
        url: 'https://hooks.acme.test/in',
      });
      const second = await call('post', '/endpoints', key, {
        url: 'https://hooks.acme.test/in',
      });

      expect(first.body.secret).not.toBe(second.body.secret);
    });
  });

  describe('secret rotation', () => {
    const SECRET_PATTERN = /^whsec_[A-Za-z0-9+/]{43}=$/;
    const DAY_MS = 86_400_000;

    const rotate = (key: string, id: string) =>
      call('post', `/endpoints/${id}/secret-rotations`, key);

    it('returns the new secret once, and when the old one stops signing', async () => {
      const { key } = await t.seedTenant();
      const created = await call('post', '/endpoints', key, {
        url: 'https://hooks.acme.test/in',
      });

      const before = Date.now();
      const rotated = await rotate(key, created.body.id);

      expect(rotated.status).toBe(201);
      expect(rotated.body.secret).toMatch(SECRET_PATTERN);
      expect(rotated.body.secret).not.toBe(created.body.secret);
      const ends = new Date(rotated.body.previous_secret_expires_at).getTime();
      expect(ends).toBeGreaterThanOrEqual(before + DAY_MS - 5_000);
      expect(ends).toBeLessThanOrEqual(Date.now() + DAY_MS + 5_000);
      const read = await call('get', `/endpoints/${created.body.id}`, key);
      expect(JSON.stringify(read.body)).not.toContain(rotated.body.secret);
    });

    it('refuses a second rotation during the overlap with a 409 problem', async () => {
      const { key } = await t.seedTenant();
      const { id } = await createEndpoint(key);
      const first = await rotate(key, id);

      const second = await rotate(key, id);

      expect(second.status).toBe(409);
      expect(second.headers['content-type']).toMatch(PROBLEM_JSON);
      expect(second.body).toMatchObject({
        status: 409,
        code: 'SECRET_ROTATION_IN_PROGRESS',
      });
      expect(second.body.detail).toContain(
        first.body.previous_secret_expires_at,
      );
    });

    it("answers 404 for an unknown id or another tenant's endpoint", async () => {
      const owner = await t.seedTenant();
      const intruder = await t.seedTenant();
      const { id } = await createEndpoint(owner.key);

      const foreign = await rotate(intruder.key, id);
      const unknown = await rotate(owner.key, randomUUID());

      for (const res of [foreign, unknown]) {
        expect(res.status).toBe(404);
        expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
      }
      // The intruder's attempt started no overlap, so the owner can rotate.
      expect((await rotate(owner.key, id)).status).toBe(201);
    });
  });

  it('replaces rather than extends the subscription set', async () => {
    const { key } = await t.seedTenant();
    const { id } = await createEndpoint(key);
    await call('put', `/endpoints/${id}/subscriptions`, key, {
      event_types: ['a', 'b'],
    });

    await call('put', `/endpoints/${id}/subscriptions`, key, {
      event_types: ['c'],
    });

    expect(
      (await call('get', `/endpoints/${id}/subscriptions`, key)).body,
    ).toEqual({ event_types: ['c'] });
  });

  describe('update', () => {
    it('changes the status and the description, and a later read shows it', async () => {
      const { key } = await t.seedTenant();
      const created = await call('post', '/endpoints', key, {
        url: 'https://hooks.acme.test/in',
        description: 'billing',
      });
      const id = String(created.body.id);

      const disabled = await call('patch', `/endpoints/${id}`, key, {
        status: 'disabled',
      });
      expect(disabled.status).toBe(200);
      const { secret: _secret, ...endpoint } = created.body as Record<
        string,
        unknown
      >;
      expect(disabled.body).toEqual({ ...endpoint, status: 'disabled' });

      const cleared = await call('patch', `/endpoints/${id}`, key, {
        description: null,
      });
      expect(cleared.status).toBe(200);
      expect(cleared.body).toMatchObject({
        description: null,
        status: 'disabled',
      });

      const fetched = await call('get', `/endpoints/${id}`, key);
      expect(fetched.body).toEqual(cleared.body);
    });

    it.each([
      { name: 'an empty body', body: {} },
      { name: 'an unknown status', body: { status: 'paused' } },
      { name: 'a new url', body: { url: 'https://other.acme.test/in' } },
    ])('answers 422 for $name, and changes nothing', async ({ body }) => {
      const { key } = await t.seedTenant();
      const { id } = await createEndpoint(key);
      const before = await call('get', `/endpoints/${id}`, key);

      const res = await call('patch', `/endpoints/${id}`, key, body);

      expect(res.status).toBe(422);
      expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
      expect((await call('get', `/endpoints/${id}`, key)).body).toEqual(
        before.body,
      );
    });

    it('answers 400 for an id that is not a UUID and 404 for an unknown one', async () => {
      const { key } = await t.seedTenant();
      const body = { status: 'disabled' };

      expect(
        (await call('patch', '/endpoints/not-a-uuid', key, body)).status,
      ).toBe(400);
      expect(
        (await call('patch', `/endpoints/${randomUUID()}`, key, body)).status,
      ).toBe(404);
    });
  });

  describe('tenant isolation', () => {
    it("answers 404 for every route on another tenant's endpoint", async () => {
      const owner = await t.seedTenant();
      const intruder = await t.seedTenant();
      const { id } = await createEndpoint(owner.key);
      await call('put', `/endpoints/${id}/subscriptions`, owner.key, {
        event_types: ['invoice.paid'],
      });

      const attempts = await Promise.all([
        call('get', `/endpoints/${id}`, intruder.key),
        call('delete', `/endpoints/${id}`, intruder.key),
        call('get', `/endpoints/${id}/subscriptions`, intruder.key),
        call('get', `/endpoints/${id}/circuit`, intruder.key),
        call('put', `/endpoints/${id}/subscriptions`, intruder.key, {
          event_types: ['hijacked'],
        }),
        call('patch', `/endpoints/${id}`, intruder.key, {
          status: 'disabled',
        }),
      ]);

      for (const res of attempts) {
        expect(res.status).toBe(404);
        expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
      }
      const owned = await call('get', `/endpoints/${id}`, owner.key);
      expect(owned.status).toBe(200);
      expect(owned.body.status).toBe('active');
      expect(
        (await call('get', `/endpoints/${id}/subscriptions`, owner.key)).body,
      ).toEqual({ event_types: ['invoice.paid'] });
    });

    it('lists only the callers own endpoints', async () => {
      const a = await t.seedTenant();
      const b = await t.seedTenant();
      const mine = await createEndpoint(a.key);
      await createEndpoint(b.key);

      const listed = await call('get', '/endpoints', a.key);

      expect(listed.body.data.map((e: { id: string }) => e.id)).toEqual([
        mine.id,
      ]);
    });
  });

  describe('validation', () => {
    it.each([
      {
        name: 'plain http',
        url: 'http://hooks.acme.test/in',
        reason: /https/i,
      },
      {
        name: 'credentials in the URL',
        url: 'https://user:pw@hooks.acme.test/in',
        reason: /credentials/i,
      },
      {
        name: 'a disallowed port',
        url: 'https://hooks.acme.test:8080/in',
        reason: /8080/,
      },
      { name: 'a relative URL', url: '/in', reason: /absolute/i },
    ])('answers 422 explaining $name', async ({ url, reason }) => {
      const { key } = await t.seedTenant();

      const res = await call('post', '/endpoints', key, { url });

      expect(res.status).toBe(422);
      expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
      expect(res.body.errors).toEqual([
        expect.objectContaining({
          path: 'url',
          message: expect.stringMatching(reason),
        }),
      ]);
    });

    it.each([
      {
        name: 'a link-local literal host',
        url: 'https://169.254.169.254/',
        reason: /169\.254\.169\.254 is link-local/,
      },
      {
        name: 'a name that resolves to loopback',
        url: 'https://localhost/in',
        reason: /localhost resolves to .*loopback/,
      },
    ])(
      'answers 422 url not allowed for $name, and stores nothing',
      async ({ url, reason }) => {
        const { key } = await t.seedTenant();

        const res = await call('post', '/endpoints', key, { url });

        expect(res.status).toBe(422);
        expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
        expect(res.body).toMatchObject({
          code: 'URL_NOT_ALLOWED',
          detail: expect.stringMatching(reason),
          errors: [{ path: 'url', message: expect.stringMatching(reason) }],
        });
        const listed = await call('get', '/endpoints', key);
        expect(listed.body.data).toEqual([]);
      },
    );

    it('answers 422 for subscription event types that are too many or empty', async () => {
      const { key } = await t.seedTenant();
      const { id } = await createEndpoint(key);

      const tooMany = await call('put', `/endpoints/${id}/subscriptions`, key, {
        event_types: Array.from({ length: 51 }, (_, i) => `t${i}`),
      });
      const empty = await call('put', `/endpoints/${id}/subscriptions`, key, {
        event_types: [''],
      });

      expect(tooMany.status).toBe(422);
      expect(empty.status).toBe(422);
    });

    it('answers 400 for an id that is not a UUID', async () => {
      const { key } = await t.seedTenant();

      const res = await call('get', '/endpoints/not-a-uuid', key);

      expect(res.status).toBe(400);
      expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
    });

    it('answers 404 for a well-formed id that does not exist', async () => {
      const { key } = await t.seedTenant();

      const res = await call('get', `/endpoints/${randomUUID()}`, key);

      expect(res.status).toBe(404);
    });
  });

  it('answers 401 on every route without an API key', async () => {
    const id = randomUUID();

    const responses = await Promise.all([
      call('post', '/endpoints', null, { url: 'https://hooks.acme.test/in' }),
      call('get', '/endpoints', null),
      call('get', `/endpoints/${id}`, null),
      call('delete', `/endpoints/${id}`, null),
      call('patch', `/endpoints/${id}`, null, { status: 'disabled' }),
      call('put', `/endpoints/${id}/subscriptions`, null, { event_types: [] }),
      call('get', `/endpoints/${id}/subscriptions`, null),
    ]);

    expect(responses.map((r) => r.status)).toEqual([
      401, 401, 401, 401, 401, 401, 401,
    ]);
  });
});
