import { describe, expect, it } from 'vitest';
import { ShownCircuits } from './shown-circuits.js';

describe('ShownCircuits', () => {
  it('shows a circuit closed until it changes, and each one apart', () => {
    const circuits = new ShownCircuits();
    expect(circuits.at('kitchen')).toBe('closed');

    circuits.show('kitchen', 'open');

    expect(circuits.at('kitchen')).toBe('open');
    expect(circuits.at('accounts')).toBe('closed');
  });

  it('forgets everything when another story starts', () => {
    const circuits = new ShownCircuits();
    circuits.show('kitchen', 'open');

    circuits.reset();

    expect(circuits.at('kitchen')).toBe('closed');
  });
});
