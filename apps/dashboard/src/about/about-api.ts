import { z } from 'zod';
import { ApiError, type ApiClient } from '../api/api-client.js';

const contactSchema = z.object({ email: z.string() });

export type Contact = z.output<typeof contactSchema>;

/**
 * The deployment's contact address, which the API gives only to a signed-in
 * visitor; null when it has none configured (404).
 */
export async function getContact(client: ApiClient): Promise<Contact | null> {
  try {
    return await client.get('/about/contact', contactSchema);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}
