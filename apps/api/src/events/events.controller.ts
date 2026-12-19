import {
  Body,
  Controller,
  HttpCode,
  Logger,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IdempotentIngest } from '@wdp/core';
import { eventLogContext } from '@wdp/observability';
import { ApiKeyOnly } from '../auth/api-key-only.decorator.js';
import { CurrentTenant } from '../auth/current-tenant.decorator.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import {
  type CreateEventBody,
  createEventSchema,
} from './create-event.schema.js';
import { IdempotencyKey } from './idempotency-key.decorator.js';
import { GuestEventQuotaGuard } from './guest-event-quota.guard.js';
import { IngestRateLimitGuard } from './ingest-rate-limit.guard.js';

// Ingestion is machine-to-machine: an integration's API key, never a
// dashboard user's token.
@Controller('events')
@ApiKeyOnly()
// In order: the rate limit, then a guest's event quota (replays count too).
@UseGuards(IngestRateLimitGuard, GuestEventQuotaGuard)
export class EventsController {
  private readonly logger = new Logger(EventsController.name);

  constructor(private readonly ingest: IdempotentIngest) {}

  /** 202: the event is durably stored and will be published; delivery is asynchronous. */
  @Post()
  @HttpCode(202)
  async create(
    @CurrentTenant() tenantId: string,
    @IdempotencyKey() idempotencyKey: string | null,
    @Body(new ZodValidationPipe(createEventSchema)) body: CreateEventBody,
  ): Promise<{ event_id: string }> {
    const { eventId, created } = await this.ingest.accept(
      tenantId,
      idempotencyKey,
      body,
    );
    // The first line of the event's trace. `created: false` is a repeated
    // Idempotency-Key answered with the event it already made.
    this.logger.debug('event accepted', {
      ...eventLogContext({ eventId, tenantId }),
      created,
    });
    return { event_id: eventId };
  }
}
