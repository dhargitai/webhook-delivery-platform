import { Global, Module } from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import { REDIS } from '@wdp/common';
import { GuestQuota, RedisGuestQuota } from '@wdp/core';
import type { Redis } from 'ioredis';
import { demoConfig } from '../config/demo.config.js';

/**
 * The public demo guests' quotas, global: sign-in opens them, and the event,
 * endpoint and scene-run routes count against them.
 */
@Global()
@Module({
  providers: [
    {
      provide: GuestQuota,
      inject: [REDIS, demoConfig.KEY],
      useFactory: (redis: Redis, demo: ConfigType<typeof demoConfig>) =>
        new RedisGuestQuota(redis, `${demo.redisPrefix}quota:`),
    },
  ],
  exports: [GuestQuota],
})
export class GuestQuotaModule {}
