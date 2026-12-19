import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER } from '@nestjs/core';
import { AboutModule } from './about/about.module.js';
import { AttemptsModule } from './attempts/attempts.module.js';
import { AuthModule } from './auth/auth.module.js';
import { PerIpLimitModule } from './common/per-ip-limit.module.js';
import { ProblemDetailsFilter } from './common/problem-details.filter.js';
import { aboutConfig } from './config/about.config.js';
import { appConfig } from './config/app.config.js';
import { authConfig } from './config/auth.config.js';
import { databaseConfig } from './config/database.config.js';
import { demoConfig } from './config/demo.config.js';
import { envSchema } from './config/env.schema.js';
import { ingestConfig } from './config/ingest.config.js';
import { mongoConfig } from './config/mongo.config.js';
import { redisConfig } from './config/redis.config.js';
import { secretsConfig } from './config/secrets.config.js';
import { ssrfConfig } from './config/ssrf.config.js';
import { DemoModule } from './demo/demo.module.js';
import { EndpointsModule } from './endpoints/endpoints.module.js';
import { EventsModule } from './events/events.module.js';
import { GuestQuotaModule } from './guests/guest-quota.module.js';
import { GuestsModule } from './guests/guests.module.js';
import { InfrastructureModule } from './infrastructure/infrastructure.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [
        appConfig,
        databaseConfig,
        redisConfig,
        mongoConfig,
        ingestConfig,
        ssrfConfig,
        secretsConfig,
        authConfig,
        demoConfig,
        aboutConfig,
      ],
      validationSchema: envSchema,
    }),
    InfrastructureModule,
    GuestQuotaModule,
    AuthModule,
    PerIpLimitModule,
    EndpointsModule,
    EventsModule,
    AttemptsModule,
    GuestsModule,
    DemoModule,
    AboutModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: ProblemDetailsFilter }],
})
export class AppModule {}
