import { describe, expect, it, vi } from 'vitest';
import { type Point, VisitorView } from './visitor-view.js';

const MAX_ZOOM = 6;
/** Half of the scene, in world units, as the camera sees it. */
const REACH = { x: 10, y: 6 };
const FIT = { zoom: 40, reach: REACH };

function createView(): VisitorView {
  const view = new VisitorView(MAX_ZOOM);
  view.fitTo(FIT);
  return view;
}

/** What the visitor sees at a point of the canvas, in world units. */
function seenAt(view: VisitorView, pointer: Point): Point {
  const pixelsPerUnit = FIT.zoom * view.zoom;
  return {
    x: view.offset.x + pointer.x / pixelsPerUnit,
    y: view.offset.y + pointer.y / pixelsPerUnit,
  };
}

describe('VisitorView', () => {
  it('keeps what is under the pointer in its place while zooming in', () => {
    const view = createView();
    const pointer = { x: 300, y: -120 };
    const before = seenAt(view, pointer);

    view.zoomTo(2, pointer);
    view.zoomTo(5, pointer);

    expect(seenAt(view, pointer).x).toBeCloseTo(before.x);
    expect(seenAt(view, pointer).y).toBeCloseTo(before.y);
    expect(view.zoom).toBe(5);
  });

  it('moves the scene along with the pointer that drags it', () => {
    const view = createView();
    view.zoomTo(3);
    const grabbed = seenAt(view, { x: 0, y: 0 });

    view.moveBy({ x: 90, y: -60 });

    expect(seenAt(view, { x: 90, y: -60 }).x).toBeCloseTo(grabbed.x);
    expect(seenAt(view, { x: 90, y: -60 }).y).toBeCloseTo(grabbed.y);
  });

  it('zooms no closer than its limit, and no further than the whole scene', () => {
    const view = createView();

    view.zoomTo(50);
    expect(view.zoom).toBe(MAX_ZOOM);

    view.zoomTo(0.1);
    expect(view.zoom).toBe(1);
  });

  it('stops at the edges of the scene, so that it cannot be lost', () => {
    const view = createView();
    view.zoomTo(4);

    view.moveBy({ x: -100_000, y: 100_000 });

    // Half of what was visible at 1 still fits between here and the edge.
    expect(view.offset.x).toBeCloseTo(REACH.x * (1 - 1 / 4));
    expect(view.offset.y).toBeCloseTo(-REACH.y * (1 - 1 / 4));
  });

  it('cannot be moved while the whole scene is visible', () => {
    const view = createView();

    view.moveBy({ x: 200, y: 200 });

    expect(view.offset.x).toBeCloseTo(0);
    expect(view.offset.y).toBeCloseTo(0);
  });

  it('is back in the middle once zoomed out again, wherever the pointer is', () => {
    const view = createView();
    view.zoomTo(6, { x: 350, y: 200 });

    view.zoomTo(1, { x: -350, y: -200 });

    expect(view.offset.x).toBeCloseTo(0);
    expect(view.offset.y).toBeCloseTo(0);
  });

  it('stays closer and in the same place when the canvas changes its size', () => {
    const view = createView();
    view.zoomTo(3, { x: 200, y: 100 });
    const { zoom, offset } = view;

    view.fitTo({ zoom: 17, reach: REACH });

    expect(view.zoom).toBe(zoom);
    expect(view.offset).toEqual(offset);
  });

  it('tells its listeners of a change, until they stop listening', () => {
    const view = createView();
    const listener = vi.fn();
    const stop = view.subscribe(listener);

    view.zoomTo(2);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(view.isZoomedIn()).toBe(true);

    stop();
    view.reset();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(view.isZoomedIn()).toBe(false);
  });
});
