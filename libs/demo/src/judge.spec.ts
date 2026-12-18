import { describe, expect, it } from 'vitest';
import {
  type DemoAttempt,
  judgeIdempotencyScene,
  judgeOutageScene,
  judgeWorkerKillScene,
} from './judge.js';

const attempt = (
  eventId: string,
  status: DemoAttempt['status'],
  attemptNo = 1,
  deliveryId = `d-${eventId}`,
): DemoAttempt => ({ eventId, deliveryId, attemptNo, status });

describe('judgeOutageScene', () => {
  const healthy = {
    eventIds: ['e1', 'e2'],
    circuitSeenOpen: true,
    finalCircuit: 'closed' as const,
    attempts: [
      attempt('e1', 'failure', 1),
      attempt('e1', 'success', 2),
      attempt('e2', 'failure', 1),
      attempt('e2', 'success', 2),
    ],
  };

  it('passes when the circuit opened, every event was delivered after failing, and it closed again', () => {
    const result = judgeOutageScene(healthy);

    expect(result.pass).toBe(true);
    expect(result.reasons).toEqual([]);
    expect(result.evidence).toEqual([
      '2 events sent while the receiver was down',
      '2 failed attempts during the outage',
      'circuit seen open',
      '2 of 2 events delivered',
      'circuit closed at the end',
    ]);
  });

  it('fails when an event was never delivered', () => {
    const result = judgeOutageScene({
      ...healthy,
      attempts: healthy.attempts.filter(
        (a) => !(a.eventId === 'e2' && a.status === 'success'),
      ),
    });

    expect(result.pass).toBe(false);
    expect(result.reasons).toContain('1 of 2 events never delivered: e2');
  });

  it('fails when the circuit was never seen open', () => {
    const result = judgeOutageScene({ ...healthy, circuitSeenOpen: false });

    expect(result.pass).toBe(false);
    expect(result.reasons).toContain('the circuit was never seen open');
  });

  it('fails when the circuit did not end closed', () => {
    const result = judgeOutageScene({ ...healthy, finalCircuit: 'half_open' });

    expect(result.pass).toBe(false);
    expect(result.reasons).toContain('the circuit ended half_open, not closed');
  });

  it('fails when the outage caused no failed attempt', () => {
    const result = judgeOutageScene({
      ...healthy,
      attempts: [attempt('e1', 'success'), attempt('e2', 'success')],
    });

    expect(result.pass).toBe(false);
    expect(result.reasons).toContain('the outage caused no failed attempt');
  });

  it('fails when no event was sent', () => {
    const result = judgeOutageScene({ ...healthy, eventIds: [], attempts: [] });

    expect(result.pass).toBe(false);
    expect(result.reasons).toContain('no event was sent');
  });
});

describe('judgeWorkerKillScene', () => {
  const healthy = {
    eventId: 'e1',
    deliveryId: 'd-e1',
    receiverHits: 2,
    attempts: [attempt('e1', 'success')],
  };

  it('passes when the cut call came again under the same webhook-id and was delivered', () => {
    const result = judgeWorkerKillScene(healthy);

    expect(result.pass).toBe(true);
    expect(result.evidence).toEqual([
      'the receiver saw webhook-id d-e1 2 times: the call cut by the kill, then its redelivery',
      'the delivery was logged as a success',
    ]);
  });

  it('fails when the delivery was lost', () => {
    const result = judgeWorkerKillScene({ ...healthy, attempts: [] });

    expect(result.pass).toBe(false);
    expect(result.reasons).toContain(
      'the delivery was lost: no successful attempt',
    );
  });

  it('fails when the delivery was only logged as failing', () => {
    const result = judgeWorkerKillScene({
      ...healthy,
      attempts: [attempt('e1', 'failure')],
    });

    expect(result.pass).toBe(false);
    expect(result.reasons).toContain(
      'the delivery was lost: no successful attempt',
    );
  });

  it('fails when the kill cut no call, so the scene proved nothing', () => {
    const result = judgeWorkerKillScene({ ...healthy, receiverHits: 1 });

    expect(result.pass).toBe(false);
    expect(result.reasons).toContain(
      'the receiver saw the delivery 1 time: the kill did not cut a call in flight',
    );
  });

  it('fails when an attempt went out under another webhook-id', () => {
    const result = judgeWorkerKillScene({
      ...healthy,
      attempts: [attempt('e1', 'success', 1, 'd-other')],
    });

    expect(result.pass).toBe(false);
    expect(result.reasons).toContain(
      'an attempt went out under another webhook-id: d-other',
    );
  });
});

describe('judgeIdempotencyScene', () => {
  const healthy = {
    firstEventId: 'e1',
    repeatEventId: 'e1',
    conflictStatus: 422,
    receiverHits: 1,
    attempts: [attempt('e1', 'success')],
  };

  it('passes with one event, a 422 for another body, and one delivery', () => {
    const result = judgeIdempotencyScene(healthy);

    expect(result.pass).toBe(true);
    expect(result.evidence).toEqual([
      'the repeated key returned the same event_id e1',
      'the same key with another body was refused with 422',
      'one delivery, received once',
    ]);
  });

  it('fails when the repeat created a second event', () => {
    const result = judgeIdempotencyScene({ ...healthy, repeatEventId: 'e2' });

    expect(result.pass).toBe(false);
    expect(result.reasons).toContain(
      'the repeated key created a second event: e1, then e2',
    );
  });

  it('fails when another body under the key was not refused', () => {
    const result = judgeIdempotencyScene({ ...healthy, conflictStatus: 202 });

    expect(result.pass).toBe(false);
    expect(result.reasons).toContain(
      'the same key with another body answered 202, not 422',
    );
  });

  it('fails when the event was delivered twice', () => {
    const result = judgeIdempotencyScene({
      ...healthy,
      receiverHits: 2,
      attempts: [attempt('e1', 'success'), attempt('e1', 'success', 1, 'd-x')],
    });

    expect(result.pass).toBe(false);
    expect(result.reasons).toContain('2 deliveries, not 1');
    expect(result.reasons).toContain('the receiver got it 2 times, not once');
  });

  it('fails when the event was never delivered', () => {
    const result = judgeIdempotencyScene({
      ...healthy,
      receiverHits: 0,
      attempts: [],
    });

    expect(result.pass).toBe(false);
    expect(result.reasons).toContain('0 deliveries, not 1');
  });
});
