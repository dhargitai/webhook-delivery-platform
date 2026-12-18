import { Global, Module } from '@nestjs/common';
import { REDIS } from '@wdp/common';
import { GuestQuota, RedisGuestQuota } from '@wdp/core';
import type { Redis } from 'ioredis';

/**
 * The public demo guests' quotas, global: sign-in opens them, and the event,
 * endpoint and scene-run routes count against them.
 */
@Global()
@Module({
  providers: [
    {
      provide: GuestQuota,
      inject: [REDIS],
      useFactory: (redis: Redis) => new RedisGuestQuota(redis),
    },
  ],
  exports: [GuestQuota],
})
export class GuestQuotaModule {}
