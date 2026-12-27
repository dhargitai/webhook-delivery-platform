import { useFrame } from '@react-three/fiber';
import { MAX_ATTEMPTS } from '@wdp/core/retry-policy';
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
import { BANDS } from '../engine/bands.js';
import {
  type CapsuleSource,
  OFFSET_STRIDE,
  SPAN_STRIDE,
  STATUSES,
  STYLE_STRIDE,
} from '../engine/capsule-source.js';
import { LEG_STRIDE, POSE_ON_LEG } from '../engine/leg-shader.js';
import { BARRIER } from '../tuning/barrier.js';
import { CAPSULES } from '../tuning/capsules.js';
import { PALETTE } from '../tuning/palette.js';
import { SELECTION } from '../tuning/selection.js';
import { PlaybackContext } from './playback.js';
import type { CurveTexture } from './use-curve-texture.js';

/**
 * An attribute differs from one capsule to the next. A uniform is the same for
 * all of them, and a varying takes a value on to the fragment shader.
 */
const DECLARATIONS = /* glsl */ `
  attribute vec4 aLeg;
  // Which part of its tube the leg covers: from and to.
  attribute vec2 aSpan;
  // Status, brightness, seed (for the wobble and the spot in the ring), and how
  // many attempts it has used up.
  attribute vec4 aStyle;
  attribute vec3 aOffset;
  uniform float uTime;
  uniform float uSpread;
  // How far a capsule tilts, as a slope, and how fast.
  uniform float uWobble;
  uniform float uWobbleSpeed;
  // The place of the chosen capsule, or -1, and the light of it and of the others.
  uniform int uChosen;
  uniform float uChosenGlow;
  uniform float uChosenSize;
  uniform float uOthersDim;
  varying float vAttention;
  uniform vec3 uColors[${STATUSES.length}];
  varying vec3 vColorOfStatus;
  varying float vBrightness;
  // The length of a whole capsule.
  uniform float uLength;
  // From one end, 0, to the other, 1.
  varying float vAlong;
  varying float vFailures;

  // Where the top of the upright shape points, near enough to straight up. Two
  // waves of different lengths, so that it takes long to repeat itself.
  vec3 wobblyUp(float seed, float seconds) {
    // Each capsule is somewhere else in the wave.
    float phase = seed * 6.2832;
    float angle = seconds * uWobbleSpeed + phase;
    vec2 tilt = vec2(sin(angle), cos(angle * 0.73 + phase));
    return normalize(vec3(tilt.x * uWobble, 1.0, tilt.y * uWobble));
  }
`;

/**
 * In place of the line of Three.js that says which way the surface faces. The
 * light depends on it: without this, a capsule would be lit as if it stood
 * upright.
 */
const TURN_NORMAL = /* glsl */ `
  Leg leg = unpackLeg(aLeg, aSpan);
  float legTime = uTime - aLeg.x;
  Pose pose = poseOnLeg(leg, legTime, aStyle.z);
  // It rattles because it moves, so this fades out as it comes to rest.
  float moving = leg.rest < 2.0 || leg.rest == 5.0 || leg.rest > 6.0
    ? 1.0
    : clamp((leg.duration - legTime) / 0.3, 0.0, 1.0) * step(leg.rest, 3.0);
  vec3 up = mix(vec3(0.0, 1.0, 0.0), wobblyUp(aStyle.z, uTime), moving);
  // The direction is tilted, once, rather than each corner and normal. That
  // rolls the capsule a little differently, which on a round one is not seen.
  vec3 direction = turned(normalize(up), pose.direction);
  vAlong = 0.5 - position.y / uLength;
  vFailures = aStyle.w;
  vec3 objectNormal = turned(normal, direction);
  vColorOfStatus = uColors[int(aStyle.x)];
  vBrightness = aStyle.y;
  // Which copy of the shape this is, counted by the GPU: its place in the lists.
  vAttention = uChosen < 0 ? 1.0
    : gl_InstanceID == uChosen ? uChosenGlow : uOthersDim;
`;

/**
 * In place of the one that says where a corner of the shape is, which comes
 * later in the same function, so the pose is known. The order matters: shrunk
 * and turned around its own middle first, and only then moved.
 */
const MOVE = /* glsl */ `
  vec3 transformed =
    turned(position * pose.scale * (gl_InstanceID == uChosen ? uChosenSize : 1.0), direction)
    + pose.position + aOffset * uSpread;
`;

/** The part of the fragment shader that draws a dark band per failed attempt. */
const DRAW_BANDS = /* glsl */ `
  // As inkAt in bands.ts.
  float band = (vAlong - ${BANDS.start}) / ${BANDS.reach} * float(${MAX_ATTEMPTS});
  bool marked = band > 0.0 && band < floor(vFailures + 0.5) && fract(band) < ${BANDS.width};
  float ink = marked ? ${BANDS.ink} : 1.0;
`;

/** For the same reason, a line through the origin would hit one that is not there. */
const NOTHING_HIT = () => null;

const newUniforms = () => ({
  uLength: { value: 1 },
  uCurves: { value: null as DataTexture | null },
  uDirections: { value: null as DataTexture | null },
  uColors: { value: STATUSES.map((status) => new Color(PALETTE[status])) },
  uTime: { value: 0 },
  uSuction: { value: 0 },
  uKick: { value: 0 },
  uAppear: { value: CAPSULES.appear },
  uLane: { value: 0 },
  uSpot: { value: 0 },
  uMerge: { value: 0 },
  uTurn: { value: BARRIER.turn },
  uSpread: { value: 0 },
  uChosen: { value: -1 },
  uChosenGlow: { value: SELECTION.capsuleGlow },
  uChosenSize: { value: SELECTION.capsuleSize },
  uOthersDim: { value: SELECTION.othersDim },
  uWobble: { value: 0 },
  uWobbleSpeed: { value: 0 },
});

interface ShaderCapsulesProps {
  source: CapsuleSource;
  curves: CurveTexture;
  size: number;
  glow: number;
  /** The share of a trip's time spent speeding up. */
  pull: number;
  /** How many times its cruising speed a refused one leaves the hatch at. */
  kick: number;
  lane: number;
  /** How far from the middle of the loop's ring it may keep. */
  spot: number;
  /** The share of a tube to the ring over which it moves there. */
  merge: number;
  /** In degrees. */
  wobble: number;
  /** In radians per second. */
  wobbleSpeed: number;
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
  kick,
  lane,
  spot,
  merge,
  wobble,
  wobbleSpeed,
  spread = 0,
}: ShaderCapsulesProps) {
  const { legs, spans, styles, geometry } = useMemo(() => {
    // One value per capsule, where the usual attribute has one per corner.
    const attribute = new InstancedBufferAttribute(source.legs, LEG_STRIDE);
    // A hint to the driver that this list changes often.
    attribute.setUsage(DynamicDrawUsage);
    const span = new InstancedBufferAttribute(source.spans, SPAN_STRIDE);
    span.setUsage(DynamicDrawUsage);
    const style = new InstancedBufferAttribute(source.styles, STYLE_STRIDE);
    style.setUsage(DynamicDrawUsage);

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
    instanced.setAttribute('aSpan', span);
    instanced.setAttribute('aStyle', style);
    instanced.setAttribute(
      'aOffset',
      new InstancedBufferAttribute(source.offsets, OFFSET_STRIDE),
    );
    return {
      legs: attribute,
      spans: span,
      styles: style,
      geometry: instanced,
    };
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
          `varying vec3 vColorOfStatus; varying float vBrightness; varying float vAttention;
           varying float vAlong; varying float vFailures; void main() {${DRAW_BANDS}`,
        )
        .replace(
          '#include <color_fragment>',
          'diffuseColor.rgb *= vColorOfStatus * vBrightness * ink * min(1.0, vAttention);',
        )
        .replace(
          '#include <emissivemap_fragment>',
          // Only what is brighter than usual glows more. A dark one of the crowd
          // keeps its glow, or it would be lost.
          'totalEmissiveRadiance *= vColorOfStatus * ink * max(1.0, vBrightness) * vAttention;',
        );
    },
  );

  const clock = useContext(PlaybackContext);
  useFrame(() => {
    const now = clock.seconds;
    if (source.update(now)) {
      legs.needsUpdate = true;
      spans.needsUpdate = true;
      styles.needsUpdate = true;
    }
    geometry.instanceCount = source.count;
    uniforms.uTime.value = now;
    uniforms.uChosen.value = source.chosenSlot ?? -1;
    uniforms.uLength.value = size * CAPSULES.length;
    uniforms.uCurves.value = curves.points;
    uniforms.uDirections.value = curves.directions;
    uniforms.uSuction.value = pull;
    uniforms.uKick.value = kick;
    uniforms.uLane.value = lane;
    uniforms.uSpot.value = spot;
    uniforms.uMerge.value = merge;
    uniforms.uSpread.value = spread;
    uniforms.uWobble.value = Math.tan((wobble * Math.PI) / 180);
    uniforms.uWobbleSpeed.value = wobbleSpeed;
  });

  return (
    // Three.js believes that they are all at the origin, and would skip them
    // whenever that is out of view.
    <mesh geometry={geometry} frustumCulled={false} raycast={NOTHING_HIT}>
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
