import { type MouseEvent, type PointerEvent, useRef } from 'react';
import { SELECTION } from '../tuning/selection.js';

/**
 * The handlers for the area around the canvas, to hear a click that chose
 * nothing in the scene.
 *
 * React Three Fiber has `onPointerMissed` for this, but it takes anything over
 * 2 px for a drag, and a finger moves more than that in an ordinary tap. It
 * hears a click before this area does, so what was hit has marked it by then
 * (`selectOnClick`).
 */
export function useClicksElsewhere(
  isEnabled: boolean,
  onElsewhere: () => void,
) {
  // Kept from one render to the next: there may be one during a drag.
  const down = useRef({ x: 0, y: 0 });
  return {
    onPointerDown: ({ clientX: x, clientY: y }: PointerEvent) => {
      down.current = { x, y };
    },
    onClick: (event: MouseEvent) => {
      // The browser's own event: React's keeps a copy from when it was made.
      if (!isEnabled || event.nativeEvent.defaultPrevented) return;
      const { x, y } = down.current;
      const moved = Math.hypot(event.clientX - x, event.clientY - y);
      if (moved <= SELECTION.slack) onElsewhere();
    },
  };
}
