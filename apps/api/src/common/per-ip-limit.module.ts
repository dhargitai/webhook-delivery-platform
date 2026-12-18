import { Module } from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { REDIS } from '@wdp/common';
import { IpRateLimiter, RedisIpRateLimiter } from '@wdp/core';
import type { Redis } from 'ioredis';
import { demoConfig } from '../config/demo.config.js';
import {
  PER_IP_LIMITS,
  PerIpLimitGuard,
  type PerIpLimits,
} from './per-ip-limit.guard.js';

/** The per-visitor limits: global, acting on the routes marked @PerIpLimit. */
@Module({
  providers: [
    {
      provide: IpRateLimiter,
      inject: [REDIS, demoConfig.KEY],
      useFactory: (redis: Redis, demo: ConfigType<typeof demoConfig>) =>
        new RedisIpRateLimiter(redis, `${demo.redisPrefix}ip:`),
    },
    {
      provide: PER_IP_LIMITS,
      inject: [demoConfig.KEY],
      useFactory: (demo: ConfigType<typeof demoConfig>): PerIpLimits => ({
        limits: demo.ipLimits,
        windowSeconds: 3600,
      }),
    },
    // Global, like the authentication guard; it acts on marked routes only.
    { provide: APP_GUARD, useClass: PerIpLimitGuard },
  ],
})
export class PerIpLimitModule {}
