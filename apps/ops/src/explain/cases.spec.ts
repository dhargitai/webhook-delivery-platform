import { describe, expect, it } from 'vitest';
import { explainCases } from './cases.js';

const sample = {
  tenantId: 'tenant-a',
  endpointId: 'endpoint-1',
  eventId: 'event-1',
  cursor: {
    ts: new Date('2026-12-18T10:00:00Z'),
    id: '6750a1b2c3d4e5f6a7b8c9d0',
  },
};

describe('explainCases', () => {
  it('covers every filter combination, each with and without a cursor', () => {
    const cases = explainCases(sample);

    expect(cases.map((c) => c.name)).toEqual([
      'tenant only',
      'tenant only, after a cursor',
      'endpoint',
      'endpoint, after a cursor',
      'status',
      'status, after a cursor',
      'event',
      'event, after a cursor',
      'endpoint + status',
      'endpoint + status, after a cursor',
      'endpoint + event',
      'endpoint + event, after a cursor',
      'status + event',
      'status + event, after a cursor',
      'endpoint + status + event',
      'endpoint + status + event, after a cursor',
    ]);
  });

  it("builds each query from the sample's values, the API's page size and the tenant always", () => {
    const cases = explainCases(sample);
    const all = cases.find(
      (c) => c.name === 'endpoint + status + event, after a cursor',
    );

    expect(all?.query).toEqual({
      tenantId: 'tenant-a',
      endpointId: 'endpoint-1',
      status: 'failure',
      eventId: 'event-1',
      after: sample.cursor,
      limit: 50,
    });
    expect(cases.find((c) => c.name === 'tenant only')?.query).toEqual({
      tenantId: 'tenant-a',
      limit: 50,
    });
  });
});
