import { Controller, Get, Query } from '@nestjs/common';
import {
  AttemptHistory,
  decodeAttemptCursor,
  encodeAttemptCursor,
} from '@wdp/core';
import { CurrentTenant } from '../auth/current-tenant.decorator.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import {
  type AttemptPageResponse,
  toAttemptResponse,
} from './attempt.response.js';
import {
  type ListAttemptsQuery,
  listAttemptsSchema,
} from './list-attempts.schema.js';

@Controller('attempts')
export class AttemptsController {
  constructor(private readonly history: AttemptHistory) {}

  /**
   * A tenant's delivery log, newest first, one keyset page at a time. The
   * tenant comes from the API key alone; the cursor only says where in that
   * tenant's log to continue.
   */
  @Get()
  async list(
    @CurrentTenant() tenantId: string,
    @Query(new ZodValidationPipe(listAttemptsSchema)) query: ListAttemptsQuery,
  ): Promise<AttemptPageResponse> {
    const page = await this.history.list({
      tenantId,
      endpointId: query.endpoint_id,
      status: query.status,
      eventId: query.event_id,
      after:
        query.cursor === undefined
          ? undefined
          : decodeAttemptCursor(query.cursor),
      limit: query.limit,
    });
    const last = page.attempts.at(-1);
    return {
      data: page.attempts.map(toAttemptResponse),
      next_cursor:
        page.hasMore && last !== undefined
          ? encodeAttemptCursor({ ts: last.ts, id: last.id })
          : null,
      has_more: page.hasMore,
    };
  }
}
