import { describe, expect, it } from 'vitest';
import type { DrawnMove } from '../engine/journeys.js';
import { WORLD } from '../simulator/world.js';
import { CAPSULES } from '../tuning/capsules.js';
import { TUBES } from '../tuning/tubes.js';
import { storyRoutes } from './story-routes.js';
import { TUBE_LIST } from './tube-list.js';

const SETTINGS = {
  handle: TUBES.handle,
  speed: CAPSULES.speed,
  pull: CAPSULES.suction,
  kick: CAPSULES.kick,
};
const KITCHEN = { tenantId: 'bakery', endpointId: 'bakery-kitchen' };
const MOVES: DrawnMove[] = [
  'inbound',
  'deliver',
  'accept',
  'bounce',
  'toLoop',
  'fromLoop',
  'drop',
];

describe('storyRoutes', () => {
  it('has a tube for every move of every endpoint of the story', () => {
    const routes = storyRoutes(SETTINGS);
    const tubes = TUBE_LIST.map(({ id }) => id);

    for (const { id: tenantId, endpoints } of WORLD.tenants) {
      for (const { id: endpointId } of endpoints) {
        for (const move of MOVES) {
          const trip = routes(move, { tenantId, endpointId });
          expect(tubes, move).toContain(trip?.tube);
          expect(trip?.durationMs, move).toBeGreaterThan(0);
        }
      }
    }
  });

  it('sends a refused one back through the tube it came by, faster', () => {
    const routes = storyRoutes(SETTINGS);
    const there = routes('deliver', KITCHEN);
    const back = routes('bounce', KITCHEN);

    expect(back?.tube).toBe(there?.tube);
    expect(back?.durationMs).toBeLessThan(there?.durationMs ?? 0);
  });

  it('knows no way for a stranger', () => {
    const routes = storyRoutes(SETTINGS);
    const stranger = { tenantId: 'stranger', endpointId: 'stranger' };

    expect(routes('inbound', stranger)).toBeUndefined();
    expect(routes('deliver', stranger)).toBeUndefined();
  });

  it('takes half as long at twice the speed', () => {
    const slow = storyRoutes(SETTINGS)('deliver', KITCHEN);
    const fast = storyRoutes({
      ...SETTINGS,
      speed: SETTINGS.speed * 2,
    })('deliver', KITCHEN);

    expect(fast?.durationMs).toBeCloseTo((slow?.durationMs ?? 0) / 2, 5);
  });
});
