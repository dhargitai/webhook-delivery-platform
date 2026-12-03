import { describe, expect, it } from 'vitest';
import type { DeliveryJob } from '../dispatch/delivery-publisher.js';
import { CircuitDeferralBudget } from './circuit-deferral-budget.js';
import type { AttemptOutcome } from './delivery-attempt.js';

/** An attempt that always reports the outcome it was given, and keeps the jobs. */
class FakeAttempt {
  readonly jobs: DeliveryJob[] = [];

  constructor(private readonly outcome: AttemptOutcome) {}

  attempt(job: DeliveryJob): Promise<AttemptOutcome> {
    this.jobs.push(job);
    return Promise.resolve(this.outcome);
  }
}

const job: DeliveryJob = {
  deliveryId: 'delivery-1',
  eventId: 'event-1',
  tenantId: 'tenant-1',
  endpointId: 'endpoint-1',
  eventType: 'invoice.paid',
  payload: { invoice: 'INV-42' },
};

const MAX = 8;
const circuitOpen: AttemptOutcome = {
  kind: 'deferred',
  reason: 'circuit_open',
  retryAfterMs: 5_000,
};

function budgetOver(outcome: AttemptOutcome): CircuitDeferralBudget {
  return new CircuitDeferralBudget(new FakeAttempt(outcome), MAX);
}

describe('CircuitDeferralBudget', () => {
  it.each([undefined, 1, MAX - 1])(
    'lets a circuit-open deferral through while the attempt has been parked %s times',
    async (deferrals) => {
      const outcome = await budgetOver(circuitOpen).attempt({
        ...job,
        deferrals,
      });

      expect(outcome).toEqual(circuitOpen);
    },
  );

  it.each([MAX, MAX + 1])(
    'counts a circuit-open deferral as a failed attempt once the attempt has been parked %s times',
    async (deferrals) => {
      const outcome = await budgetOver(circuitOpen).attempt({
        ...job,
        deferrals,
      });

      expect(outcome).toEqual<AttemptOutcome>({
        kind: 'failed',
        failure: 'circuit_open',
        error: `deferred ${deferrals} times while the circuit was open`,
        latencyMs: 0,
      });
    },
  );

  it.each(['concurrency_cap', 'rate_limited'] as const)(
    'never counts a %s deferral as an attempt, however often the job was parked',
    async (reason) => {
      const deferred: AttemptOutcome = { kind: 'deferred', reason };

      const outcome = await budgetOver(deferred).attempt({
        ...job,
        deferrals: 100,
      });

      expect(outcome).toBe(deferred);
    },
  );

  it.each<{ name: string; outcome: AttemptOutcome }>([
    {
      name: 'delivered',
      outcome: { kind: 'delivered', status: 200, latencyMs: 5, snippet: '' },
    },
    {
      name: 'failed',
      outcome: { kind: 'failed', failure: 'timeout', latencyMs: 10_000 },
    },
    {
      name: 'skipped',
      outcome: { kind: 'skipped', reason: 'endpoint_disabled' },
    },
  ])(
    'passes a $name outcome through untouched, past the budget too',
    async ({ outcome }) => {
      expect(
        await budgetOver(outcome).attempt({ ...job, deferrals: MAX }),
      ).toBe(outcome);
    },
  );

  it('hands the job to the inner attempt as it is', async () => {
    const inner = new FakeAttempt(circuitOpen);
    const parked = { ...job, attemptNo: 3, deferrals: MAX };

    await new CircuitDeferralBudget(inner, MAX).attempt(parked);

    expect(inner.jobs).toEqual([parked]);
  });

  it.each([0, -1, 1.5, Number.NaN])(
    'rejects a budget of %s deferrals',
    (max) => {
      expect(
        () => new CircuitDeferralBudget(new FakeAttempt(circuitOpen), max),
      ).toThrow(RangeError);
    },
  );
});
