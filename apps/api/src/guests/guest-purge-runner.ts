import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { RelayLoop } from '@wdp/core';
import { GuestPurger } from './guest-purger.js';

/** The pause after a failed run, so an outage is not hammered. */
const ERROR_BACKOFF_MS = 60_000;

/**
 * Runs the guest purge for as long as the API runs: a run, then the next at
 * once if it filled a batch, after the interval otherwise. Stopped in
 * `onModuleDestroy`, before the connections close, letting a run in flight
 * finish.
 */
@Injectable()
export class GuestPurgeRunner
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(GuestPurgeRunner.name);
  private readonly loop: RelayLoop;

  constructor(purger: GuestPurger, intervalMs: number) {
    this.loop = new RelayLoop(
      {
        runOnce: async () => {
          const deleted = await purger.runOnce();
          if (deleted > 0)
            this.logger.log('expired guests deleted', { deleted });
          return deleted;
        },
      },
      {
        batchSize: purger.batchSize,
        pollIntervalMs: intervalMs,
        errorBackoffMs: ERROR_BACKOFF_MS,
        onError: (error) =>
          this.logger.error(
            'expired guests could not be deleted, will retry',
            error instanceof Error ? error.stack : String(error),
          ),
      },
    );
  }

  onApplicationBootstrap(): void {
    this.loop.start();
  }

  async onModuleDestroy(): Promise<void> {
    await this.loop.stop();
  }
}
