import { Module } from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { DashboardTokens } from '@wdp/core';
import { authConfig } from '../config/auth.config.js';
import { ApiKeyRepository } from './api-key.repository.js';
import { AuthController } from './auth.controller.js';
import { DashboardAuthService } from './dashboard-auth.service.js';
import { KyselyApiKeyRepository } from './kysely-api-key.repository.js';
import { KyselyUsersRepository } from './kysely-users.repository.js';
import { TenantAuthGuard } from './tenant-auth.guard.js';
import { UsersRepository } from './users.repository.js';

@Module({
  controllers: [AuthController],
  providers: [
    { provide: ApiKeyRepository, useClass: KyselyApiKeyRepository },
    { provide: UsersRepository, useClass: KyselyUsersRepository },
    {
      provide: DashboardTokens,
      inject: [authConfig.KEY],
      useFactory: (config: ConfigType<typeof authConfig>) =>
        new DashboardTokens(config.dashboardJwtSecret),
    },
    {
      provide: DashboardAuthService,
      inject: [UsersRepository, DashboardTokens],
      useFactory: (users: UsersRepository, tokens: DashboardTokens) =>
        new DashboardAuthService(users, tokens),
    },
    // Registered through APP_GUARD so it is global and can inject its
    // dependencies.
    { provide: APP_GUARD, useClass: TenantAuthGuard },
  ],
})
export class AuthModule {}
