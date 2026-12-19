import type { ConfigType } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { appConfig } from './config/app.config.js';

/** Request body limit: the PRD caps an event payload at 64 KB. */
export const MAX_BODY_SIZE = '64kb';

/**
 * Global setup shared by main.ts and the e2e specs, so tests run the app
 * exactly as production does.
 */
export function configureApp(app: NestExpressApplication): void {
  app.setGlobalPrefix('v1');
  // The public demo is shared by invite only, so nothing it serves belongs in
  // a search engine; every answer says so, errors included.
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  });
  // Express defaults to 100 kb; replace it with the PRD limit.
  app.useBodyParser('json', { limit: MAX_BODY_SIZE });
  const { dashboardOrigin, trustedProxyHops } = app.get<
    ConfigType<typeof appConfig>
  >(appConfig.KEY);
  // Which address `request.ip` is: the socket's with no proxy trusted, else
  // the one that many hops back in X-Forwarded-For. The per-IP limits key by it.
  app.set('trust proxy', trustedProxyHops);
  // Only the dashboard's origin. The browser enforces CORS; a list, not a
  // string, makes the middleware answer only an origin on it, so another
  // origin gets no Access-Control-Allow-Origin at all. No credentials: the
  // dashboard sends its token in Authorization, never in a cookie.
  app.enableCors({
    origin: [dashboardOrigin],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
    // A 429 carries Retry-After, which a script cannot read unless exposed.
    exposedHeaders: ['Retry-After'],
  });
}
