import { CubicBezierCurve3, Vector3 } from 'three';
import type { Socket } from './sockets.js';

/**
 * The path from one socket to another, which both the tube and the capsules
 * in it follow.
 *
 * A cubic Bézier curve starts at its first point and ends at its last. The two
 * in between, the handles, only pull at it: it sets off towards the first
 * handle and arrives from the second. With each handle straight out of its
 * socket, the tube meets both walls at a right angle.
 *
 * `handle` is how far out they are, as a share of the distance between the
 * sockets, so that short and long tubes bend alike.
 */
export function tubeCurve(
  from: Pick<Socket, 'position' | 'direction'>,
  to: Pick<Socket, 'position' | 'direction'>,
  handle: number,
): CubicBezierCurve3 {
  const start = new Vector3(...from.position);
  const end = new Vector3(...to.position);
  const reach = start.distanceTo(end) * handle;
  return new CubicBezierCurve3(
    start,
    new Vector3(...from.direction).multiplyScalar(reach).add(start),
    new Vector3(...to.direction).multiplyScalar(reach).add(end),
    end,
  );
}
