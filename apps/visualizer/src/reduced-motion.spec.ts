import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useReducedMotion } from './reduced-motion.js';

/** A system whose setting can be changed while the page is open. */
function systemWith(reduced: boolean) {
  const query = Object.assign(new EventTarget(), { matches: reduced });
  const asked: string[] = [];
  vi.stubGlobal('matchMedia', (text: string) => {
    asked.push(text);
    return query;
  });
  return {
    asked,
    change: (matches: boolean) => {
      query.matches = matches;
      query.dispatchEvent(new Event('change'));
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('useReducedMotion', () => {
  it('follows the setting of the system, also when it changes', () => {
    const system = systemWith(true);
    const { result } = renderHook(() => useReducedMotion());

    expect(system.asked).toContain('(prefers-reduced-motion: reduce)');
    expect(result.current).toBe(true);

    act(() => system.change(false));
    expect(result.current).toBe(false);
  });
});
