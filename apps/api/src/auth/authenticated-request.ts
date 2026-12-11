import type { Request } from 'express';

/** A request that has passed the TenantAuthGuard carries the tenant of its API key or token. */
export interface AuthenticatedRequest extends Request {
  tenantId?: string;
}
