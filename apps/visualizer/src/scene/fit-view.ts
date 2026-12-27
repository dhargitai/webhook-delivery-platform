import type { CameraAngles } from '../tuning/camera.js';
import type { LayoutItem } from '../tuning/layout.js';
import { cameraAxes } from './camera-position.js';
import { add, dot, scale, type Vector } from './vector.js';

export interface View {
  /** Screen pixels per world unit. */
  zoom: number;
  /** The point to look at, which ends up in the middle of the canvas. */
  target: Vector;
  /**
   * From the middle of the scene to its edges, as the camera sees it, in world
   * units.
   */
  reach: { x: number; y: number };
}

/**
 * The closest view from these angles that shows the whole layout.
 *
 * Every corner is projected onto the screen: with an orthographic camera that
 * is a dot product with the screen's right and one with its up, whatever the
 * distance. The outermost corners give the size of the scene as the camera
 * sees it, which then has to fit the canvas both ways.
 *
 * `margin` is the share of the canvas to keep free on each side.
 */
export function fitView(
  layout: readonly LayoutItem[],
  angles: Pick<CameraAngles, 'azimuth' | 'elevation'>,
  canvas: { width: number; height: number },
  margin: number,
): View {
  const { right, up } = cameraAxes(angles);
  const corners = layout.flatMap(cornersOf);
  const across = extent(corners.map((corner) => dot(corner, right)));
  const along = extent(corners.map((corner) => dot(corner, up)));
  const free = 1 - 2 * margin;
  return {
    zoom:
      free *
      Math.min(canvas.width / across.length, canvas.height / along.length),
    target: add(scale(right, across.middle), scale(up, along.middle)),
    reach: { x: across.length / 2, y: along.length / 2 },
  };
}

function cornersOf({
  position: [x, y, z],
  size: [width, height, depth],
}: LayoutItem): Vector[] {
  return [x - width / 2, x + width / 2].flatMap((cornerX) =>
    [y, y + height].flatMap((cornerY) =>
      [z - depth / 2, z + depth / 2].map((cornerZ): Vector => [
        cornerX,
        cornerY,
        cornerZ,
      ]),
    ),
  );
}

function extent(values: readonly number[]) {
  const from = Math.min(...values);
  const to = Math.max(...values);
  return { length: to - from, middle: (from + to) / 2 };
}
