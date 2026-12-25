import { describe, expect, it } from 'vitest';
import type { DrawnMove } from '../engine/journeys.js';
import { WORLD } from '../simulator/world.js';
import { BARRIER } from '../tuning/barrier.js';
import { CALM } from '../tuning/calm.js';
import { CAPSULES } from '../tuning/capsules.js';
import { LAYOUT } from '../tuning/layout.js';
import { TUBES } from '../tuning/tubes.js';
import { curveRows } from './curve-rows.js';
import { storyRoutes } from './story-routes.js';
import { tubeCurve } from './tube-curve.js';
import { TUBE_LIST } from './tube-list.js';

const SETTINGS = {
  handle: TUBES.handle,
  speed: CAPSULES.speed,
  pull: CAPSULES.suction,
  kick: CAPSULES.kick,
  lineGap: CAPSULES.lineGap,
};
/** The first in line, or no line at all. */
const FIRST = { from: 0, to: 0 };
const KITCHEN = { tenantId: 'bakery', endpointId: 'bakery-kitchen' };
const MOVES: DrawnMove[] = [
  'inbound',
  'deliver',
  'moveUp',
  'accept',
  'bounce',
  'toBarrier',
  'turnBack',
  'toLoop',
  'circle',
  'fromLoop',
  'drop',
];

describe('storyRoutes', () => {
  it('has a tube for every move of every endpoint of the story', () => {
    const routes = storyRoutes(SETTINGS);
    const tubes = [...TUBE_LIST.map(({ id }) => id), 'loop'];

    for (const { id: tenantId, endpoints } of WORLD.tenants) {
      for (const { id: endpointId } of endpoints) {
        for (const move of MOVES) {
          const trip = routes(
            move,
            { tenantId, endpointId },
            { from: 1, to: 0 },
          );
          expect(tubes, move).toContain(trip?.tube);
          expect(trip?.durationMs, move).toBeGreaterThan(0);
        }
      }
    }
  });

  it('sends a refused one back through the tube it came by, faster', () => {
    const routes = storyRoutes(SETTINGS);
    const there = routes('deliver', KITCHEN, FIRST);
    const back = routes('bounce', KITCHEN, FIRST);

    expect(back?.tube).toBe(there?.tube);
    expect(there).toMatchObject({ from: 0, to: 1 });
    expect(back).toMatchObject({ from: 1, to: 0 });
    expect(back?.durationMs).toBeLessThan(there?.durationMs ?? 0);
  });

  it('knows no way for a stranger', () => {
    const routes = storyRoutes(SETTINGS);
    const stranger = { tenantId: 'stranger', endpointId: 'stranger' };

    expect(routes('inbound', stranger, FIRST)).toBeUndefined();
    expect(routes('deliver', stranger, FIRST)).toBeUndefined();
  });

  it('keeps a line apart by the gap, all of it in the tube', () => {
    const routes = storyRoutes(SETTINGS);
    for (const { id: tenantId, endpoints } of WORLD.tenants) {
      for (const { id: endpointId } of endpoints) {
        const delivery = { tenantId, endpointId };
        const stops = [0, 1, 2, 3, 50].map(
          (to) => routes('deliver', delivery, { from: 0, to })?.to ?? 0,
        );
        const tube = TUBE_LIST.find(
          ({ to }) => to.id === `${endpointId}:hatch`,
        )!;
        const length = tubeCurve(tube.from, tube.to, TUBES.handle).getLength();

        expect(stops[0]).toBe(1);
        for (const place of [1, 2, 3]) {
          const apart = (stops[place - 1]! - stops[place]!) * length;
          expect(apart).toBeCloseTo(CAPSULES.lineGap, 5);
        }
        // No tube is that long: the rest share the last place in it.
        expect(stops[4]! * length).toBeGreaterThan(CAPSULES.lineGap / 2);
      }
    }
    expect(CAPSULES.lineGap).toBeGreaterThan(CAPSULES.size * CAPSULES.length);
  });

  it('stops just before the barrier, and turns back from there', () => {
    const routes = storyRoutes(SETTINGS);
    for (const { id: tenantId, endpoints } of WORLD.tenants) {
      for (const { id: endpointId } of endpoints) {
        const delivery = { tenantId, endpointId };
        const there = routes('toBarrier', delivery, FIRST)!;
        const tube = TUBE_LIST.find(({ id }) => id === there.tube)!;
        const length = tubeCurve(tube.from, tube.to, TUBES.handle).getLength();
        const nose = there.to * length + (CAPSULES.size * CAPSULES.length) / 2;

        expect(there.from).toBe(0);
        expect(BARRIER.at * length - nose).toBeGreaterThan(0);
        expect(BARRIER.at * length - nose).toBeLessThan(0.15);
        expect(routes('turnBack', delivery, FIRST)).toMatchObject({
          tube: there.tube,
          from: there.to,
          to: 0,
        });
      }
    }
  });

  it('comes back no faster than it cruises for those who want less motion', () => {
    const calm = storyRoutes({ ...SETTINGS, ...CALM.capsule });
    const { tube, durationMs } = calm('bounce', KITCHEN, FIRST)!;
    const { from, to } = TUBE_LIST.find(({ id }) => id === tube)!;
    const length = tubeCurve(from, to, TUBES.handle).getLength();

    expect(durationMs).toBeCloseTo((length / SETTINGS.speed) * 1_000, 3);
  });

  it('goes round the loop as fast as through a tube', () => {
    const lap = storyRoutes(SETTINGS)('circle', KITCHEN, FIRST);
    const ring = curveRows(LAYOUT, TUBES.handle).find(
      ({ id }) => id === 'loop',
    );
    const seconds = (ring?.curve.getLength() ?? 0) / CAPSULES.speed;

    expect(lap).toMatchObject({ tube: 'loop', from: 0, to: 1 });
    expect(lap?.durationMs).toBeCloseTo(seconds * 1_000, 3);
  });

  it('leaves the line from where it stood', () => {
    const routes = storyRoutes(SETTINGS);
    const { to: stood } = routes('deliver', KITCHEN, { from: 0, to: 2 })!;
    const { to: next } = routes('deliver', KITCHEN, { from: 0, to: 1 })!;
    const leave = { from: 2, to: 0 };

    expect(routes('accept', KITCHEN, leave)).toMatchObject({
      from: stood,
      to: 1,
    });
    expect(routes('bounce', KITCHEN, leave)).toMatchObject({
      from: stood,
      to: 0,
    });
    expect(routes('moveUp', KITCHEN, { from: 2, to: 1 })).toMatchObject({
      from: stood,
      to: next,
    });
  });

  it('takes half as long at twice the speed', () => {
    const slow = storyRoutes(SETTINGS)('deliver', KITCHEN, FIRST);
    const fast = storyRoutes({
      ...SETTINGS,
      speed: SETTINGS.speed * 2,
    })('deliver', KITCHEN, FIRST);

    expect(fast?.durationMs).toBeCloseTo((slow?.durationMs ?? 0) / 2, 5);
  });
});
