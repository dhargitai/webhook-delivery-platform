import { type MouseEvent, type PointerEvent, useRef } from 'react';
import { SELECTION } from '../tuning/selection.js';

/** Where in the window, in pixels, and with what. */
export interface Click {
  x: number;
  y: number;
  isTouch: boolean;
}

/**
 * The handlers for the area around the canvas, to hear a click before the
 * objects in the scene do, and after them if none of them was hit.
 *
 * React Three Fiber has `onPointerMissed` for the second, but it takes anything
 * over 2 px for a drag, and a finger moves more than that in an ordinary tap. It
 * hears a click before `onClick` here does, so what was hit has marked it by
 * then (`selectOnClick`).
 */
export function useSceneClicks({
  isEnabled,
  onFirst,
  onElsewhere,
}: {
  isEnabled: boolean;
  /** Returns whether the click was for it. Then nobody else hears of it. */
  onFirst: (click: Click) => boolean;
  onElsewhere: () => void;
}) {
  // Kept from one render to the next: there may be one during a drag.
  const down = useRef<Click>({ x: 0, y: 0, isTouch: false });
  const isClick = ({ clientX, clientY }: MouseEvent): boolean => {
    const { x, y } = down.current;
    return isEnabled && Math.hypot(clientX - x, clientY - y) <= SELECTION.slack;
  };
  return {
    onPointerDown: ({ clientX: x, clientY: y, pointerType }: PointerEvent) => {
      down.current = { x, y, isTouch: pointerType === 'touch' };
    },
    // On its way down to the canvas, so it can be kept from getting there.
    onClickCapture: (event: MouseEvent) => {
      if (!isClick(event)) return;
      const { clientX: x, clientY: y } = event;
      const { isTouch } = down.current;
      if (onFirst({ x, y, isTouch })) event.stopPropagation();
    },
    onClick: (event: MouseEvent) => {
      // The browser's own event: React's keeps a copy from when it was made.
      if (event.nativeEvent.defaultPrevented) return;
      if (isClick(event)) onElsewhere();
    },
  };
}
