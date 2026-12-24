import { useFrame } from '@react-three/fiber';
import { useControls } from 'leva';
import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Color,
  type InstancedMesh,
  Matrix4,
  type Mesh,
  Quaternion,
  Vector3,
} from 'three';
import type { Leg, Pose } from '../engine/leg.js';
import { legCode } from '../engine/leg-shader.js';
import { CAPSULES } from '../tuning/capsules.js';
import { PALETTE } from '../tuning/palette.js';
import { CapsuleShape, type Look } from './capsule-shape.js';
import { type CrowdMember, crowdOf, poseInCrowd } from './crowd.js';
import { PlaybackContext } from './playback.js';
import { type ShaderCapsule, ShaderCapsules } from './shader-capsules.js';
import { HANDLE_CONTROL } from './tube-list.js';
import type { CurveTexture } from './use-curve-texture.js';
import { BACK, CROWD_WAYS, legsOf, THERE, type Way } from './ways.js';

/** How a capsule stands before it is turned: along the y axis. */
const STANDING = new Vector3(0, 1, 0);

/** The most capsules the slider offers. */
const CROWD_MAX = 20_000;
/** With a mesh each, more than this would freeze the page for many seconds. */
const MESHES_MAX = 5_000;

const METHODS = ['one mesh each', 'instanced', 'shader'] as const;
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
      METHODS.find((method) => method === query.get('method')) ?? 'shader',
    spread: number('spread', 0.15, 3),
  };
}

const CROWD_START = crowdFromAddress();

/** For a capsule that is not one of a crowd. */
const ALONE: CrowdMember = { ahead: 0, offset: new Vector3(), tint: 1 };

/** A capsule that goes the same ways, as the shader needs to be told. */
function forShader(
  rowOf: CurveTexture['rowOf'],
  ways: readonly Way[],
  legs: readonly Leg[],
  { ahead, offset, tint }: CrowdMember,
  status: ShaderCapsule['status'],
): ShaderCapsule {
  return {
    stops: ways.map(({ tube, backwards, rest }) => ({
      row: rowOf(tube.id),
      code: legCode({ rest, backwards, lanes: tube.lanes }),
    })),
    legs,
    ahead,
    status,
    brightness: tint,
    offset,
  };
}

/** Every capsule of the scene, sharing one set of controls. */
export function Capsules({ curves }: { curves: CurveTexture }) {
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

  const { compare } = useControls('Shader', {
    // Two more capsules, which the GPU puts where the first two are.
    compare: true,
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

  const { rowOf } = curves;
  const compared = useMemo(
    () => [
      forShader(rowOf, THERE, there, ALONE, 'compare'),
      forShader(rowOf, BACK, back, ALONE, 'compare'),
    ],
    [rowOf, there, back],
  );
  const shaderCrowd = useMemo(
    () =>
      method !== 'shader'
        ? []
        : members.flatMap((member, i) => {
            const route = i % CROWD_WAYS.length;
            const ways = CROWD_WAYS[route];
            const legs = crowdLegs[route];
            if (ways === undefined || legs === undefined) return [];
            return forShader(rowOf, ways, legs, member, 'capsule');
          }),
    [method, members, crowdLegs, rowOf],
  );

  return (
    <>
      <Capsule legs={there} color={PALETTE.capsule} {...look} />
      <Capsule legs={back} color={PALETTE.capsuleRefused} {...look} />
      {compare && (
        <ShaderCapsules
          capsules={compared}
          curves={curves}
          pull={pull}
          lane={lane}
          {...look}
        />
      )}
      {method === 'shader' && crowd > 0 && (
        <ShaderCapsules
          capsules={shaderCrowd}
          curves={curves}
          pull={pull}
          lane={lane}
          spread={spread}
          {...look}
        />
      )}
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

const newPose = (): Pose => ({
  position: new Vector3(),
  direction: new Vector3(),
  scale: 1,
});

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
  const clock = useContext(PlaybackContext);
  const ref = useRef<Mesh>(null);
  const [pose] = useState(newPose);
  const tinted = useMemo(
    () => new Color(color).multiplyScalar(member.tint),
    [color, member],
  );

  // Where it is follows from the time alone, not from where it was a frame
  // ago: a slow device draws fewer positions, but the same journey. The mesh
  // is moved directly, so React has nothing to render.
  useFrame(() => {
    const mesh = ref.current;
    if (mesh === null) return;
    poseInCrowd(legs, member, spread, clock.seconds, pose);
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
  const clock = useContext(PlaybackContext);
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

  useFrame(() => {
    const mesh = ref.current;
    if (mesh === null) return;
    members.forEach((member, i) => {
      const legs = routes[i % routes.length];
      if (legs === undefined) return;
      poseInCrowd(legs, member, spread, clock.seconds, pose);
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
