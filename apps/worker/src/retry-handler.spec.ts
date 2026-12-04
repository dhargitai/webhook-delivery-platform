import {
  type AttemptOutcome,
  type DeferralReason,
  type DeliveryJob,
  MAX_ATTEMPTS,
  RetryPolicy,
} from '@wdp/core';
import { MalformedMessageError, RequeueError } from '@wdp/messaging';
import type { ConsumeMessage } from 'amqplib';
import { beforeEach, describe, expect, it } from 'vitest';
import type { HandledJob } from './job-message-handler.js';
import { RetryHandler } from './retry-handler.js';
import { RetryPublisher } from './retry-publisher.js';

const baseJob: DeliveryJob = {
  deliveryId: 'delivery-1',
  eventId: 'event-1',
  tenantId: 'tenant-1',
  endpointId: 'endpoint-1',
  eventType: 'invoice.paid',
  payload: { invoice: 'INV-42' },
};

const failed: AttemptOutcome = {
  kind: 'failed',
  failure: 'http_error',
  status: 503,
  latencyMs: 12,
};

/** Stands in for the `JobMessageHandler`: reports what the attempt was. */
class FakeInner {
  job: DeliveryJob = baseJob;
  outcome: AttemptOutcome = failed;
  failWith?: Error;
  calls = 0;

  async handle(_message: ConsumeMessage): Promise<HandledJob> {
    this.calls += 1;
    if (this.failWith) throw this.failWith;
    return { job: this.job, outcome: this.outcome };
  }
}

class FakeRetryPublisher extends RetryPublisher {
  readonly retried: { job: DeliveryJob; delayMs: number }[] = [];
  failWith?: Error;
  private gate?: Promise<void>;
  release?: () => void;

  /** Makes the publish wait, like a broker that has not confirmed yet. */
  hold(): void {
    this.gate = new Promise<void>((resolve) => {
      this.release = resolve;
    });
  }

  async retry(job: DeliveryJob, delayMs: number): Promise<void> {
    await this.gate;
    if (this.failWith) throw this.failWith;
    this.retried.push({ job, delayMs });
  }

  readonly deadLettered: { job: DeliveryJob; reason: string }[] = [];

  async deadLetter(job: DeliveryJob, reason: string): Promise<void> {
    await this.gate;
    if (this.failWith) throw this.failWith;
    this.deadLettered.push({ job, reason });
  }

  readonly parked: { job: DeliveryJob; delayMs: number }[] = [];
  readonly parkReasons: DeferralReason[] = [];

  async park(
    job: DeliveryJob,
    delayMs: number,
    reason: DeferralReason,
  ): Promise<void> {
    await this.gate;
    if (this.failWith) throw this.failWith;
    this.parked.push({ job, delayMs });
    this.parkReasons.push(reason);
  }
}

const deferred: AttemptOutcome = {
  kind: 'deferred',
  reason: 'circuit_open',
  retryAfterMs: 5_000,
};

const message = {} as ConsumeMessage;

describe('RetryHandler', () => {
  let inner: FakeInner;
  let retries: FakeRetryPublisher;
  let rng: number;
  let handler: RetryHandler;

  beforeEach(() => {
    inner = new FakeInner();
    retries = new FakeRetryPublisher();
    rng = 0.5; // the middle bucket: exactly the base delay
    handler = new RetryHandler(inner, retries, {
      policy: new RetryPolicy(),
      rng: () => rng,
      maxAttempts: MAX_ATTEMPTS,
    });
  });

  it('retries a failed first attempt as attempt 2, in the policy’s tier', async () => {
    await handler.handle(message);

    expect(retries.retried).toEqual([
      { job: { ...baseJob, attemptNo: 2 }, delayMs: 5_000 },
    ]);
  });

  it('takes the jitter bucket from the rng', async () => {
    rng = 0; // 0.8x
    await handler.handle(message);
    rng = 0.99; // 1.2x
    await handler.handle(message);

    expect(retries.retried.map((retry) => retry.delayMs)).toEqual([
      4_000, 6_000,
    ]);
  });

  it.each([
    { attemptNo: 1, nextAttemptNo: 2, delayMs: 5_000 },
    { attemptNo: 2, nextAttemptNo: 3, delayMs: 30_000 },
    { attemptNo: 3, nextAttemptNo: 4, delayMs: 300_000 },
    { attemptNo: 7, nextAttemptNo: 8, delayMs: 36_000_000 },
  ])(
    'climbs the schedule: failed attempt $attemptNo waits $delayMs ms and is retried as $nextAttemptNo',
    async ({ attemptNo, nextAttemptNo, delayMs }) => {
      inner.job = { ...baseJob, attemptNo };

      await handler.handle(message);

      expect(retries.retried).toEqual([
        { job: { ...baseJob, attemptNo: nextAttemptNo }, delayMs },
      ]);
    },
  );

  it('keeps the delivery id, so the webhook-id stays stable across retries', async () => {
    inner.job = { ...baseJob, attemptNo: 4 };

    await handler.handle(message);

    expect(retries.retried[0]?.job.deliveryId).toBe('delivery-1');
  });

  it('reports what it decided', async () => {
    const handled = await handler.handle(message);

    expect(handled).toEqual({
      job: baseJob,
      outcome: failed,
      next: { kind: 'retry', attemptNo: 2, delayMs: 5_000 },
    });
  });

  it('does not resolve before the broker has confirmed the retry, so the ack waits for it', async () => {
    retries.hold();
    let resolved = false;
    const handled = handler.handle(message).then((result) => {
      resolved = true;
      return result;
    });

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(inner.calls).toBe(1);
    expect(resolved).toBe(false);

    retries.release?.();
    await handled;
    expect(resolved).toBe(true);
    expect(retries.retried).toHaveLength(1);
  });

  it('asks for the original to be kept when the retry cannot be published', async () => {
    retries.failWith = new Error('no confirm');

    const rejected = handler.handle(message);

    await expect(rejected).rejects.toBeInstanceOf(RequeueError);
    await expect(rejected).rejects.toMatchObject({
      cause: retries.failWith,
    });
  });

  it.each<AttemptOutcome>([
    { kind: 'delivered', status: 200, latencyMs: 4, snippet: 'ok' },
    { kind: 'skipped', reason: 'endpoint_missing' },
    { kind: 'skipped', reason: 'endpoint_disabled' },
  ])('publishes no retry for a $kind attempt', async (outcome) => {
    inner.outcome = outcome;

    const handled = await handler.handle(message);

    expect(retries.retried).toEqual([]);
    expect(handled.next).toEqual({ kind: 'none' });
  });

  it.each<AttemptOutcome>([
    { kind: 'delivered', status: 200, latencyMs: 4, snippet: 'ok' },
    { kind: 'skipped', reason: 'endpoint_missing' },
  ])('dead-letters nothing for a $kind last attempt', async (outcome) => {
    inner.job = { ...baseJob, attemptNo: MAX_ATTEMPTS };
    inner.outcome = outcome;

    await handler.handle(message);

    expect(retries.deadLettered).toEqual([]);
  });

  it('dead-letters the job after the last attempt, with the reason, and retries nothing', async () => {
    inner.job = { ...baseJob, attemptNo: MAX_ATTEMPTS };

    const handled = await handler.handle(message);

    expect(retries.retried).toEqual([]);
    expect(retries.deadLettered).toEqual([
      { job: inner.job, reason: 'http_error: HTTP 503' },
    ]);
    expect(handled.next).toEqual({ kind: 'exhausted' });
  });

  it.each<{ outcome: AttemptOutcome; reason: string }>([
    {
      outcome: {
        kind: 'failed',
        failure: 'timeout',
        error: 'no response within 10000 ms',
        latencyMs: 10_000,
      },
      reason: 'timeout: no response within 10000 ms',
    },
    {
      outcome: {
        kind: 'failed',
        failure: 'ssrf_blocked',
        error: 'resolves to a loopback address',
        latencyMs: 1,
      },
      reason: 'ssrf_blocked: resolves to a loopback address',
    },
    {
      outcome: {
        kind: 'failed',
        failure: 'redirect',
        status: 302,
        error: 'redirects are not followed',
        latencyMs: 3,
      },
      reason: 'redirect: HTTP 302: redirects are not followed',
    },
    {
      outcome: { kind: 'failed', failure: 'network_error', latencyMs: 2 },
      reason: 'network_error',
    },
  ])('gives the reason "$reason"', async ({ outcome, reason }) => {
    inner.job = { ...baseJob, attemptNo: MAX_ATTEMPTS };
    inner.outcome = outcome;

    await handler.handle(message);

    expect(retries.deadLettered.map((dead) => dead.reason)).toEqual([reason]);
  });

  it('does not resolve before the broker has confirmed the dead letter, so the ack waits for it', async () => {
    inner.job = { ...baseJob, attemptNo: MAX_ATTEMPTS };
    retries.hold();
    let resolved = false;
    const handled = handler.handle(message).then((result) => {
      resolved = true;
      return result;
    });

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(resolved).toBe(false);

    retries.release?.();
    await handled;
    expect(resolved).toBe(true);
    expect(retries.deadLettered).toHaveLength(1);
  });

  it('asks for the original to be kept when the dead letter cannot be published', async () => {
    inner.job = { ...baseJob, attemptNo: MAX_ATTEMPTS };
    retries.failWith = new Error('no confirm');

    const rejected = handler.handle(message);

    await expect(rejected).rejects.toBeInstanceOf(RequeueError);
    await expect(rejected).rejects.toMatchObject({
      cause: retries.failWith,
    });
  });

  it('still retries the attempt before the last, and dead-letters nothing', async () => {
    inner.job = { ...baseJob, attemptNo: MAX_ATTEMPTS - 1 };

    await handler.handle(message);

    expect(retries.retried).toHaveLength(1);
    expect(retries.retried[0]?.job.attemptNo).toBe(MAX_ATTEMPTS);
    expect(retries.deadLettered).toEqual([]);
  });

  it('follows the budget it is given, not the policy’s alone', async () => {
    handler = new RetryHandler(inner, retries, {
      policy: new RetryPolicy(),
      rng: () => rng,
      maxAttempts: 2,
    });
    inner.job = { ...baseJob, attemptNo: 2 };

    const handled = await handler.handle(message);

    expect(handled.next).toEqual({ kind: 'exhausted' });
    expect(retries.deadLettered).toHaveLength(1);
  });

  it('refuses to guess when the policy and the budget disagree', async () => {
    // A budget longer than the schedule: attempt 8 has budget left but no tier.
    handler = new RetryHandler(inner, retries, {
      policy: new RetryPolicy(),
      rng: () => rng,
      maxAttempts: MAX_ATTEMPTS + 1,
    });
    inner.job = { ...baseJob, attemptNo: MAX_ATTEMPTS };

    await expect(handler.handle(message)).rejects.toThrow(/schedule/);
    expect(retries.retried).toEqual([]);
  });

  it('lets an error from the inner handler through and publishes nothing', async () => {
    inner.failWith = new MalformedMessageError('bad body');

    await expect(handler.handle(message)).rejects.toBeInstanceOf(
      MalformedMessageError,
    );
    expect(retries.retried).toEqual([]);
  });

  it('starts the retry with a fresh circuit deferral budget', async () => {
    inner.job = { ...baseJob, deferredMs: 25_000 };

    await handler.handle(message);

    expect(retries.retried).toEqual([
      { job: { ...baseJob, attemptNo: 2 }, delayMs: 5_000 },
    ]);
    expect(retries.retried[0]?.job).not.toHaveProperty('deferredMs');
  });

  it('dead-letters a last attempt that waited out its circuit deferral budget, saying so', async () => {
    inner.job = { ...baseJob, attemptNo: MAX_ATTEMPTS, deferredMs: 30_000 };
    inner.outcome = {
      kind: 'failed',
      failure: 'circuit_open',
      error: 'circuit reopens in 60000 ms, past the 10000 ms left',
      latencyMs: 0,
    };

    await handler.handle(message);

    expect(retries.deadLettered).toEqual([
      {
        job: inner.job,
        reason:
          'circuit_open: circuit reopens in 60000 ms, past the 10000 ms left',
      },
    ]);
  });

  it('rejects a job whose attempt number is beyond the budget', async () => {
    inner.job = { ...baseJob, attemptNo: MAX_ATTEMPTS + 1 };

    await expect(handler.handle(message)).rejects.toThrow(RangeError);
    expect(retries.retried).toEqual([]);
  });
  describe('a deferred attempt (no call was made)', () => {
    beforeEach(() => {
      inner.outcome = deferred;
    });

    it('parks the job without using up an attempt, counting the time parked on the open circuit', async () => {
      inner.job = { ...baseJob, attemptNo: 3 };

      await handler.handle(message);

      expect(retries.parked).toEqual([
        {
          job: { ...baseJob, attemptNo: 3, deferredMs: 5_000 },
          delayMs: 5_000,
        },
      ]);
      expect(retries.retried).toEqual([]);
      expect(retries.deadLettered).toEqual([]);
    });

    it.each<Extract<AttemptOutcome, { kind: 'deferred' }>>([
      { kind: 'deferred', reason: 'circuit_open', retryAfterMs: 5_000 },
      { kind: 'deferred', reason: 'concurrency_cap' },
      { kind: 'deferred', reason: 'rate_limited' },
    ])(
      'tells the publisher the job was deferred for $reason, which decides where it waits',
      async (outcome) => {
        inner.outcome = outcome;

        await handler.handle(message);

        expect(retries.parkReasons).toEqual([outcome.reason]);
      },
    );

    it('parks a first attempt with no attempt number without giving it one', async () => {
      await handler.handle(message);

      expect(retries.parked).toEqual([
        { job: { ...baseJob, deferredMs: 5_000 }, delayMs: 5_000 },
      ]);
    });

    it('parks until about when the circuit can reopen, never past it, and adds the wait to the time the job carries', async () => {
      inner.job = { ...baseJob, deferredMs: 15_000 };
      inner.outcome = {
        kind: 'deferred',
        reason: 'circuit_open',
        retryAfterMs: 25_000,
      };

      const handled = await handler.handle(message);

      expect(retries.parked).toEqual([
        { job: { ...baseJob, deferredMs: 35_000 }, delayMs: 20_000 },
      ]);
      expect(handled.next).toEqual({ kind: 'parked', delayMs: 20_000 });
    });

    it('parks for the shortest delay when the circuit can already be probed', async () => {
      inner.outcome = {
        kind: 'deferred',
        reason: 'circuit_open',
        retryAfterMs: 0,
      };

      await handler.handle(message);

      expect(retries.parked).toEqual([
        { job: { ...baseJob, deferredMs: 5_000 }, delayMs: 5_000 },
      ]);
    });

    it.each(['concurrency_cap', 'rate_limited'] as const)(
      'parks a %s deferral with the count it had: a busy endpoint never uses up an attempt',
      async (reason) => {
        inner.outcome = { kind: 'deferred', reason };
        inner.job = { ...baseJob, deferredMs: 15_000 };
        await handler.handle(message);
        inner.job = baseJob;
        await handler.handle(message);

        expect(retries.parked).toEqual([
          { job: { ...baseJob, deferredMs: 15_000 }, delayMs: 5_000 },
          { job: baseJob, delayMs: 5_000 },
        ]);
      },
    );

    it('parks the last attempt instead of dead-lettering it', async () => {
      inner.job = { ...baseJob, attemptNo: MAX_ATTEMPTS };

      await handler.handle(message);

      expect(retries.parked).toEqual([
        {
          job: { ...baseJob, attemptNo: MAX_ATTEMPTS, deferredMs: 5_000 },
          delayMs: 5_000,
        },
      ]);
      expect(retries.deadLettered).toEqual([]);
    });

    it.each<{
      outcome: Extract<AttemptOutcome, { kind: 'deferred' }>;
      delayMs: number;
    }>([
      // The longest scaled rung within the circuit's 5 s: 20 ms doubled 7 times.
      {
        outcome: {
          kind: 'deferred',
          reason: 'circuit_open',
          retryAfterMs: 5_000,
        },
        delayMs: 2_560,
      },
      { outcome: { kind: 'deferred', reason: 'rate_limited' }, delayMs: 20 },
    ])(
      'takes a $outcome.reason park delay from the policy, scaled',
      async ({ outcome, delayMs }) => {
        inner.outcome = outcome;
        handler = new RetryHandler(inner, retries, {
          policy: new RetryPolicy({ timeScale: 1000, minDelayMs: 20 }),
          rng: () => rng,
          maxAttempts: MAX_ATTEMPTS,
        });

        await handler.handle(message);

        expect(retries.parked[0]?.delayMs).toBe(delayMs);
      },
    );

    it('reports that it parked the job', async () => {
      const handled = await handler.handle(message);

      expect(handled).toEqual({
        job: baseJob,
        outcome: deferred,
        next: { kind: 'parked', delayMs: 5_000 },
      });
    });

    it('does not resolve before the broker has confirmed the park, so the ack waits for it', async () => {
      retries.hold();
      let resolved = false;
      const handled = handler.handle(message).then((result) => {
        resolved = true;
        return result;
      });

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(resolved).toBe(false);

      retries.release?.();
      await handled;
      expect(resolved).toBe(true);
      expect(retries.parked).toHaveLength(1);
    });

    it('asks for the original to be kept when the park cannot be published', async () => {
      retries.failWith = new Error('no confirm');

      const rejected = handler.handle(message);

      await expect(rejected).rejects.toBeInstanceOf(RequeueError);
      await expect(rejected).rejects.toMatchObject({
        cause: retries.failWith,
      });
    });
  });
});
