import {
  type DynamicModule,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { BrokerConnection } from '@wdp/messaging';
import type { ConnectionModuleOptions } from './connection-module-options.js';
import { BROKER } from './tokens.js';

@Injectable()
class BrokerCloser implements OnApplicationShutdown {
  constructor(@Inject(BROKER) private readonly broker: BrokerConnection) {}

  async onApplicationShutdown(): Promise<void> {
    await this.broker.close();
  }
}

export interface BrokerModuleOptions<
  Deps extends unknown[],
> extends ConnectionModuleOptions<Deps> {
  /** Ends the process when the connection is lost. `process.exit` by default. */
  exit?: (code: number) => void;
}

/**
 * The RabbitMQ connection as `BROKER`, global so every module can inject it.
 *
 * It is closed in `onApplicationShutdown`, the last shutdown phase, so the
 * channels opened on it must be closed in an earlier one.
 *
 * A connection lost to the broker or the network ends the process with code
 * 1. Nothing reconnects, and a service left without its connection would sit
 * there doing nothing (the relay failing every publish, the worker consuming
 * nothing) or, with nothing else keeping Node alive, end with code 0, which
 * `restart: on-failure` does not restart. Exiting instead lets the restart
 * policy start the service fresh, connected and with its topology declared
 * again; the broker has already requeued whatever it held unacked.
 */
@Module({})
export class BrokerModule {
  static forRootAsync<Deps extends unknown[]>(
    options: BrokerModuleOptions<Deps>,
  ): DynamicModule {
    const exit = options.exit ?? ((code: number) => process.exit(code));
    return {
      module: BrokerModule,
      global: true,
      providers: [
        {
          provide: BROKER,
          inject: options.inject,
          useFactory: (...deps: Deps) => {
            const logger = new Logger('Broker');
            return BrokerConnection.connect(
              options.url(...deps),
              (error) => logger.error('broker connection error', error.stack),
              (error) => {
                logger.fatal(
                  'broker connection lost, exiting so the service restarts',
                  error?.stack ?? 'closed without an error',
                );
                exit(1);
              },
            );
          },
        },
        BrokerCloser,
      ],
      exports: [BROKER],
    };
  }
}
