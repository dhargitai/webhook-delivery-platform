import { registerAs } from '@nestjs/config';
import { loadEnv } from './env.schema.js';

/** What the dashboard's About page reads from the API. */
export const aboutConfig = registerAs('about', () => ({
  /** Shown to signed-in visitors only; undefined when not configured. */
  contactEmail: loadEnv().CONTACT_EMAIL,
}));
