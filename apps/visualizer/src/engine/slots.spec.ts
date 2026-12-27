import { describe, expect, it } from 'vitest';
import { createRandom, pick } from '../simulator/random.js';
import { Slots } from './slots.js';

describe('Slots', () => {
  it('gives each capsule a slot of its own, which it keeps', () => {
    const slots = new Slots(3);

    expect(slots.take('a')).toBe(0);
    expect(slots.take('b')).toBe(1);
    // The same delivery may be announced twice.
    expect(slots.take('a')).toBe(0);

    expect(slots.slotOf('b')).toBe(1);
    expect(slots.drawn).toBe(2);
  });

  it('uses a slot again once its capsule is gone', () => {
    const slots = new Slots(2);
    slots.take('a');
    slots.take('b');

    expect(slots.release('a')).toBe(0);

    expect(slots.slotOf('a')).toBeUndefined();
    expect(slots.take('c')).toBe(0);
    expect(slots.slotOf('b')).toBe(1);
  });

  it('frees a slot once, even when it is told twice', () => {
    const slots = new Slots(3);
    slots.take('a');
    slots.release('a');

    expect(slots.release('a')).toBeUndefined();

    expect(slots.take('b')).not.toBe(slots.take('c'));
  });

  it('counts a capsule that finds no slot, but never draws it later', () => {
    const slots = new Slots(1);
    slots.take('a');

    expect(slots.take('late')).toBeUndefined();
    expect(slots).toMatchObject({ drawn: 1, live: 2 });

    // There is room now, but it would appear out of nowhere, half way.
    slots.release('a');
    expect(slots.take('late')).toBeUndefined();
    expect(slots).toMatchObject({ drawn: 0, live: 1 });

    slots.release('late');
    expect(slots.live).toBe(0);
    expect(slots.take('new')).toBe(0);
  });

  it('says how many slots the GPU has to look at', () => {
    const slots = new Slots(100);
    slots.take('a');
    slots.take('b');
    slots.take('c');
    slots.release('a');

    // The one at 2 is still there.
    expect(slots.reach).toBe(3);
  });

  it('starts over with another story', () => {
    const slots = new Slots(1);
    slots.take('a');
    slots.take('late');

    slots.reset();

    expect(slots).toMatchObject({ drawn: 0, live: 0, reach: 0 });
    expect(slots.take('late')).toBe(0);
  });

  it('never gives two capsules the same slot, however they come and go', () => {
    const random = createRandom(1);
    const slots = new Slots(20);
    const live = new Set<string>();

    for (let i = 0; i < 5_000; i++) {
      // More come than there is room for, so it is full now and then.
      if (live.size === 0 || random() < 25 / (25 + live.size)) {
        slots.take(`c${i}`);
        live.add(`c${i}`);
      } else {
        const gone = pick(random, [...live]);
        slots.release(gone);
        live.delete(gone);
      }
      const used = [...live].flatMap((key) => slots.slotOf(key) ?? []);
      expect(new Set(used).size).toBe(used.length);
      expect(slots).toMatchObject({ live: live.size, drawn: used.length });
      expect(Math.max(-1, ...used)).toBeLessThan(Math.min(20, slots.reach));
    }
  });
});
