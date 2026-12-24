import { useFrame } from '@react-three/fiber';
import { useControls } from 'leva';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Color,
  type InstancedMesh,
  Matrix4,
  type Mesh,
  Quaternion,
  Vector3,
} from 'three';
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
import { type CrowdMember, crowdOf, poseInCrowd } from './crowd.js';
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

/** The most capsules the slider offers. */
const CROWD_MAX = 20_000;
/** With a mesh each, more than this would freeze the page for many seconds. */
const MESHES_MAX = 5_000;

const METHODS = ['one mesh each', 'instanced'] as const;
type Method = (typeof METHODS)[number];

/**
 * How a crowd starts: `?capsules=1500&method=instanced&spread=0`, so that a
 * measurement can be repeated exactly.
 */
function crowdFromAddress(): { crowd: number; method: Method; spread: number } {
  const query = new URLSearchParams(window.location.search);
  const number = (name: string, fallback: number, max: number) => {
    const asked = Number(query.get(name) ?? fallback);
    return Number.isFinite(asked)
      ? Math.min(max, Math.max(0, asked))
      : fallback;
  };
  return {
    crowd: Math.round(number('capsules', 0, CROWD_MAX)),
    method:
      METHODS.find((method) => method === query.get('method')) ?? 'instanced',
    spread: number('spread', 0.15, 3),
  };
}

const CROWD_START = crowdFromAddress();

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
  const { crowd, method, spread } = useControls('Stress', {
    crowd: { value: CROWD_START.crowd, min: 0, max: CROWD_MAX, step: 100 },
    method: { value: CROWD_START.method, options: [...METHODS] },
    // How far capsules of the crowd may be from their route, in world units.
    // At 0 they are in the tubes, where most of them cover each other.
    spread: { value: CROWD_START.spread, min: 0, max: 3, step: 0.05 },
  });

  const { there, back, crowdLegs } = useMemo(() => {
    const settings = { handle, lane, speed, pull };
    return {
      there: legsOf(THERE, settings),
      back: legsOf(BACK, settings),
      crowdLegs: CROWD_WAYS.map((way) => legsOf(way, settings)),
    };
  }, [handle, lane, speed, pull]);
  const members = useMemo(() => crowdOf(crowd), [crowd]);
  const look = { size, glow };

  return (
    <>
      <Capsule legs={there} color={PALETTE.capsule} {...look} />
      <Capsule legs={back} color={PALETTE.capsuleRefused} {...look} />
      {method === 'one mesh each' &&
        members
          .slice(0, MESHES_MAX)
          .map((member, i) => (
            <Capsule
              key={i}
              legs={crowdLegs[i % crowdLegs.length] ?? there}
              member={member}
              spread={spread}
              color={PALETTE.capsule}
              {...look}
            />
          ))}
      {method === 'instanced' && crowd > 0 && (
        <InstancedCrowd
          // Its size is fixed when it is made, so another size is another one.
          key={crowd}
          routes={crowdLegs}
          members={members}
          spread={spread}
          color={PALETTE.capsule}
          {...look}
        />
      )}
    </>
  );
}

interface Look {
  color: string;
  size: number;
  glow: number;
}

/** Its shape before it is moved: around the origin, along the y axis. */
function CapsuleShape({ size }: { size: number }) {
  // The radius, the length without the round ends, then the detail of an end
  // and the number of sides.
  return (
    <capsuleGeometry args={[size / 2, size * (CAPSULES.length - 1), 8, 16]} />
  );
}

const newPose = (): Pose => ({
  position: new Vector3(),
  direction: new Vector3(),
  scale: 1,
});

/** For a capsule that is not one of a crowd. */
const ALONE: CrowdMember = { ahead: 0, offset: new Vector3(), tint: 1 };

interface CapsuleProps extends Look {
  legs: readonly Leg[];
  member?: CrowdMember;
  spread?: number;
}

/**
 * One capsule, going the same way over and over. It is a component, a mesh, a
 * shape and a material of its own: fine for two, and what the crowd is there
 * to measure.
 */
function Capsule({
  legs,
  member = ALONE,
  spread = 0,
  color,
  size,
  glow,
}: CapsuleProps) {
  const ref = useRef<Mesh>(null);
  const [pose] = useState(newPose);
  const tinted = useMemo(
    () => new Color(color).multiplyScalar(member.tint),
    [color, member],
  );

  // Where it is follows from the time alone, not from where it was a frame
  // ago: a slow device draws fewer positions, but the same journey. The mesh
  // is moved directly, so React has nothing to render.
  useFrame(({ clock }) => {
    const mesh = ref.current;
    if (mesh === null) return;
    poseInCrowd(legs, member, spread, clock.elapsedTime, pose);
    mesh.position.copy(pose.position);
    mesh.scale.setScalar(pose.scale);
    // The shortest turn from standing to the direction of travel. It may also
    // roll the capsule around its length, which cannot be seen: it is round.
    mesh.quaternion.setFromUnitVectors(STANDING, pose.direction);
  });

  return (
    <mesh ref={ref}>
      <CapsuleShape size={size} />
      <meshStandardMaterial
        color={tinted}
        emissive={color}
        emissiveIntensity={glow}
      />
    </mesh>
  );
}

interface InstancedCrowdProps extends Look {
  /** The capsules take these in turn. */
  routes: readonly (readonly Leg[])[];
  members: readonly CrowdMember[];
  spread: number;
}

/**
 * The whole crowd in one draw call: one shape and one material, and a list
 * with the place of every copy. The GPU goes through the list by itself, but
 * JavaScript still works out each place, and sends the whole list, on every
 * frame.
 */
function InstancedCrowd({
  routes,
  members,
  spread,
  color,
  size,
  glow,
}: InstancedCrowdProps) {
  const ref = useRef<InstancedMesh>(null);
  // Used again for each capsule, so that a frame makes no garbage.
  const [pose] = useState(newPose);
  const [turn] = useState(() => new Quaternion());
  const [scale] = useState(() => new Vector3());
  const [matrix] = useState(() => new Matrix4());

  // The brightness does not change, so once is enough. The GPU multiplies it
  // with the colour of the material.
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (mesh === null) return;
    const tint = new Color();
    members.forEach((member, i) => {
      mesh.setColorAt(i, tint.setScalar(member.tint));
    });
    if (mesh.instanceColor !== null) mesh.instanceColor.needsUpdate = true;
  }, [members]);

  useFrame(({ clock }) => {
    const mesh = ref.current;
    if (mesh === null) return;
    members.forEach((member, i) => {
      const legs = routes[i % routes.length];
      if (legs === undefined) return;
      poseInCrowd(legs, member, spread, clock.elapsedTime, pose);
      turn.setFromUnitVectors(STANDING, pose.direction);
      // One matrix holds all three: place, turn and size.
      matrix.compose(pose.position, turn, scale.setScalar(pose.scale));
      mesh.setMatrixAt(i, matrix);
    });
    // Without this the GPU keeps the list it has, and nothing moves.
    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={ref}
      // The shape and the material are the children.
      args={[undefined, undefined, members.length]}
      // Three.js skips what is out of view, but it works out where a crowd is
      // only once. Zoomed in, all of it could vanish.
      frustumCulled={false}
    >
      <CapsuleShape size={size} />
      <meshStandardMaterial
        color={color}
        emissive={color}
        emissiveIntensity={glow}
      />
    </instancedMesh>
  );
}
