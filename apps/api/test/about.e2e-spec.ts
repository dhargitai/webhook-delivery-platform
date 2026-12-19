import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './support/test-app.js';

const EMAIL = 'someone@example.test';

/**
 * The About page's contact address: kept out of the repository and the
 * dashboard's bundle, so the API gives it only to a signed-in visitor, which
 * on the public demo means someone who came through an invite link.
 */
describe('GET /v1/about/contact (e2e)', () => {
  describe('with CONTACT_EMAIL set', () => {
    let t: TestApp;

    beforeAll(async () => {
      t = await startTestApp({
        CONTACT_EMAIL: EMAIL,
        DEMO_INVITE_CODES: 'about-invite',
      });
    });

    afterAll(async () => {
      await t.close();
    });

    const contact = (token?: string) => {
      const req = request(t.app.getHttpServer()).get('/v1/about/contact');
      if (token !== undefined) req.set('Authorization', `Bearer ${token}`);
      return req.send();
    };

    it('gives the address to a guest signed in from an invite link', async () => {
      const signedIn = await request(t.app.getHttpServer())
        .post('/v1/auth/guests')
        .send({ invite: 'about-invite' })
        .expect(201);

      const res = await contact(String(signedIn.body.access_token));

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ email: EMAIL });
    });

    it('refuses a visitor who is not signed in, without the address', async () => {
      const res = await contact();

      expect(res.status).toBe(401);
      expect(JSON.stringify(res.body)).not.toContain(EMAIL);
    });
  });

  describe('without CONTACT_EMAIL', () => {
    let t: TestApp;

    beforeAll(async () => {
      t = await startTestApp({ CONTACT_EMAIL: '' });
    });

    afterAll(async () => {
      await t.close();
    });

    it('answers 404 with a problem, so the page shows no contact', async () => {
      const tenant = await t.seedTenant();

      const res = await request(t.app.getHttpServer())
        .get('/v1/about/contact')
        .set('Authorization', `Bearer ${tenant.key}`)
        .send();

      expect(res.status).toBe(404);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(res.body).toMatchObject({ code: 'CONTACT_NOT_CONFIGURED' });
    });
  });
});
