import type { DemoClock } from './demo-api.js';

/** Real time: a monotonic clock, and timers. */
export const systemDemoClock: DemoClock = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};
