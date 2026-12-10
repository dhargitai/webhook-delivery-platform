import { Controller, Get, Header, Inject, Res } from '@nestjs/common';
import type { MetricsRegistry } from '@wdp/observability';
import type { Response } from 'express';
import { METRICS_REGISTRY } from './tokens.js';

/**
 * Prometheus scrapes this. Like `/status`, it has no auth and no `/v1`
 * prefix: it is on the worker's internal port, not the public API.
 */
@Controller('metrics')
export class MetricsController {
  constructor(
    @Inject(METRICS_REGISTRY) private readonly registry: MetricsRegistry,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async metrics(@Res({ passthrough: true }) res: Response): Promise<string> {
    // The exposition format's content type, version included.
    res.type(this.registry.contentType);
    return this.registry.metrics();
  }
}
