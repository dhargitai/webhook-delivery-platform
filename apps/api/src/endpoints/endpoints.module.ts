import { Module } from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import { REDIS } from '@wdp/common';
import {
  CircuitBreaker,
  EnvKeyProvider,
  SecretCipher,
  SsrfGuard,
} from '@wdp/core';
import { Redis } from 'ioredis';
import { demoConfig } from '../config/demo.config.js';
import { secretsConfig } from '../config/secrets.config.js';
import { ssrfConfig } from '../config/ssrf.config.js';
import {
  CircuitStatusReader,
  RedisCircuitStatusReader,
} from './circuit-status.reader.js';
import { EndpointsController } from './endpoints.controller.js';
import { EndpointsRepository } from './endpoints.repository.js';
import { EndpointsService, GUEST_ENDPOINT_LIMIT } from './endpoints.service.js';
import { KyselyEndpointsRepository } from './kysely-endpoints.repository.js';

@Module({
  controllers: [EndpointsController],
  providers: [
    EndpointsService,
    { provide: EndpointsRepository, useClass: KyselyEndpointsRepository },
    {
      provide: GUEST_ENDPOINT_LIMIT,
      inject: [demoConfig.KEY],
      useFactory: (demo: ConfigType<typeof demoConfig>) =>
        demo.limits.endpoints,
    },
    {
      // The same allowlist as the URL rules, so the dev mock receiver, which
      // sits on a private address, can still be registered, and in public
      // mode nothing else can.
      provide: SsrfGuard,
      inject: [ssrfConfig.KEY],
      useFactory: (config: ConfigType<typeof ssrfConfig>) =>
        new SsrfGuard(config),
    },
    {
      // Seals each new endpoint's secret under the environment's KEK. The
      // KEK id is stored with every secret, so a later key can sit beside it.
      provide: SecretCipher,
      inject: [secretsConfig.KEY],
      useFactory: (config: ConfigType<typeof secretsConfig>) =>
        new SecretCipher(new EnvKeyProvider({ kekId: 'v1', key: config.kek })),
    },
    {
      // Reads the state the workers' breakers keep in Redis. The thresholds
      // only matter to recording, which the API never does.
      provide: CircuitStatusReader,
      inject: [REDIS],
      useFactory: (redis: Redis) =>
        new RedisCircuitStatusReader(new CircuitBreaker(redis)),
    },
  ],
})
export class EndpointsModule {}
