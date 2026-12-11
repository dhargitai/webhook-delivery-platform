import { registerAs } from '@nestjs/config';
import { loadEnv } from './env.schema.js';

export const authConfig = registerAs('auth', () => ({
  /** Signs and verifies the dashboard's access tokens. */
  dashboardJwtSecret: loadEnv().DASHBOARD_JWT_SECRET,
}));
