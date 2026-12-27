import { describe, expect, it } from 'vitest';
import { isGateShut } from './gate.js';

const QUIET = { calling: false, stopping: false };

describe('isGateShut', () => {
  it('follows the circuit when nobody is on the way', () => {
    expect(isGateShut('closed', QUIET)).toBe(false);
    expect(isGateShut('open', QUIET)).toBe(true);
    expect(isGateShut('half_open', QUIET)).toBe(true);
  });

  it('lets a capsule through that is really called, whatever the circuit', () => {
    const calling = { calling: true, stopping: true };

    expect(isGateShut('open', calling)).toBe(false);
    expect(isGateShut('half_open', calling)).toBe(false);
  });

  it('stays shut for one that was stopped, though the circuit is closed again', () => {
    expect(isGateShut('closed', { calling: false, stopping: true })).toBe(true);
  });
});
