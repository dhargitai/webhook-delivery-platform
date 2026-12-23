/** What a browser calls a line, when a wheel reports lines, in pixels. */
const LINE = 16;
/**
 * The most one event counts for, in pixels. A pinch on a trackpad sends many
 * events of a few pixels, a notch of a mouse wheel a single one of about 100:
 * with this limit, one speed suits both.
 */
const LARGEST_STEP = 25;
const SPEED = 0.01;

/**
 * How many times closer a turn of the wheel brings the scene. A factor rather
 * than an amount, so each step looks equally large at every zoom, and a step
 * back undoes a step forward.
 */
export function wheelZoom({
  deltaY,
  deltaMode,
}: Pick<WheelEvent, 'deltaY' | 'deltaMode'>): number {
  const pixels = deltaMode === 0 ? deltaY : deltaY * LINE;
  const step = Math.min(LARGEST_STEP, Math.max(-LARGEST_STEP, pixels));
  return Math.exp(-step * SPEED);
}
