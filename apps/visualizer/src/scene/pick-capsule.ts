import {
  type Object3D,
  type OrthographicCamera,
  Raycaster,
  Vector3,
} from 'three';
import type { Pose } from '../engine/leg.js';

interface Point {
  x: number;
  y: number;
}

/** From how far towards the camera to look back at a capsule. */
const FAR = 50;

/**
 * The capsule nearest to the pointer on the screen, by its key. Null if there is
 * none close enough, or none that can be seen.
 *
 * Three.js finds what is under the pointer with a line from the camera through
 * it. It believes that every capsule is at the origin, since only the shader
 * moves them. So it goes the other way round here: each one is projected onto
 * the screen, and measured there.
 */
export function pickCapsule({
  capsules,
  pointer,
  reach,
  size,
  length,
  camera,
  canvas,
  solids,
}: {
  capsules: Iterable<{ key: string; pose: Pose }>;
  /** On the canvas in pixels, from its top left corner. */
  pointer: Point;
  /** How far from the middle line of a capsule still counts, in pixels. */
  reach: number;
  /** How wide a capsule is and how long, in world units. */
  size: number;
  length: number;
  /** As it was for the last frame. Its zoom is in pixels per world unit. */
  camera: OrthographicCamera;
  canvas: { width: number; height: number };
  /** What a capsule can be behind of. */
  solids: Object3D[];
}): string | null {
  const onScreen = (point: Vector3): Point => {
    // From -1, left and bottom, to 1.
    const { x, y } = point.project(camera);
    return {
      x: ((x + 1) / 2) * canvas.width,
      y: ((1 - y) / 2) * canvas.height,
    };
  };
  // Zoomed in, a capsule is larger than the reach, and can be hit all over.
  const within = Math.max(reach, (size / 2) * camera.zoom);
  const near: { key: string; pose: Pose; distance: number }[] = [];
  for (const { key, pose } of capsules) {
    if (pose.scale === 0) continue;
    // Without its round ends.
    const [tail, nose] = endsOf(pose, (length - size) / 2);
    const distance = toSegment(pointer, onScreen(tail), onScreen(nose));
    if (distance <= within) near.push({ key, pose, distance });
  }
  near.sort((a, b) => a.distance - b.distance);

  const forward = camera.getWorldDirection(new Vector3());
  const isInSight = (point: Vector3): boolean => {
    // From the camera's side, as the eye does it: a line from inside of
    // something would not meet it.
    const from = point.clone().addScaledVector(forward, -FAR);
    const line = new Raycaster(from, forward, 0, FAR - size / 2);
    return line.intersectObjects(solids, false).length === 0;
  };
  // One in a hatch is only half in sight.
  const isSeen = (pose: Pose) =>
    [pose.position, ...endsOf(pose, length / 2)].some(isInSight);
  return near.find(({ pose }) => isSeen(pose))?.key ?? null;
}

/** Two points of its middle line, `half` from its middle. */
function endsOf(
  { position, direction }: Pose,
  half: number,
): [Vector3, Vector3] {
  return [
    position.clone().addScaledVector(direction, -half),
    position.clone().addScaledVector(direction, half),
  ];
}

/** How far a point is from a line between two others. */
function toSegment(point: Point, from: Point, to: Point): number {
  const along = { x: to.x - from.x, y: to.y - from.y };
  const squared = along.x ** 2 + along.y ** 2;
  // Seen from its end, a capsule is only a point.
  const share =
    squared === 0
      ? 0
      : ((point.x - from.x) * along.x + (point.y - from.y) * along.y) / squared;
  const on = Math.min(1, Math.max(0, share));
  return Math.hypot(
    point.x - from.x - along.x * on,
    point.y - from.y - along.y * on,
  );
}
