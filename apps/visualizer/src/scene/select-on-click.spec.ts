import { describe, expect, it, vi } from 'vitest';
import { selectOnClick } from './select-on-click.js';

/** A click whose pointer moved this many pixels between down and up. */
const clickAfter = (delta: number) => ({
  delta,
  stopPropagation: vi.fn(),
  nativeEvent: new MouseEvent('click', { cancelable: true }),
});

describe('selectOnClick', () => {
  it('selects, and keeps the click from a building behind this one', () => {
    const onSelect = vi.fn();
    const click = clickAfter(0);

    selectOnClick('kitchen', onSelect)(click);

    expect(onSelect).toHaveBeenCalledExactlyOnceWith('kitchen');
    expect(click.stopPropagation).toHaveBeenCalled();
  });

  it('forgives a hand that is not quite still', () => {
    const onSelect = vi.fn();

    selectOnClick('kitchen', onSelect)(clickAfter(3));

    expect(onSelect).toHaveBeenCalled();
  });

  it('selects nothing at the end of a drag', () => {
    const onSelect = vi.fn();

    selectOnClick('kitchen', onSelect)(clickAfter(40));

    expect(onSelect).not.toHaveBeenCalled();
  });
});
