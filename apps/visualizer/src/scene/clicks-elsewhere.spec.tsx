import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useClicksElsewhere } from './clicks-elsewhere.js';
import { selectOnClick } from './select-on-click.js';

afterEach(cleanup);

/** The scene with one building, which hears of a click before the area does. */
function Area({
  isEnabled = true,
  onSelect = () => {},
  onElsewhere,
}: {
  isEnabled?: boolean;
  onSelect?: (id: string) => void;
  onElsewhere: () => void;
}) {
  const select = selectOnClick('kitchen', onSelect);
  return (
    <div data-testid="area" {...useClicksElsewhere(isEnabled, onElsewhere)}>
      <div
        data-testid="building"
        onClick={({ nativeEvent }) =>
          select({ delta: 0, stopPropagation: () => {}, nativeEvent })
        }
      />
    </div>
  );
}

/** Down at one place and up at another, `moved` pixels to the right. */
function click(id: string, moved = 0) {
  const element = screen.getByTestId(id);
  fireEvent.pointerDown(element, { clientX: 100, clientY: 50 });
  fireEvent.pointerUp(element, { clientX: 100 + moved, clientY: 50 });
  fireEvent.click(element, { clientX: 100 + moved, clientY: 50 });
}

describe('useClicksElsewhere', () => {
  it('hears a click that hit no building, and not one that did', () => {
    const onElsewhere = vi.fn();
    const onSelect = vi.fn();
    render(<Area onElsewhere={onElsewhere} onSelect={onSelect} />);

    click('building');
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('kitchen');
    expect(onElsewhere).not.toHaveBeenCalled();

    click('area');
    expect(onElsewhere).toHaveBeenCalledTimes(1);
  });

  it('forgives a finger that is not quite still', () => {
    const onElsewhere = vi.fn();
    render(<Area onElsewhere={onElsewhere} />);

    // More than the 2 px that React Three Fiber would forgive.
    click('area', 5);

    expect(onElsewhere).toHaveBeenCalledTimes(1);
  });

  it('hears nothing at the end of a drag, also if the scene is drawn anew', () => {
    const onElsewhere = vi.fn();
    const { rerender } = render(<Area onElsewhere={onElsewhere} />);
    const area = screen.getByTestId('area');

    fireEvent.pointerDown(area, { clientX: 100, clientY: 50 });
    rerender(<Area onElsewhere={onElsewhere} />);
    fireEvent.click(area, { clientX: 140, clientY: 50 });

    expect(onElsewhere).not.toHaveBeenCalled();
  });

  it('hears nothing while it is off', () => {
    const onElsewhere = vi.fn();
    render(<Area isEnabled={false} onElsewhere={onElsewhere} />);

    click('area');

    expect(onElsewhere).not.toHaveBeenCalled();
  });
});
