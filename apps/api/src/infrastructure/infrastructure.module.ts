import { Module } from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import { DatabaseModule, MongoModule, RedisModule } from '@wdp/common';
import { databaseConfig } from '../config/database.config.js';
import { mongoConfig } from '../config/mongo.config.js';
import { redisConfig } from '../config/redis.config.js';

/**
 * The connections the API's modules share, all from `@wdp/common`: the
 * database as `DATABASE`, Redis as `REDIS` and MongoDB (the attempt log) as
 * `MONGO`. Each is global, so any module can inject it, and each closes itself
 * when the app shuts down. MongoDB connects on its first query, so the API
 * boots and takes events while it is down.
 */
@Module({
  imports: [
    DatabaseModule.forRootAsync({
      inject: [databaseConfig.KEY],
      url: (config: ConfigType<typeof databaseConfig>) => config.url,
    }),
    RedisModule.forRootAsync({
      inject: [redisConfig.KEY],
      url: (config: ConfigType<typeof redisConfig>) => config.url,
    }),
    MongoModule.forRootAsync({
      inject: [mongoConfig.KEY],
      url: (config: ConfigType<typeof mongoConfig>) => config.url,
    }),
  ],
})
export class InfrastructureModule {}
