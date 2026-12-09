import { describe, expect, it } from 'vitest';
import {
  deliveryLogContext,
  eventLogContext,
  messageLogContext,
} from './log-context.js';

describe('eventLogContext', () => {
  it('names the event and its tenant in snake_case', () => {
    expect(eventLogContext({ eventId: 'evt-1', tenantId: 'ten-1' })).toEqual({
      event_id: 'evt-1',
      tenant_id: 'ten-1',
    });
  });

  it('adds the replay id only for a replay, leaving the key out otherwise', () => {
    expect(
      eventLogContext({
        eventId: 'evt-1',
        tenantId: 'ten-1',
        replayId: 'rep-1',
      }),
    ).toEqual({ event_id: 'evt-1', tenant_id: 'ten-1', replay_id: 'rep-1' });
    expect(
      Object.keys(eventLogContext({ eventId: 'evt-1', tenantId: 'ten-1' })),
    ).not.toContain('replay_id');
  });
});

describe('deliveryLogContext', () => {
  const job = { eventId: 'evt-1', tenantId: 'ten-1', deliveryId: 'del-1' };

  it('names the delivery and counts a job with no attempt number as attempt 1', () => {
    expect(deliveryLogContext(job)).toEqual({
      event_id: 'evt-1',
      tenant_id: 'ten-1',
      delivery_id: 'del-1',
      attempt_no: 1,
    });
  });

  it('keeps the attempt number and the replay id when the job has them', () => {
    expect(
      deliveryLogContext({ ...job, attemptNo: 3, replayId: 'rep-1' }),
    ).toEqual({
      event_id: 'evt-1',
      tenant_id: 'ten-1',
      delivery_id: 'del-1',
      attempt_no: 3,
      replay_id: 'rep-1',
    });
  });
});

describe('messageLogContext', () => {
  it('reads the message id and the event id from the message properties', () => {
    expect(
      messageLogContext({ messageId: 'msg-1', correlationId: 'evt-1' }),
    ).toEqual({ message_id: 'msg-1', event_id: 'evt-1' });
  });

  it.each([
    ['missing', {}],
    ['not strings', { messageId: 42, correlationId: { id: 'evt-1' } }],
    ['empty', { messageId: '', correlationId: '' }],
  ])('leaves out properties that are %s', (_, properties) => {
    expect(messageLogContext(properties)).toEqual({});
  });
});
