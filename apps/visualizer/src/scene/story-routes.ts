import { cruiseDuration } from '../engine/easing.js';
import type { Routes, Trip } from '../engine/journeys.js';
import { CAPSULES } from '../tuning/capsules.js';
import { tubeCurve } from './tube-curve.js';
import { TUBE_LIST } from './tube-list.js';

/** The tubes of our layout as the ways of the story, with their times. */
export function storyRoutes({
  handle,
  speed,
  pull,
}: {
  handle: number;
  /** In world units per second. */
  speed: number;
  /** The share of a trip's time spent speeding up, or slowing down. */
  pull: number;
}): Routes {
  // Both ways have one end where a capsule rests, the station or the hatch, so
  // both take the time of one that speeds up or slows down.
  const trips = new Map(
    TUBE_LIST.map(({ id, from, to }): [string, Trip] => {
      const length = tubeCurve(from, to, handle).getLength();
      const durationMs = cruiseDuration(length, speed, pull) * 1_000;
      return [id, { tube: id, durationMs }];
    }),
  );
  return {
    toSorter: (tenantId) => trips.get(`${tenantId}:out>sorter:in:${tenantId}`),
    toHatch: (endpointId) =>
      trips.get(`sorter:out:${endpointId}>${endpointId}:hatch`),
    acceptMs: CAPSULES.appear * 1_000,
  };
}
