import { describe, expect, it } from 'vitest';
import { defaultUserEmail } from './seed-tenant.js';

describe('defaultUserEmail', () => {
  it.each([
    { tenant: 'demo', email: 'admin@demo.local' },
    { tenant: 'Acme Corp', email: 'admin@acme-corp.local' },
    { tenant: 'load-test-1', email: 'admin@load-test-1.local' },
    { tenant: '  Ünïcode & Co.  ', email: 'admin@n-code-co.local' },
    { tenant: '***', email: 'admin@tenant.local' },
  ])('names the user of "$tenant" $email', ({ tenant, email }) => {
    expect(defaultUserEmail(tenant)).toBe(email);
  });
});
