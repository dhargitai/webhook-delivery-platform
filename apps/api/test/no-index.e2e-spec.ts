import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './support/test-app.js';

/**
 * The public demo is shared by invite only: nothing it serves should end up
 * in a search engine, the API's answers included.
 */
describe('search engines and the API (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  it.each(['/v1/about/contact', '/v1/endpoints', '/v1/no-such-route'])(
    'asks crawlers not to index %s',
    async (path) => {
      const res = await request(t.app.getHttpServer()).get(path).send();

      expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    },
  );
});
