import { Module } from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import { MONGO } from '@wdp/common';
import { AttemptHistory, MongoAttemptHistory } from '@wdp/core';
import type { MongoClient } from 'mongodb';
import { mongoConfig } from '../config/mongo.config.js';
import { AttemptsController } from './attempts.controller.js';

@Module({
  controllers: [AttemptsController],
  providers: [
    {
      // The collection the worker writes. Its indexes are the worker's to
      // create, at boot: the API only reads.
      provide: AttemptHistory,
      inject: [MONGO, mongoConfig.KEY],
      useFactory: (
        client: MongoClient,
        config: ConfigType<typeof mongoConfig>,
      ) => new MongoAttemptHistory(client.db(config.db).collection('attempts')),
    },
  ],
})
export class AttemptsModule {}
