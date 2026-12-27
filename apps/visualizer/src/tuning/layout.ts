export type Role = 'base' | 'station' | 'sorter' | 'loop' | 'bin' | 'building';

/** One object of the post office, in world units. */
export interface LayoutItem {
  /** A station has its tenant's id, a building its endpoint's. */
  id: string;
  role: Role;
  /**
   * The centre of its underside, so an object with y at 0 stands on the base
   * however tall it is.
   */
  position: readonly [x: number, y: number, z: number];
  /** Along x, y (up) and z. */
  size: readonly [width: number, height: number, depth: number];
}

const STATION = [1.6, 1.4, 1.6] as const;
const BUILDING = [1.4, 1.8, 1.4] as const;

/**
 * Where everything stands. The scene is drawn from this list and nothing else.
 *
 * On the screen +x points down to the right, and +z down to the left. The
 * camera sees only the top, +x and +z faces, so deliveries travel towards -z:
 * a building's hatch, on its +z face, then looks at both the sorter and us.
 */
export const LAYOUT: readonly LayoutItem[] = [
  // Its top is at 0, where the others stand.
  { id: 'base', role: 'base', position: [0, -0.4, 0], size: [16, 0.4, 13] },

  { id: 'bakery', role: 'station', position: [-4.5, 0, 5], size: STATION },
  { id: 'bookshop', role: 'station', position: [0, 0, 5], size: STATION },
  { id: 'clinic', role: 'station', position: [4.5, 0, 5], size: STATION },

  // Wide, because its exits share its width: this leaves each of the six 0.7,
  // room for a tube in which capsules can pass each other.
  { id: 'sorter', role: 'sorter', position: [0, 0, 0], size: [4.2, 2.4, 3] },
  // Raised, so that the sorter does not hide it.
  // Thicker than the tubes that lead there, for capsules side by side.
  {
    id: 'loop',
    role: 'loop',
    position: [-5.5, 1.79, 0],
    size: [3.42, 0.72, 3.42],
  },
  { id: 'bin', role: 'bin', position: [6.5, 0, 0], size: [2.4, 1, 2.4] },

  // The two buildings of a tenant are neighbours.
  {
    id: 'bakery-kitchen',
    role: 'building',
    position: [-5, 0, -5],
    size: BUILDING,
  },
  {
    id: 'bakery-accounts',
    role: 'building',
    position: [-3, 0, -5],
    size: BUILDING,
  },
  {
    id: 'bookshop-warehouse',
    role: 'building',
    position: [-1, 0, -5],
    size: BUILDING,
  },
  {
    id: 'bookshop-newsletter',
    role: 'building',
    position: [1, 0, -5],
    size: BUILDING,
  },
  {
    id: 'clinic-calendar',
    role: 'building',
    position: [3, 0, -5],
    size: BUILDING,
  },
  {
    id: 'clinic-reminders',
    role: 'building',
    position: [5, 0, -5],
    size: BUILDING,
  },
];
