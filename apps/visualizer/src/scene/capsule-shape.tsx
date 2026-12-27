import { CAPSULES } from '../tuning/capsules.js';

/** What a visitor sees of a capsule, wherever it is. */
export interface Look {
  color: string;
  size: number;
  glow: number;
}

/** Its shape before it is moved: around the origin, along the y axis. */
export function CapsuleShape({ size }: { size: number }) {
  // The radius, the length without the round ends, then the detail of an end
  // and the number of sides.
  return (
    <capsuleGeometry args={[size / 2, size * (CAPSULES.length - 1), 8, 16]} />
  );
}
