import type { LayoutItem } from '../tuning/layout.js';
import { BIN } from '../tuning/bin.js';
import { BUILDING, SORTER } from '../tuning/proportions.js';
import { add, type Vector } from './vector.js';

/** A point where a tube connects. */
export interface Socket {
  /**
   * The object, then the use: `bakery:out`, `sorter:in:bakery`. An object with
   * a socket per station or building names that one last.
   */
  id: string;
  /** Whether capsules go into the object here, or come out of it. */
  flow: 'in' | 'out';
  /** In the scene, not relative to the object. */
  position: Vector;
  /**
   * Straight out of the object, 1 long, for `in` and `out` alike. A tube
   * follows it at both ends, so it meets a wall at a right angle.
   */
  direction: Vector;
}

const RIGHT: Vector = [1, 0, 0];
const LEFT: Vector = [-1, 0, 0];
const UP: Vector = [0, 1, 0];
const FRONT: Vector = [0, 0, 1];
const BACK: Vector = [0, 0, -1];

/** Every socket of the layout. Move an object and its sockets move with it. */
export function socketsOf(layout: readonly LayoutItem[]): Socket[] {
  return layout.flatMap((item) =>
    localSockets(item, layout).map((socket) => ({
      ...socket,
      position: add(item.position, socket.position),
    })),
  );
}

/** An item's sockets, relative to the centre of its underside. */
function localSockets(
  { id, role, size: [w, h, d] }: LayoutItem,
  layout: readonly LayoutItem[],
): Socket[] {
  switch (role) {
    case 'base':
      return [];
    case 'station':
      return [
        { id: `${id}:out`, flow: 'out', position: [0, h, 0], direction: UP },
      ];
    case 'building': {
      const { hatchBottom, hatchHeight, bodyWidth, relief } = BUILDING;
      return [
        {
          id: `${id}:hatch`,
          flow: 'in',
          position: [
            0,
            h * (hatchBottom + hatchHeight / 2),
            d * (bodyWidth / 2 + relief),
          ],
          direction: FRONT,
        },
      ];
    }
    case 'bin':
      return [
        // Above the rim, so that a capsule can be seen to fall.
        {
          id: `${id}:in`,
          flow: 'in',
          position: [0, h + BIN.mouth, 0],
          direction: UP,
        },
      ];
    case 'loop': {
      // At the front and back of the ring, where it runs along x: a capsule
      // slides in going left, round the far side, and out going right.
      const y = h / 2;
      const radius = w / 2 - h / 2;
      return [
        {
          id: `${id}:in`,
          flow: 'in',
          position: [0, y, radius],
          direction: RIGHT,
        },
        {
          id: `${id}:out`,
          flow: 'out',
          position: [0, y, -radius],
          direction: RIGHT,
        },
      ];
    }
    case 'sorter': {
      const y = (h * SORTER.bodyHeight) / 2;
      return [
        ...spread(idsByX(layout, 'station'), w).map(([station, x]): Socket => ({
          id: `${id}:in:${station}`,
          flow: 'in',
          position: [x, y, d / 2],
          direction: FRONT,
        })),
        ...spread(idsByX(layout, 'building'), w).map(
          ([building, x]): Socket => ({
            id: `${id}:out:${building}`,
            flow: 'out',
            position: [x, y, -d / 2],
            direction: BACK,
          }),
        ),
        // Opposite the loop's own two, so these tubes do not cross either.
        {
          id: `${id}:out:loop`,
          flow: 'out',
          position: [-w / 2, y, d * 0.3],
          direction: LEFT,
        },
        {
          id: `${id}:in:loop`,
          flow: 'in',
          position: [-w / 2, y, -d * 0.3],
          direction: LEFT,
        },
        {
          id: `${id}:out:bin`,
          flow: 'out',
          position: [w / 2, y, 0],
          direction: RIGHT,
        },
      ];
    }
  }
}

function idsByX(
  layout: readonly LayoutItem[],
  role: LayoutItem['role'],
): string[] {
  return layout
    .filter((item) => item.role === role)
    .sort((a, b) => a.position[0] - b.position[0])
    .map((item) => item.id);
}

/** Each id with its x, evenly spaced over `width` and centred on 0. */
function spread(
  ids: readonly string[],
  width: number,
): [id: string, x: number][] {
  return ids.map((id, i) => [id, ((i + 0.5) / ids.length - 0.5) * width]);
}
