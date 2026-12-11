import { randomBytes } from 'node:crypto';

/** A fresh random `DASHBOARD_JWT_SECRET` (44 characters, above the 32 required). */
export function testDashboardSecret(): string {
  return randomBytes(32).toString('base64');
}
