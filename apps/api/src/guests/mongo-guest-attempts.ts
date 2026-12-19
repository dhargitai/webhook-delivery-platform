import type { Collection, Document } from 'mongodb';
import { GuestAttempts } from './guest-attempts.js';

/**
 * The attempt log's side of deleting a guest. The log's indexes all start
 * with `tenant_id`, so this reads only the guest's own documents.
 */
export class MongoGuestAttempts extends GuestAttempts {
  constructor(private readonly attempts: Collection<Document>) {
    super();
  }

  async deleteForTenant(tenantId: string): Promise<void> {
    await this.attempts.deleteMany({ tenant_id: tenantId });
  }
}
