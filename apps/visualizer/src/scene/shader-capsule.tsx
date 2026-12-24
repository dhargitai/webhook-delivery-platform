import { useFrame } from '@react-three/fiber';
import { useState } from 'react';
import type { DataTexture, WebGLProgramParametersWithUniforms } from 'three';
import type { Leg } from '../engine/leg.js';
import { POSE_ON_LEG, restCode } from '../engine/leg-shader.js';
import { CAPSULES } from '../tuning/capsules.js';
import { CapsuleShape, type Look } from './capsule-shape.js';
import { legAt } from './route.js';
import type { CurveTexture } from './use-curve-texture.js';
import type { Way } from './ways.js';

/** What the shader is told, besides the time: which leg, and since when. */
const LEG_UNIFORMS = /* glsl */ `
  uniform float uTime;
  uniform float uStart;
  uniform float uRow;
  uniform float uWay;
  uniform float uLane;
  uniform float uDuration;
  uniform float uRest;
`;

/**
 * In place of the line of Three.js that says which way the surface faces. The
 * light depends on it: without this, a capsule would be lit as if it stood
 * upright.
 */
const TURN_NORMAL = /* glsl */ `
  Leg leg = Leg(uRow, uWay, uLane, uDuration, uRest);
  Pose pose = poseOnLeg(leg, uTime - uStart);
  vec3 objectNormal = turned(normal, pose.direction);
`;

/**
 * In place of the one that says where a corner of the shape is, which comes
 * later in the same function, so the pose is known. The order matters: shrunk
 * and turned around its own middle first, and only then moved.
 */
const MOVE = /* glsl */ `
  vec3 transformed =
    turned(position * pose.scale, pose.direction) + pose.position;
`;

const newUniforms = () => ({
  uCurves: { value: null as DataTexture | null },
  uDirections: { value: null as DataTexture | null },
  uSuction: { value: 0 },
  uAppear: { value: CAPSULES.appear },
  uTime: { value: 0 },
  uStart: { value: 0 },
  uRow: { value: 0 },
  uWay: { value: 1 },
  uLane: { value: 0 },
  uDuration: { value: 1 },
  uRest: { value: 0 },
});

interface ShaderCapsuleProps extends Look {
  ways: readonly Way[];
  /** The same as `ways`, with their lengths in time. */
  legs: readonly Leg[];
  /** The share of a trip's time spent speeding up. */
  pull: number;
  curves: CurveTexture;
}

/**
 * One capsule that the GPU moves. JavaScript only says which leg it is on and
 * when that began. The mesh itself stays at the origin.
 */
export function ShaderCapsule({
  ways,
  legs,
  pull,
  curves,
  color,
  size,
  glow,
}: ShaderCapsuleProps) {
  // One set for good: the material keeps these very objects, so a new value in
  // them reaches the GPU with the next frame.
  const [uniforms] = useState(newUniforms);
  const [patch] = useState(
    () => (shader: WebGLProgramParametersWithUniforms) => {
      Object.assign(shader.uniforms, uniforms);
      // Three.js puts its shaders together from pieces. Swapping one keeps its
      // light and colours, which a shader of our own would have to do again.
      shader.vertexShader = shader.vertexShader
        .replace('void main() {', `${LEG_UNIFORMS}${POSE_ON_LEG}void main() {`)
        .replace('#include <beginnormal_vertex>', TURN_NORMAL)
        .replace('#include <begin_vertex>', MOVE);
    },
  );

  useFrame(({ clock }) => {
    const now = clock.elapsedTime;
    const { index, elapsed } = legAt(legs, now);
    const way = ways[index];
    const leg = legs[index];
    if (way === undefined || leg === undefined) return;
    uniforms.uTime.value = now;
    // The rest changes only with the leg or with a control. Writing it each
    // time costs nothing for one capsule.
    uniforms.uStart.value = now - elapsed;
    uniforms.uRow.value = curves.rowOf(way.tube.id);
    uniforms.uWay.value = way.backwards ? -1 : 1;
    uniforms.uLane.value = leg.lane;
    uniforms.uDuration.value = leg.duration;
    uniforms.uRest.value = restCode(way.rest);
    uniforms.uCurves.value = curves.points;
    uniforms.uDirections.value = curves.directions;
    uniforms.uSuction.value = pull;
  });

  return (
    // Three.js believes that it is at the origin, and would skip it whenever
    // that is out of view.
    <mesh frustumCulled={false}>
      <CapsuleShape size={size} />
      <meshStandardMaterial
        color={color}
        emissive={color}
        emissiveIntensity={glow}
        onBeforeCompile={patch}
      />
    </mesh>
  );
}
