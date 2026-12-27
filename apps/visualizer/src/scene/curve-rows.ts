import { Curve, Vector3 } from 'three';
import type { LayoutItem } from '../tuning/layout.js';
import { tubeCurve } from './tube-curve.js';
import { tubesOf } from './tubes.js';

/** A path that capsules follow, and the row it has in the curve texture. */
export interface CurveRow {
  /** The id of its tube, or of the loop. */
  id: string;
  curve: Curve<Vector3>;
}

/** Every path of the layout: its tubes, then the ring of the loop. */
export function curveRows(
  layout: readonly LayoutItem[],
  handle: number,
): CurveRow[] {
  return [
    ...tubesOf(layout).map(({ id, from, to }) => ({
      id,
      curve: tubeCurve(from, to, handle),
    })),
    ...layout
      .filter(({ role }) => role === 'loop')
      .map(({ id, position: [x, y, z], size: [w, h] }) => ({
        id,
        curve: new RingCurve(new Vector3(x, y + h / 2, z), w / 2 - h / 2),
      })),
  ];
}

/**
 * Once round the loop. It starts at the front, where capsules enter, and goes
 * left, so it passes their way out at the back when it is half way.
 */
class RingCurve extends Curve<Vector3> {
  constructor(
    private readonly centre: Vector3,
    private readonly radius: number,
  ) {
    super();
  }

  override getPoint(t: number, target = new Vector3()): Vector3 {
    const angle = 2 * Math.PI * t;
    return target
      .set(-Math.sin(angle), 0, Math.cos(angle))
      .multiplyScalar(this.radius)
      .add(this.centre);
  }
}
