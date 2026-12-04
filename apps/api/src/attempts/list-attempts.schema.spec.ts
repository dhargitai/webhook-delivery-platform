import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { listAttemptsSchema } from './list-attempts.schema.js';

describe('list attempts query', () => {
  it('pages 50 at a time when no limit is given', () => {
    expect(listAttemptsSchema.parse({})).toEqual({ limit: 50 });
  });

  it('reads every filter, the cursor and the limit, from query-string text', () => {
    const endpointId = randomUUID();
    const eventId = randomUUID();

    expect(
      listAttemptsSchema.parse({
        endpoint_id: endpointId,
        event_id: eventId,
        status: 'failure',
        cursor: 'abc',
        limit: '200',
      }),
    ).toEqual({
      endpoint_id: endpointId,
      event_id: eventId,
      status: 'failure',
      cursor: 'abc',
      limit: 200,
    });
  });

  it.each([
    ['a limit of 0', { limit: '0' }],
    ['a limit above 200', { limit: '201' }],
    ['a fractional limit', { limit: '1.5' }],
    ['a limit that is not a number', { limit: 'ten' }],
    ['an endpoint id that is not a UUID', { endpoint_id: 'endpoint-1' }],
    ['an event id that is not a UUID', { event_id: '42' }],
    ['an unknown status', { status: 'retrying' }],
    ['a status given twice', { status: ['success', 'failure'] }],
    ['an empty cursor', { cursor: '' }],
    ['an unknown parameter', { tenant_id: randomUUID() }],
  ])('refuses %s', (_name, query) => {
    expect(listAttemptsSchema.safeParse(query).success).toBe(false);
  });
});
