import { Module } from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import { aboutConfig } from '../config/about.config.js';
import { AboutController } from './about.controller.js';
import { AboutService } from './about.service.js';

@Module({
  controllers: [AboutController],
  providers: [
    {
      provide: AboutService,
      inject: [aboutConfig.KEY],
      useFactory: (config: ConfigType<typeof aboutConfig>) =>
        new AboutService(config.contactEmail),
    },
  ],
})
export class AboutModule {}
