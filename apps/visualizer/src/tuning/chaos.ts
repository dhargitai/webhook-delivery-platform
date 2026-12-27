import type { EndpointBehaviour } from '../simulator/behaviour.js';

/** What a visitor can do to the endpoints. */
export const CHAOS = {
  /**
   * What the one button breaks. It gets the most deliveries, so it is the first
   * to show it: a bounce after about 2 s and a red lamp after about 6 s.
   */
  breaks: 'bakery-accounts',
  /** The choices for each endpoint. The simulator knows more. */
  behaviours: [
    'healthy',
    'slow',
    'flaky',
    'down',
  ] satisfies EndpointBehaviour[],
} as const;
