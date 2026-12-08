import { describe, expect, it } from 'vitest';
import { createReplaySchema } from './replay.schemas.js';

describe('createReplaySchema', () => {
  it.each([
    { name: 'no body', body: undefined },
    { name: 'an empty object', body: {} },
  ])('accepts $name as a replay of the whole event', ({ body }) => {
    const result = createReplaySchema.safeParse(body);

    expect(result.success).toBe(true);
    expect(result.data?.endpoint_id).toBeUndefined();
  });

  it('accepts one endpoint to narrow the replay to', () => {
    const endpointId = '018f0000-0000-7000-8000-000000000001';

    expect(createReplaySchema.parse({ endpoint_id: endpointId })).toEqual({
      endpoint_id: endpointId,
    });
  });

  it.each([
    {
      name: 'an endpoint id that is not a UUID',
      body: { endpoint_id: 'ep-1' },
    },
    { name: 'a null endpoint id', body: { endpoint_id: null } },
    { name: 'an unknown field', body: { endpoint: 'x' } },
    { name: 'a non-object body', body: 'replay' },
  ])('rejects $name', ({ body }) => {
    expect(createReplaySchema.safeParse(body).success).toBe(false);
  });
});
