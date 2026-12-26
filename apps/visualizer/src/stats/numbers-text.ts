import type { Numbers } from '../playback/story-numbers.js';

const UNKNOWN = '–';

/** The numbers of the story as lines of text. */
export function numbersText({
  deliveredPerSecond,
  successRate,
  latencyMs,
  waiting,
  dead,
}: Numbers): string {
  // Rounded down, so that it says 100% only when nothing was lost.
  const success =
    successRate === null ? UNKNOWN : `${Math.floor(successRate * 100)}%`;
  const latency = latencyMs === null ? UNKNOWN : `${Math.round(latencyMs)} ms`;
  return [
    `${deliveredPerSecond.toFixed(1)} delivered per second`,
    `${success} of finished deliveries delivered`,
    `${latency} for 95% of calls`,
    `${waiting} waiting`,
    `${dead} dead letters`,
  ].join('\n');
}
