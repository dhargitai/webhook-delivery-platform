import { describe, expect, it } from 'vitest';
import type { CircuitState, VizEvent } from '../contract/viz-event.js';
import { ShownCircuits } from './shown-circuits.js';

const TEST_MS = 2_000;

function change(
  seq: number,
  state: CircuitState,
  endpointId = 'kitchen',
): VizEvent {
  return { v: 1, seq, at: seq, type: 'circuit.changed', endpointId, state };
}

describe('ShownCircuits', () => {
  it('shows a circuit closed until it changes, and each one apart', () => {
    const circuits = new ShownCircuits(TEST_MS);
    expect(circuits.at('kitchen', 0)).toBe('closed');

    circuits.add([change(1, 'open')]);

    expect(circuits.at('kitchen', 10)).toBe('open');
    expect(circuits.at('accounts', 10)).toBe('closed');
  });

  it('shows a test that began and ended in one batch, for long enough to see', () => {
    const circuits = new ShownCircuits(TEST_MS);
    circuits.add([change(1, 'open')]);
    circuits.at('kitchen', 0);

    circuits.add([change(2, 'half_open'), change(3, 'closed')]);

    expect(circuits.at('kitchen', 5_000)).toBe('half_open');
    expect(circuits.at('kitchen', 6_900)).toBe('half_open');
    expect(circuits.at('kitchen', 7_000)).toBe('closed');
  });

  it('drops old changes rather than fall ever further behind', () => {
    const circuits = new ShownCircuits(TEST_MS);
    // Far more tests than there is time to show, as after a hidden tab.
    const events = Array.from({ length: 50 }, (_, i) =>
      change(i + 1, i % 2 === 0 ? 'open' : 'half_open'),
    );
    circuits.add([...events, change(51, 'closed')]);

    circuits.at('kitchen', 0);

    expect(circuits.at('kitchen', TEST_MS)).toBe('closed');
  });

  it('ignores an event that comes again', () => {
    const circuits = new ShownCircuits(TEST_MS);
    circuits.add([change(1, 'open'), change(2, 'closed')]);
    circuits.at('kitchen', 0);

    circuits.add([change(1, 'open')]);

    expect(circuits.at('kitchen', 10)).toBe('closed');
  });

  it('forgets everything when another story starts, whose events count from 0 again', () => {
    const circuits = new ShownCircuits(TEST_MS);
    circuits.add([change(90, 'open')]);
    expect(circuits.at('kitchen', 0)).toBe('open');

    circuits.reset();
    expect(circuits.at('kitchen', 10)).toBe('closed');

    circuits.add([change(0, 'open')]);
    expect(circuits.at('kitchen', 20)).toBe('open');
  });
});
