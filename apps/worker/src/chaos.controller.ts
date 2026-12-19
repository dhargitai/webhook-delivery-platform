import { createHash, timingSafeEqual } from 'node:crypto';
import {
  Controller,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Post,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import type { Response } from 'express';
import { workerConfig } from './config/worker.config.js';
import { ProcessKiller } from './process-killer.js';

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * The demo's worker crash: scene 2 kills the worker while it holds a job, to
 * show the job is redelivered, not lost. The worker ends its own process, so
 * no container needs the Docker socket. On the worker's internal port, like
 * `/status`, and only while `CHAOS_TOKEN` is set.
 */
@Controller('chaos/kills')
export class ChaosController {
  private readonly token: Buffer | undefined;

  constructor(
    @Inject(workerConfig.KEY)
    config: Pick<ConfigType<typeof workerConfig>, 'chaosToken'>,
    private readonly killer: ProcessKiller,
  ) {
    this.token =
      config.chaosToken === undefined ? undefined : digest(config.chaosToken);
  }

  @Post()
  @HttpCode(202)
  kill(
    @Headers('authorization') authorization: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): void {
    // Without a token the route does not exist, rather than refusing callers.
    if (this.token === undefined) throw new NotFoundException();
    const presented = /^Bearer (.+)$/.exec(authorization ?? '')?.[1];
    // Digests of equal length, so the comparison takes the same time whatever
    // was presented.
    if (
      presented === undefined ||
      !timingSafeEqual(digest(presented), this.token)
    ) {
      throw new UnauthorizedException();
    }
    // After the response is out, so the caller learns the kill was taken.
    res.once('finish', () => this.killer.killSelf());
  }
}
