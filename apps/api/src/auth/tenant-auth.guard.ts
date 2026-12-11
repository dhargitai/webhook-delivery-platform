import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DashboardTokens, parseApiKey, verifyApiKey } from '@wdp/core';
import { API_KEY_ONLY } from './api-key-only.decorator.js';
import { ApiKeyRepository } from './api-key.repository.js';
import type { AuthenticatedRequest } from './authenticated-request.js';
import { IS_PUBLIC } from './public.decorator.js';

const BEARER = /^Bearer (\S+)$/i;

/**
 * Global guard: every route needs a bearer credential unless it opts out with
 * `@Public()`. The credential is an API key (an integration) or, except on
 * `@ApiKeyOnly()` routes, a dashboard access token (a user). Either way the
 * request then carries the tenant it belongs to as `tenantId`; a token's
 * tenant comes from its signed claim, never from the request.
 */
@Injectable()
export class TenantAuthGuard implements CanActivate {
  constructor(
    private readonly keys: ApiKeyRepository,
    private readonly tokens: DashboardTokens,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets) === true
    ) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const credential = BEARER.exec(request.headers.authorization ?? '')?.[1];
    if (credential === undefined) {
      throw this.unauthorized();
    }

    const apiKeyOnly =
      this.reflector.getAllAndOverride<boolean>(API_KEY_ONLY, targets) === true;
    const tenantId = await this.tenantOf(credential, apiKeyOnly);
    if (tenantId === null) {
      throw this.unauthorized();
    }

    request.tenantId = tenantId;
    return true;
  }

  /** The tenant the credential belongs to, or null when it is refused. */
  private async tenantOf(
    credential: string,
    apiKeyOnly: boolean,
  ): Promise<string | null> {
    // The two kinds never overlap: an API key has a fixed `whk_` shape, which
    // a JWT (three base64url parts joined by dots) cannot match.
    if (parseApiKey(credential) !== null) {
      return this.tenantOfApiKey(credential);
    }
    if (apiKeyOnly) {
      return null;
    }
    const claims = await this.tokens.verify(credential);
    return claims?.tenantId ?? null;
  }

  private async tenantOfApiKey(rawKey: string): Promise<string | null> {
    const prefix = parseApiKey(rawKey)?.prefix;
    const record =
      prefix === undefined ? null : await this.keys.findByPrefix(prefix);
    return record !== null &&
      record.revokedAt === null &&
      verifyApiKey(rawKey, record.keyHash)
      ? record.tenantId
      : null;
  }

  // One message for every cause, so a caller cannot tell an unknown key from a
  // revoked one, a wrong secret, an expired token, or a token where only a key
  // is accepted.
  private unauthorized(): UnauthorizedException {
    return new UnauthorizedException('Invalid or missing credentials');
  }
}
