import { useGesture } from '@use-gesture/react';
import { type RefObject, useEffect } from 'react';
import { CAMERA } from '../tuning/camera.js';
import type { Point, VisitorView } from './visitor-view.js';
import { wheelZoom } from './wheel-zoom.js';

/**
 * Lets a visitor zoom and move the view with a mouse, a trackpad or fingers.
 * A plain wheel is left to the page, and so is one finger while the whole
 * scene is visible (see `touchAction` in the scene), so the canvas never traps
 * someone who only wants to scroll past it.
 */
export function useVisitorGestures(
  area: RefObject<HTMLElement | null>,
  view: VisitorView,
): void {
  useGesture(
    {
      onDrag: ({ delta: [x, y], pinching, cancel }) => {
        // The first finger of a pinch starts as a drag.
        if (pinching) return cancel();
        view.moveBy({ x, y: -y });
      },
      onPinch: ({
        origin: [x, y],
        offset: [zoom],
        memo,
      }: {
        origin: [number, number];
        offset: [number, number];
        memo?: Point;
      }): Point => {
        // Two fingers that move together also drag the scene along.
        if (memo) view.moveBy({ x: x - memo.x, y: memo.y - y });
        view.zoomTo(zoom, fromMiddle(area.current, x, y));
        return { x, y };
      },
    },
    {
      target: area,
      eventOptions: { passive: false },
      pinch: {
        scaleBounds: { min: 1, max: CAMERA.maxZoom },
        from: () => [view.zoom, 0],
        // Touch events, since the browser ends the pointer events of a finger
        // as soon as it takes that finger for scrolling.
        pointer: { touch: true },
        // Its steps suit a trackpad, but one notch of a mouse would double
        // the zoom. The effect below does both.
        pinchOnWheel: false,
      },
    },
  );

  useEffect(() => {
    const element = area.current;
    if (element === null) return;
    // Browsers report a pinch on a trackpad as a wheel with Ctrl held down.
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      view.zoomTo(
        view.zoom * wheelZoom(event),
        fromMiddle(element, event.clientX, event.clientY),
      );
    };
    // Two fingers are ours, or the page would scroll or zoom along.
    const onTouch = (event: TouchEvent) => {
      if (event.touches.length > 1 && event.cancelable) event.preventDefault();
    };
    // Not passive, which React's own handlers can be: only then may a handler
    // keep the browser from doing what it would.
    const active = { passive: false };
    element.addEventListener('wheel', onWheel, active);
    element.addEventListener('touchstart', onTouch, active);
    element.addEventListener('touchmove', onTouch, active);
    return () => {
      element.removeEventListener('wheel', onWheel);
      element.removeEventListener('touchstart', onTouch);
      element.removeEventListener('touchmove', onTouch);
    };
  }, [area, view]);
}

/** A point of the window, seen from the middle of `element`, with y up. */
function fromMiddle(
  element: HTMLElement | null,
  clientX: number,
  clientY: number,
): Point {
  if (element === null) return { x: 0, y: 0 };
  const { left, top, width, height } = element.getBoundingClientRect();
  return {
    x: clientX - left - width / 2,
    y: top + height / 2 - clientY,
  };
}
