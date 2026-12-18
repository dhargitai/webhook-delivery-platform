import {
  Body,
  Controller,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentTenant } from '../auth/current-tenant.decorator.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { GuestEventQuotaGuard } from './guest-event-quota.guard.js';
import { IngestRateLimitGuard } from './ingest-rate-limit.guard.js';
import { type CreateReplayBody, createReplaySchema } from './replay.schemas.js';
import { ReplaysService } from './replays.service.js';

/**
 * A replay is a resource of its event. It spends the tenant's ingest budget,
 * since it produces deliveries just as a new event does.
 */
@Controller('events/:event_id/replays')
// In order: the rate limit, then a guest's event quota (replays count too).
@UseGuards(IngestRateLimitGuard, GuestEventQuotaGuard)
export class ReplaysController {
  constructor(private readonly replays: ReplaysService) {}

  /** 202: the replay is durably stored and will be dispatched. */
  @Post()
  @HttpCode(202)
  async create(
    @CurrentTenant() tenantId: string,
    @Param('event_id', ParseUUIDPipe) eventId: string,
    @Body(new ZodValidationPipe(createReplaySchema)) body: CreateReplayBody,
  ): Promise<{ replay_id: string }> {
    const replayId = await this.replays.replay(
      tenantId,
      eventId,
      body.endpoint_id,
    );
    return { replay_id: replayId };
  }
}
