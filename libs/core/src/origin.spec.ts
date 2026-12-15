import { describe, expect, it } from 'vitest';
import { parseOrigin } from './origin.js';

describe('parseOrigin', () => {
  it.each([
    'http://localhost:5173',
    'https://dashboard.example.com',
    'https://dashboard.example.com:8443',
  ])('accepts the bare origin %s as it is', (origin) => {
    expect(parseOrigin(origin)).toBe(origin);
  });

  // A browser sends the origin with no trailing slash, path or query, and the
  // CORS check compares strings: any of these would never match.
  it.each([
    { name: 'a trailing slash', value: 'http://localhost:5173/' },
    { name: 'a path', value: 'http://localhost:5173/app' },
    { name: 'a query', value: 'http://localhost:5173?x=1' },
    { name: 'userinfo', value: 'http://user@localhost:5173' },
    { name: 'an upper-case host', value: 'http://LOCALHOST:5173' },
    { name: 'a default port spelled out', value: 'https://example.com:443' },
    { name: 'a scheme that is not http(s)', value: 'ftp://example.com' },
    { name: 'something that is not a URL', value: 'localhost:5173' },
    { name: 'an empty value', value: '' },
  ])('refuses $name', ({ value }) => {
    expect(() => parseOrigin(value)).toThrow(/origin/);
  });
});
