import { describe, expect, it } from 'vitest';
import { WORLD } from '../simulator/world.js';
import { CAPSULES } from '../tuning/capsules.js';
import { TUBES } from '../tuning/tubes.js';
import { storyRoutes } from './story-routes.js';
import { TUBE_LIST } from './tube-list.js';

const SETTINGS = {
  handle: TUBES.handle,
  speed: CAPSULES.speed,
  pull: CAPSULES.suction,
};

describe('storyRoutes', () => {
  it('has a tube for every tenant and every endpoint of the story', () => {
    const { toSorter, toHatch } = storyRoutes(SETTINGS);
    const tubes = TUBE_LIST.map(({ id }) => id);

    for (const { id, endpoints } of WORLD.tenants) {
      expect(tubes).toContain(toSorter(id)?.tube);
      for (const endpoint of endpoints) {
        expect(tubes).toContain(toHatch(endpoint.id)?.tube);
      }
    }
  });

  it('knows no way for a stranger', () => {
    const { toSorter, toHatch } = storyRoutes(SETTINGS);

    expect(toSorter('stranger')).toBeUndefined();
    expect(toHatch('stranger')).toBeUndefined();
  });

  it('takes half as long at twice the speed', () => {
    const slow = storyRoutes(SETTINGS).toHatch('bakery-kitchen');
    const fast = storyRoutes({
      ...SETTINGS,
      speed: SETTINGS.speed * 2,
    }).toHatch('bakery-kitchen');

    expect(fast?.durationMs).toBeCloseTo((slow?.durationMs ?? 0) / 2, 5);
  });
});
