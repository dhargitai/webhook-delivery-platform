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

const BUDGET_MS = 40_000;

/** Denied by an open circuit that can half-open in `retryAfterMs`. */
const circuitOpen = (retryAfterMs: number): AttemptOutcome => ({
  kind: 'deferred',
  reason: 'circuit_open',
  retryAfterMs,
});

function budgetOver(outcome: AttemptOutcome): CircuitDeferralBudget {
  return new CircuitDeferralBudget(new FakeAttempt(outcome), BUDGET_MS);
}

describe('CircuitDeferralBudget', () => {
  it.each([
    { deferredMs: undefined, retryAfterMs: 30_000 },
    { deferredMs: undefined, retryAfterMs: BUDGET_MS },
    { deferredMs: 20_000, retryAfterMs: 20_000 },
    { deferredMs: 35_000, retryAfterMs: 0 },
  ])(
    'lets the deferral through when the circuit can reopen within the budget left (parked $deferredMs ms, reopens in $retryAfterMs ms)',
    async ({ deferredMs, retryAfterMs }) => {
      const deferred = circuitOpen(retryAfterMs);

      expect(await budgetOver(deferred).attempt({ ...job, deferredMs })).toBe(
        deferred,
      );
    },
  );

  // In seconds, which a person reads more easily than milliseconds: the
  // reopening rounded up and the budget left rounded down, so the first never
  // reads as within the second, with a tenth of a second below 10 s. An
  // attempt that has not waited yet fails because the reopening is beyond the
  // whole limit, not because little of it is left, and says so.
  it.each([
    {
      deferredMs: undefined,
      retryAfterMs: BUDGET_MS + 1,
      error:
        'circuit reopens in 41 s, longer than the 40 s an attempt may wait, so it counts as failed',
    },
    {
      deferredMs: 0,
      retryAfterMs: 561_000,
      error:
        'circuit reopens in 561 s, longer than the 40 s an attempt may wait, so it counts as failed',
    },
    {
      deferredMs: 30_000,
      retryAfterMs: 136_867,
      error:
        'circuit reopens in 137 s, but this attempt had only 10 s left of its 40 s wait limit, so it counts as failed',
    },
    {
      deferredMs: 30_000,
      retryAfterMs: 10_001,
      error:
        'circuit reopens in 11 s, but this attempt had only 10 s left of its 40 s wait limit, so it counts as failed',
    },
    {
      deferredMs: 39_850,
      retryAfterMs: 1_210,
      error:
        'circuit reopens in 1.3 s, but this attempt had only 0.1 s left of its 40 s wait limit, so it counts as failed',
    },
  ])(
    'counts the attempt as failed at once when the circuit reopens past the budget left (parked $deferredMs ms, reopens in $retryAfterMs ms)',
    async ({ deferredMs, retryAfterMs, error }) => {
      const outcome = await budgetOver(circuitOpen(retryAfterMs)).attempt({
        ...job,
        deferredMs,
      });

      expect(outcome).toEqual<AttemptOutcome>({
        kind: 'failed',
        failure: 'circuit_open',
        error,
        latencyMs: 0,
      });
    },
  );

  // Once the limit is spent the reopening explains nothing (it may be now),
  // so the reason leaves it out.
  it.each([BUDGET_MS, BUDGET_MS + 5_000])(
    'counts the attempt as failed once its budget is spent, even when the circuit can be probed now (parked %s ms)',
    async (deferredMs) => {
      const outcome = await budgetOver(circuitOpen(0)).attempt({
        ...job,
        deferredMs,
      });

      expect(outcome).toEqual<AttemptOutcome>({
        kind: 'failed',
        failure: 'circuit_open',
        error:
          'this attempt used up its 40 s wait limit while the circuit was open, so it counts as failed',
        latencyMs: 0,
      });
    },
  );

  it.each(['concurrency_cap', 'rate_limited'] as const)(
    'never counts a %s deferral as an attempt, however long the job was parked',
    async (reason) => {
      const deferred: AttemptOutcome = { kind: 'deferred', reason };

      const outcome = await budgetOver(deferred).attempt({
        ...job,
        deferredMs: 10 * BUDGET_MS,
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
        await budgetOver(outcome).attempt({ ...job, deferredMs: BUDGET_MS }),
      ).toBe(outcome);
    },
  );

  it('hands the job to the inner attempt as it is', async () => {
    const inner = new FakeAttempt(circuitOpen(5_000));
    const parked = { ...job, attemptNo: 3, deferredMs: 10_000 };

    await new CircuitDeferralBudget(inner, BUDGET_MS).attempt(parked);

    expect(inner.jobs).toEqual([parked]);
  });

  it.each([0, -1, 1.5, Number.NaN])('rejects a budget of %s ms', (budgetMs) => {
    expect(
      () =>
        new CircuitDeferralBudget(new FakeAttempt(circuitOpen(0)), budgetMs),
    ).toThrow(RangeError);
  });
});
