import { useFrame } from '@react-three/fiber';
import { useControls } from 'leva';
import { useMemo, useRef, useState } from 'react';
import { type Mesh, Vector3 } from 'three';
import {
  cruiseDuration,
  type Easing,
  even,
  reversed,
  suction,
} from '../engine/easing.js';
import type { Leg, Pose } from '../engine/leg.js';
import { WORLD } from '../simulator/world.js';
import { CAPSULES } from '../tuning/capsules.js';
import { PALETTE } from '../tuning/palette.js';
import { poseOnRoute } from './route.js';
import { tubeCurve } from './tube-curve.js';
import { HANDLE_CONTROL, TUBE_LIST } from './tube-list.js';
import type { Tube } from './tubes.js';

interface Way {
  tube: Tube;
  backwards?: boolean;
  /** Where on this leg the capsule stands still. Elsewhere it is at speed. */
  rest?: 'start' | 'end';
}

function tubeOf(id: string): Tube {
  const tube = TUBE_LIST.find((candidate) => candidate.id === id);
  if (tube === undefined) throw new Error(`no tube ${id}`);
  return tube;
}

const KITCHEN = tubeOf('sorter:out:bakery-kitchen>bakery-kitchen:hatch');

// The ways of the first two capsules, until the events decide.
/** Delivered: from a station to a building. */
const THERE: readonly Way[] = [
  { tube: tubeOf('bakery:out>sorter:in:bakery'), rest: 'start' },
  { tube: KITCHEN, rest: 'end' },
];
/** Refused: back through the same tube, and on to the loop. */
const BACK: readonly Way[] = [
  { tube: KITCHEN, backwards: true, rest: 'start' },
  { tube: tubeOf('sorter:out:loop>loop:in') },
];

/** How a capsule stands before it is turned: along the y axis. */
const STANDING = new Vector3(0, 1, 0);

/** Pulled away from where it rests, and slowing down towards it. */
function easingFor(rest: Way['rest'], amount: number): Easing {
  if (rest === undefined) return even;
  return rest === 'start' ? suction(amount) : reversed(suction(amount));
}

interface WaySettings {
  handle: number;
  lane: number;
  speed: number;
  pull: number;
}

function legsOf(
  way: readonly Way[],
  { handle, lane, speed, pull }: WaySettings,
): Leg[] {
  return way.map(({ tube: { from, to, lanes }, backwards, rest }) => {
    const curve = tubeCurve(from, to, handle);
    return {
      curve,
      backwards,
      lane: lanes === 2 ? lane : 0,
      duration: cruiseDuration(
        curve.getLength(),
        speed,
        rest === undefined ? 0 : pull,
      ),
      easing: easingFor(rest, pull),
      appear: rest === 'start' ? CAPSULES.appear : 0,
      disappear: rest === 'end' ? CAPSULES.appear : 0,
    };
  });
}

/** From every station to each of its buildings, for a crowd to spread over. */
const CROWD_WAYS: readonly (readonly Way[])[] = WORLD.tenants.flatMap(
  ({ id, endpoints }) =>
    endpoints.map((endpoint): Way[] => [
      { tube: tubeOf(`${id}:out>sorter:in:${id}`), rest: 'start' },
      {
        tube: tubeOf(`sorter:out:${endpoint.id}>${endpoint.id}:hatch`),
        rest: 'end',
      },
    ]),
);

/**
 * How far apart in time two capsules of a crowd start, in seconds. No simple
 * fraction of a trip, so that they do not end up on top of each other.
 */
const CROWD_GAP = (1 + Math.sqrt(5)) / 2;

/** The most capsules the slider offers. */
const CROWD_MAX = 5_000;

/**
 * `?capsules=1500` in the address starts with that many, so that a measurement
 * can be repeated exactly.
 */
function crowdFromAddress(): number {
  const asked = Number(
    new URLSearchParams(window.location.search).get('capsules'),
  );
  return Number.isInteger(asked) ? Math.min(CROWD_MAX, Math.max(0, asked)) : 0;
}

/** Every capsule of the scene, sharing one set of controls. */
export function Capsules() {
  const {
    speed,
    suction: pull,
    size,
    lane,
    glow,
  } = useControls('Capsule', {
    // Not 0, at which a trip would never end.
    speed: { value: CAPSULES.speed, min: 0.5, max: 20, step: 0.5 },
    suction: { value: CAPSULES.suction, min: 0, max: 1, step: 0.05 },
    size: { value: CAPSULES.size, min: 0.05, max: 0.6, step: 0.01 },
    lane: { value: CAPSULES.lane, min: 0, max: 0.3, step: 0.005 },
    glow: { value: CAPSULES.glow, min: 0, max: 2, step: 0.05 },
  });
  // The tubes' own control, so that the capsules keep to their path.
  const { handle } = useControls('Tubes', HANDLE_CONTROL);
  const { crowd } = useControls('Stress', {
    crowd: { value: crowdFromAddress(), min: 0, max: CROWD_MAX, step: 100 },
  });

  const { there, back, crowdLegs } = useMemo(() => {
    const settings = { handle, lane, speed, pull };
    return {
      there: legsOf(THERE, settings),
      back: legsOf(BACK, settings),
      crowdLegs: CROWD_WAYS.map((way) => legsOf(way, settings)),
    };
  }, [handle, lane, speed, pull]);
  const look = { size, glow };

  return (
    <>
      <Capsule legs={there} color={PALETTE.capsule} {...look} />
      <Capsule legs={back} color={PALETTE.capsuleRefused} {...look} />
      {Array.from({ length: crowd }, (_, i) => (
        <Capsule
          key={i}
          legs={crowdLegs[i % crowdLegs.length] ?? there}
          ahead={i * CROWD_GAP}
          color={PALETTE.capsule}
          {...look}
        />
      ))}
    </>
  );
}

interface CapsuleProps {
  legs: readonly Leg[];
  /** How long ago it started, in seconds, when the scene appears. */
  ahead?: number;
  color: string;
  size: number;
  glow: number;
}

/**
 * One capsule, going the same way over and over. It is a component, a mesh, a
 * shape and a material of its own: fine for two, and what the crowd is there
 * to measure.
 */
function Capsule({ legs, ahead = 0, color, size, glow }: CapsuleProps) {
  const ref = useRef<Mesh>(null);
  const [pose] = useState((): Pose => ({
    position: new Vector3(),
    direction: new Vector3(),
    scale: 1,
  }));

  // Where it is follows from the time alone, not from where it was a frame
  // ago: a slow device draws fewer positions, but the same journey. The mesh
  // is moved directly, so React has nothing to render.
  useFrame(({ clock }) => {
    const mesh = ref.current;
    if (mesh === null) return;
    poseOnRoute(legs, clock.elapsedTime + ahead, pose);
    mesh.position.copy(pose.position);
    mesh.scale.setScalar(pose.scale);
    // The shortest turn from standing to the direction of travel. It may also
    // roll the capsule around its length, which cannot be seen: it is round.
    mesh.quaternion.setFromUnitVectors(STANDING, pose.direction);
  });

  return (
    <mesh ref={ref}>
      {/* The radius, the length without the round ends, then the detail of an
          end and the number of sides. */}
      <capsuleGeometry args={[size / 2, size * (CAPSULES.length - 1), 8, 16]} />
      <meshStandardMaterial
        color={color}
        emissive={color}
        emissiveIntensity={glow}
      />
    </mesh>
  );
}
