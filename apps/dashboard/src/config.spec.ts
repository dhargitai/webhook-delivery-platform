import { describe, expect, it } from 'vitest';
import { loadDashboardConfig } from './config.js';

describe('loadDashboardConfig', () => {
  it('defaults to the API and the gateway as Compose publishes them', () => {
    expect(loadDashboardConfig({})).toEqual({
      apiUrl: 'http://localhost:3000',
      gatewayUrl: 'http://localhost:3003',
    });
  });

  it('takes both URLs, without a trailing slash, so paths join cleanly', () => {
    expect(
      loadDashboardConfig({
        VITE_API_URL: 'https://api.example.com/',
        VITE_GATEWAY_URL: 'https://live.example.com',
      }),
    ).toEqual({
      apiUrl: 'https://api.example.com',
      gatewayUrl: 'https://live.example.com',
    });
  });

  it.each([
    { name: 'an API URL that is not a URL', env: { VITE_API_URL: 'api' } },
    {
      name: 'a gateway URL that is not http(s)',
      env: { VITE_GATEWAY_URL: 'ws://localhost:3003' },
    },
    { name: 'an empty API URL', env: { VITE_API_URL: '' } },
  ])('refuses $name', ({ env }) => {
    expect(() => loadDashboardConfig(env)).toThrow();
  });
});
