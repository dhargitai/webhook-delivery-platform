import { describe, expect, it } from 'vitest';
import type { StoredAttempt } from './attempt-history.js';
import { toAttemptView } from './attempt-view.js';

const failure: StoredAttempt = {
  id: '6756f1c2a1b2c3d4e5f60718',
  tenantId: 'tenant-1',
  endpointId: 'endpoint-1',
  eventId: 'event-1',
  deliveryId: 'delivery-1',
  attemptNo: 3,
  ts: new Date('2026-12-11T12:00:00.250Z'),
  status: 'failure',
  httpStatus: 503,
  latencyMs: 41,
  responseSnippet: 'unavailable',
  error: 'http_error: HTTP 503',
  replayId: '0193b1f0-0000-7000-8000-000000000001',
};

describe('toAttemptView', () => {
  it('maps every field to its snake_case name, with ts as ISO including milliseconds', () => {
    expect(toAttemptView(failure)).toEqual({
      id: '6756f1c2a1b2c3d4e5f60718',
      endpoint_id: 'endpoint-1',
      event_id: 'event-1',
      delivery_id: 'delivery-1',
      attempt_no: 3,
      ts: '2026-12-11T12:00:00.250Z',
      status: 'failure',
      http_status: 503,
      latency_ms: 41,
      response_snippet: 'unavailable',
      error: 'http_error: HTTP 503',
      replay_id: '0193b1f0-0000-7000-8000-000000000001',
    });
  });

  it('never carries the tenant id: the caller already knows it from its credentials', () => {
    expect(toAttemptView(failure)).not.toHaveProperty('tenant_id');
  });

  it('gives null, never a missing key, for each field the attempt does not have', () => {
    const view = toAttemptView({
      id: '6756f1c2a1b2c3d4e5f60719',
      tenantId: 'tenant-1',
      endpointId: 'endpoint-1',
      eventId: 'event-1',
      deliveryId: 'delivery-1',
      attemptNo: 1,
      ts: new Date('2026-12-11T12:00:00.000Z'),
      status: 'failure',
      latencyMs: 10_000,
    });

    expect(view).toMatchObject({
      http_status: null,
      response_snippet: null,
      error: null,
      replay_id: null,
    });
  });
});
