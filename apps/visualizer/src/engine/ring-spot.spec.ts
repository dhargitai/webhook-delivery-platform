import { describe, expect, it } from 'vitest';
import { seedOf } from './capsule-source.js';
import { RING_SPOTS, ringSpot } from './ring-spot.js';

/** The spots of many capsules, and how many have each. */
function spots(count: number) {
  const found = new Map<string, number>();
  for (let place = 0; place < count; place++) {
    const { right, above } = ringSpot(seedOf(place), 1);
    const spot = `${right.toFixed(3)} ${above.toFixed(3)}`;
    found.set(spot, (found.get(spot) ?? 0) + 1);
  }
  return found;
}

describe('ringSpot', () => {
  it('spreads capsules evenly over its spots', () => {
    const found = [...spots(700).values()];

    expect(found).toHaveLength(RING_SPOTS);
    expect(Math.min(...found)).toBeGreaterThan(95);
    expect(Math.max(...found)).toBeLessThan(105);
  });

  it('keeps every two spots at least the distance apart', () => {
    const points = [...spots(700).keys()].map((s) => s.split(' ').map(Number));

    points.forEach(([x, y], i) => {
      for (const [otherX, otherY] of points.slice(i + 1)) {
        const apart = Math.hypot(x! - otherX!, y! - otherY!);
        expect(apart).toBeGreaterThan(0.998);
      }
    });
  });
});
