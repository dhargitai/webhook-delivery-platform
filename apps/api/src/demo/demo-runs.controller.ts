import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { CurrentTenant } from '../auth/current-tenant.decorator.js';
import { PerIpLimit } from '../common/per-ip-limit.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import type { DemoRun } from './demo-run-store.js';
import { DemoRunsService } from './demo-runs.service.js';
import { type StartRunBody, startRunSchema } from './start-run.schema.js';

interface DemoRunResponse {
  id: string;
  scene: DemoRun['scene'];
  state: DemoRun['state'];
  started_at: string;
  narration: { at: string; line: string }[];
  evidence: string[];
  reasons: string[];
}

const toResponse = (run: DemoRun): DemoRunResponse => ({
  id: run.id,
  scene: run.scene,
  state: run.state,
  started_at: run.startedAt,
  narration: run.narration,
  evidence: run.evidence,
  reasons: run.reasons,
});

/**
 * A guest's scene runs: started here, then followed by polling the run. A
 * run is a resource, so starting one is a POST of it, with no verb.
 */
@Controller('demo/runs')
export class DemoRunsController {
  constructor(private readonly runs: DemoRunsService) {}

  @Post()
  @HttpCode(202)
  @PerIpLimit('scene_runs')
  async start(
    @CurrentTenant() tenantId: string,
    @Body(new ZodValidationPipe(startRunSchema)) body: StartRunBody,
  ): Promise<{ run_id: string }> {
    return { run_id: await this.runs.start(tenantId, body.scene) };
  }

  @Get(':id')
  async get(
    @CurrentTenant() tenantId: string,
    @Param('id', ParseUUIDPipe) runId: string,
  ): Promise<DemoRunResponse> {
    return toResponse(await this.runs.get(tenantId, runId));
  }
}
