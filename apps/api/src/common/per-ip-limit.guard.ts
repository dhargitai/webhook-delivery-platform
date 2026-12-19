import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type IpLimitKind, IpRateLimiter } from '@wdp/core';
import { IpRateLimitedError } from '@wdp/domain';
import type { Request } from 'express';

const PER_IP_LIMIT = 'perIpLimit';

/** Limits the route per visitor's IP address, under the limit of `kind`. */
export const PerIpLimit = (kind: IpLimitKind) =>
  SetMetadata(PER_IP_LIMIT, kind);

export interface PerIpLimits {
  /** How many of each a visitor's IP may make per window. */
  limits: Record<IpLimitKind, number>;
  windowSeconds: number;
}

export const PER_IP_LIMITS = Symbol('PER_IP_LIMITS');

/**
 * The public demo's limits per visitor, on the routes marked `@PerIpLimit`.
 * The address is Express's `request.ip`: the socket's, or with
 * `TRUSTED_PROXY_HOPS` set, the one the trusted proxies forwarded, so a
 * visitor cannot pick their own with an `X-Forwarded-For` header.
 */
@Injectable()
export class PerIpLimitGuard implements CanActivate {
  constructor(
    private readonly limiter: IpRateLimiter,
    private readonly reflector: Reflector,
    @Inject(PER_IP_LIMITS) private readonly settings: PerIpLimits,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const kind = this.reflector.getAllAndOverride<IpLimitKind | undefined>(
      PER_IP_LIMIT,
      [context.getHandler(), context.getClass()],
    );
    if (kind === undefined) return true;
    const { ip } = context.switchToHttp().getRequest<Request>();
    if (ip === undefined) {
      throw new Error('the request has no address to limit by');
    }
    const answer = await this.limiter.take(
      kind,
      ip,
      this.settings.limits[kind],
      this.settings.windowSeconds,
    );
    if (!answer.allowed) throw new IpRateLimitedError(answer.retryAfterSeconds);
    return true;
  }
}
