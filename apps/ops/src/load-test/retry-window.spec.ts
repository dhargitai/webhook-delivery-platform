import { RetryPolicy } from '@wdp/core';
import { describe, expect, it } from 'vitest';
import { retryWindowMs } from './retry-window.js';

describe('retryWindowMs', () => {
  it("is the first retry's longest jitter bucket: 1.2 x 5 s at scale 1", () => {
    expect(
      retryWindowMs(new RetryPolicy({ timeScale: 1, minDelayMs: 0 })),
    ).toBe(6_000);
  });

  it('follows the scale and its floor, as the worker does', () => {
    // 6 s / 30 is 200 ms, below the demo floor of 500 ms.
    expect(
      retryWindowMs(new RetryPolicy({ timeScale: 30, minDelayMs: 500 })),
    ).toBe(500);
    expect(
      retryWindowMs(new RetryPolicy({ timeScale: 10, minDelayMs: 0 })),
    ).toBe(600);
  });
});
