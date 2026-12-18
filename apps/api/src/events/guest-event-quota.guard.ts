import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import { GuestQuota } from '@wdp/core';
import { GuestQuotaExceededError } from '@wdp/domain';
import type { AuthenticatedRequest } from '../auth/authenticated-request.js';

/** How many events, replays included, a public demo guest may send. */
export const GUEST_EVENT_LIMIT = Symbol('GUEST_EVENT_LIMIT');

/**
 * A public demo guest's event quota, on the routes that make deliveries:
 * events and replays. After the ingest rate limit, so a request it turns away
 * uses up no place. A tenant that is not a guest passes untouched.
 */
@Injectable()
export class GuestEventQuotaGuard implements CanActivate {
  constructor(
    private readonly quota: GuestQuota,
    @Inject(GUEST_EVENT_LIMIT) private readonly limit: number,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { tenantId } = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    if (tenantId === undefined) {
      throw new Error('GuestEventQuotaGuard ran before authentication');
    }
    if (
      (await this.quota.take(tenantId, 'events', this.limit)) === 'exceeded'
    ) {
      throw new GuestQuotaExceededError('events', this.limit);
    }
    return true;
  }
}
