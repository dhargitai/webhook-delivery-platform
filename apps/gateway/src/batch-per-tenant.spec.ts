import type { AttemptView } from '@wdp/core';
import { concat, NEVER, type Observable, of } from 'rxjs';
import { TestScheduler } from 'rxjs/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  batchPerTenant,
  LIVE_FEED_MAX_BATCH,
  LIVE_FEED_WINDOW_MS,
  type TenantAttempt,
} from './batch-per-tenant.js';

function view(n: number): AttemptView {
  return {
    id: n.toString(16).padStart(24, '0'),
    endpoint_id: 'endpoint-1',
    event_id: `event-${n}`,
    delivery_id: `delivery-${n}`,
    attempt_no: 1,
    ts: '2026-12-11T12:00:00.000Z',
    status: 'success',
    http_status: 200,
    latency_ms: 5,
    response_snippet: 'ok',
    error: null,
    replay_id: null,
  };
}

const of_ = (tenantId: string, n: number): TenantAttempt => ({
  tenantId,
  attempt: view(n),
});

describe('batchPerTenant', () => {
  let scheduler: TestScheduler;

  beforeEach(() => {
    scheduler = new TestScheduler((actual, expected) => {
      expect(actual).toEqual(expected);
    });
  });

  // The windows repeat for as long as a tenant has a group, so every
  // expectation unsubscribes at a fixed frame.
  const until = (frames: number) => `^ ${frames - 1}ms !`;

  it('ships the PRD batching: 250 ms windows of at most 100 attempts', () => {
    expect(LIVE_FEED_WINDOW_MS).toBe(250);
    expect(LIVE_FEED_MAX_BATCH).toBe(100);
  });

  it("sends a tenant's attempts of one window as one batch, when the window ends", () => {
    scheduler.run(({ hot, expectObservable }) => {
      const attempts$ = hot('a 9ms b', { a: of_('t1', 1), b: of_('t1', 2) });
      const released$ = hot<string>('');

      expectObservable(
        batchPerTenant(attempts$, {
          windowMs: 250,
          maxBatch: 100,
          released$,
        }),
        until(1000),
      ).toBe('250ms x', {
        x: { tenantId: 't1', attempts: [view(1), view(2)] },
      });
    });
  });

  it('never puts more than maxBatch attempts in a batch: a full one goes at once', () => {
    scheduler.run(({ hot, expectObservable }) => {
      const many = Array.from({ length: 101 }, (_, n) => of_('t1', n));
      // Kept open, like the feed: a source that completes would end the group
      // and flush the 101st at once.
      const attempts$: Observable<TenantAttempt> = concat(of(...many), NEVER);
      const released$ = hot<string>('');

      expectObservable(
        batchPerTenant(attempts$, {
          windowMs: 250,
          maxBatch: 100,
          released$,
        }),
        until(1000),
      ).toBe('x 249ms y', {
        x: {
          tenantId: 't1',
          attempts: many.slice(0, 100).map((m) => m.attempt),
        },
        y: { tenantId: 't1', attempts: [view(100)] },
      });
    });
  });

  it("never mixes two tenants' attempts in one batch", () => {
    scheduler.run(({ hot, expectObservable }) => {
      const attempts$ = hot('a 9ms b 9ms c', {
        a: of_('t1', 1),
        b: of_('t2', 2),
        c: of_('t1', 3),
      });
      const released$ = hot<string>('');

      // t1's window opened at frame 0, t2's at frame 10, with its first attempt.
      expectObservable(
        batchPerTenant(attempts$, {
          windowMs: 250,
          maxBatch: 100,
          released$,
        }),
        until(1000),
      ).toBe('250ms x 9ms y', {
        x: { tenantId: 't1', attempts: [view(1), view(3)] },
        y: { tenantId: 't2', attempts: [view(2)] },
      });
    });
  });

  it('sends nothing for a window without attempts', () => {
    scheduler.run(({ hot, expectObservable }) => {
      const attempts$ = hot('a 599ms b', { a: of_('t1', 1), b: of_('t1', 2) });
      const released$ = hot<string>('');

      // Windows end at 250, 500 (empty), 750 and 1000.
      expectObservable(
        batchPerTenant(attempts$, {
          windowMs: 250,
          maxBatch: 100,
          released$,
        }),
        until(1100),
      ).toBe('250ms x 499ms y', {
        x: { tenantId: 't1', attempts: [view(1)] },
        y: { tenantId: 't1', attempts: [view(2)] },
      });
    });
  });

  it('flushes a released tenant at once and stops its windows', () => {
    scheduler.run(({ hot, expectObservable }) => {
      const attempts$ = hot('a', { a: of_('t1', 1) });
      const released$ = hot('100ms r', { r: 't1' });

      expectObservable(
        batchPerTenant(attempts$, {
          windowMs: 250,
          maxBatch: 100,
          released$,
        }),
        until(1000),
      ).toBe('100ms x', {
        x: { tenantId: 't1', attempts: [view(1)] },
      });
    });
  });

  it('batches a released tenant again once it has attempts again', () => {
    scheduler.run(({ hot, expectObservable }) => {
      const attempts$ = hot('a 199ms b', { a: of_('t1', 1), b: of_('t1', 2) });
      const released$ = hot('100ms r', { r: 't1' });

      // A new window opens with the attempt at frame 200.
      expectObservable(
        batchPerTenant(attempts$, {
          windowMs: 250,
          maxBatch: 100,
          released$,
        }),
        until(1000),
      ).toBe('100ms x 349ms y', {
        x: { tenantId: 't1', attempts: [view(1)] },
        y: { tenantId: 't1', attempts: [view(2)] },
      });
    });
  });

  it("leaves another tenant's batch alone when one is released", () => {
    scheduler.run(({ hot, expectObservable }) => {
      const attempts$ = hot('(ab)', { a: of_('t1', 1), b: of_('t2', 2) });
      const released$ = hot('100ms r', { r: 't1' });

      expectObservable(
        batchPerTenant(attempts$, {
          windowMs: 250,
          maxBatch: 100,
          released$,
        }),
        until(1000),
      ).toBe('100ms x 149ms y', {
        x: { tenantId: 't1', attempts: [view(1)] },
        y: { tenantId: 't2', attempts: [view(2)] },
      });
    });
  });
});
