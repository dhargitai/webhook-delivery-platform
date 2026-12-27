import { describe, expect, it } from 'vitest';
import { Agenda } from './agenda.js';
import { createRandom } from './random.js';

/** Takes everything due by `until`, in the order the agenda gives it. */
function drain(agenda: Agenda<string>, until = Infinity): string[] {
  const taken: string[] = [];
  for (;;) {
    const entry = agenda.takeDue(until);
    if (entry === undefined) return taken;
    taken.push(entry.item);
  }
}

describe('Agenda', () => {
  it('gives the earliest first, whatever order they were added in', () => {
    const agenda = new Agenda<string>();
    agenda.add(30, 'c');
    agenda.add(10, 'a');
    agenda.add(20, 'b');

    expect(drain(agenda)).toEqual(['a', 'b', 'c']);
  });

  it('gives what is due at the same time in the order it was added', () => {
    const agenda = new Agenda<string>();
    const names = Array.from({ length: 50 }, (_, i) => `item-${i}`);
    for (const name of names) agenda.add(5, name);

    expect(drain(agenda)).toEqual(names);
  });

  it('holds back what is not due yet, and counts the moment itself as due', () => {
    const agenda = new Agenda<string>();
    agenda.add(10, 'due');
    agenda.add(11, 'later');

    expect(drain(agenda, 10)).toEqual(['due']);
    expect(drain(agenda, 11)).toEqual(['later']);
  });

  it('stays in order while items are added and taken in turns', () => {
    const agenda = new Agenda<string>();
    const random = createRandom(3);
    let clock = 0;
    const times: number[] = [];
    for (let i = 0; i < 20; i++) agenda.add(random() * 100, 'x');
    for (let i = 0; i < 2_000; i++) {
      const entry = agenda.takeDue(Infinity);
      if (entry === undefined) break;
      clock = entry.at;
      times.push(clock);
      agenda.add(clock + random() * 100, 'x');
    }

    expect(times).toHaveLength(2_000);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });
});
