import { useFrame } from '@react-three/fiber';
import { useContext, useEffect, useMemo, useState } from 'react';
import {
  CapsuleGeometry,
  Color,
  type DataTexture,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import {
  type CapsuleSource,
  OFFSET_STRIDE,
  STATUSES,
  STYLE_STRIDE,
} from '../engine/capsule-source.js';
import { LEG_STRIDE, POSE_ON_LEG } from '../engine/leg-shader.js';
import { CAPSULES } from '../tuning/capsules.js';
import { PALETTE } from '../tuning/palette.js';
import { PlaybackContext } from './playback.js';
import type { CurveTexture } from './use-curve-texture.js';

/**
 * An attribute differs from one capsule to the next. A uniform is the same for
 * all of them, and a varying takes a value on to the fragment shader.
 */
const DECLARATIONS = /* glsl */ `
  attribute vec4 aLeg;
  // Status, brightness, and two that are free.
  attribute vec4 aStyle;
  attribute vec3 aOffset;
  uniform float uTime;
  uniform float uSpread;
  uniform vec3 uColors[${STATUSES.length}];
  varying vec3 vColorOfStatus;
  varying float vBrightness;
`;

/**
 * In place of the line of Three.js that says which way the surface faces. The
 * light depends on it: without this, a capsule would be lit as if it stood
 * upright.
 */
const TURN_NORMAL = /* glsl */ `
  Pose pose = poseOnLeg(unpackLeg(aLeg), uTime - aLeg.x);
  vec3 objectNormal = turned(normal, pose.direction);
  vColorOfStatus = uColors[int(aStyle.x)];
  vBrightness = aStyle.y;
`;

/**
 * In place of the one that says where a corner of the shape is, which comes
 * later in the same function, so the pose is known. The order matters: shrunk
 * and turned around its own middle first, and only then moved.
 */
const MOVE = /* glsl */ `
  vec3 transformed =
    turned(position * pose.scale, pose.direction)
    + pose.position + aOffset * uSpread;
`;

const newUniforms = () => ({
  uCurves: { value: null as DataTexture | null },
  uDirections: { value: null as DataTexture | null },
  uColors: { value: STATUSES.map((status) => new Color(PALETTE[status])) },
  uTime: { value: 0 },
  uSuction: { value: 0 },
  uAppear: { value: CAPSULES.appear },
  uLane: { value: 0 },
  uSpread: { value: 0 },
});

interface ShaderCapsulesProps {
  source: CapsuleSource;
  curves: CurveTexture;
  size: number;
  glow: number;
  /** The share of a trip's time spent speeding up. */
  pull: number;
  lane: number;
  spread?: number;
}

/**
 * Any number of capsules in one draw call, moved by the GPU. JavaScript says
 * what time it is, and which leg a capsule is on when it starts another one.
 */
export function ShaderCapsules({
  source,
  curves,
  size,
  glow,
  pull,
  lane,
  spread = 0,
}: ShaderCapsulesProps) {
  const { legs, geometry } = useMemo(() => {
    // One value per capsule, where the usual attribute has one per corner.
    const attribute = new InstancedBufferAttribute(source.legs, LEG_STRIDE);
    // A hint to the driver that this list changes often.
    attribute.setUsage(DynamicDrawUsage);

    // The corners of one capsule, and the lists with what differs.
    const shape = new CapsuleGeometry(
      size / 2,
      size * (CAPSULES.length - 1),
      8,
      16,
    );
    const instanced = new InstancedBufferGeometry();
    instanced.index = shape.index;
    instanced.setAttribute('position', shape.getAttribute('position'));
    instanced.setAttribute('normal', shape.getAttribute('normal'));
    instanced.setAttribute('aLeg', attribute);
    instanced.setAttribute(
      'aStyle',
      new InstancedBufferAttribute(source.styles, STYLE_STRIDE),
    );
    instanced.setAttribute(
      'aOffset',
      new InstancedBufferAttribute(source.offsets, OFFSET_STRIDE),
    );
    return { legs: attribute, geometry: instanced };
  }, [source, size]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  // One set for good: the material keeps these very objects, so a new value in
  // them reaches the GPU with the next frame.
  const [uniforms] = useState(newUniforms);
  const [patch] = useState(
    () => (shader: WebGLProgramParametersWithUniforms) => {
      Object.assign(shader.uniforms, uniforms);
      // Three.js puts its shaders together from pieces. Swapping a few keeps
      // its light, which a shader of our own would have to do again.
      shader.vertexShader = shader.vertexShader
        .replace('void main() {', `${DECLARATIONS}${POSE_ON_LEG}void main() {`)
        .replace('#include <beginnormal_vertex>', TURN_NORMAL)
        .replace('#include <begin_vertex>', MOVE);
      shader.fragmentShader = shader.fragmentShader
        .replace(
          'void main() {',
          'varying vec3 vColorOfStatus; varying float vBrightness; void main() {',
        )
        .replace(
          '#include <color_fragment>',
          'diffuseColor.rgb *= vColorOfStatus * vBrightness;',
        )
        .replace(
          '#include <emissivemap_fragment>',
          'totalEmissiveRadiance *= vColorOfStatus;',
        );
    },
  );

  const clock = useContext(PlaybackContext);
  useFrame(() => {
    const now = clock.seconds;
    if (source.update(now)) legs.needsUpdate = true;
    geometry.instanceCount = source.count;
    uniforms.uTime.value = now;
    uniforms.uCurves.value = curves.points;
    uniforms.uDirections.value = curves.directions;
    uniforms.uSuction.value = pull;
    uniforms.uLane.value = lane;
    uniforms.uSpread.value = spread;
  });

  return (
    // Three.js believes that they are all at the origin, and would skip them
    // whenever that is out of view.
    <mesh geometry={geometry} frustumCulled={false}>
      {/* White, so that the colour of a capsule is only its own. */}
      <meshStandardMaterial
        color="white"
        emissive="white"
        emissiveIntensity={glow}
        onBeforeCompile={patch}
      />
    </mesh>
  );
}
