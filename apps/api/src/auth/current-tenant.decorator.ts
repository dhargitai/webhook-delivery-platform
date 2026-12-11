import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AuthenticatedRequest } from './authenticated-request.js';

/** The tenant of the current request's API key or dashboard token. */
export const CurrentTenant = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const { tenantId } = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    if (tenantId === undefined) {
      // The global TenantAuthGuard always runs first, so reaching this is a wiring bug.
      throw new Error('CurrentTenant used on a route without authentication');
    }
    return tenantId;
  },
);
