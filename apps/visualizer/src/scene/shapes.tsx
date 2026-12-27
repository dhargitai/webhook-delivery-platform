import { useFrame } from '@react-three/fiber';
import { useControls } from 'leva';
import { type ComponentType, type Ref, useContext, useRef } from 'react';
import { MathUtils, type Mesh, type MeshStandardMaterial } from 'three';
import type { HatchSettings } from '../engine/hatch.js';
import { BIN } from '../tuning/bin.js';
import { CALM } from '../tuning/calm.js';
import { HATCH } from '../tuning/hatch.js';
import type { LayoutItem, Role } from '../tuning/layout.js';
import { LIGHT_FADE, WINDOWS } from '../tuning/lights.js';
import { PALETTE } from '../tuning/palette.js';
import { BUILDING, SORTER, STATION } from '../tuning/proportions.js';
import { circuitLight } from './circuit-light.js';
import { CircuitsContext } from './circuits-context.js';
import { Glass } from './glass.js';
import { HatchesContext } from './hatches.js';
import { PlaybackContext } from './playback.js';
import { useCalm } from './use-calm.js';
import type { Vector } from './vector.js';

/**
 * What each role looks like, built from boxes and cylinders until the Blender
 * models replace them. Every shape is drawn around its own origin, the centre
 * of its underside, and its parts are shares of the size it is given. So the
 * layout can move or resize an object without knowing what it is made of, as
 * long as every part stays within that size.
 */

type ShapeProps = Pick<LayoutItem, 'id' | 'size'> & {
  /** How much light it gives off: chosen, or pointed at by someone. */
  glow?: number;
};

interface SurfaceProps {
  color: string;
  /** The colour of its own light, which is its usual one by default. */
  emissive?: string;
  /** How strong that light is, whatever falls on it. 0 by default. */
  glow?: number;
  /** For a surface whose light changes: the material to change, each frame. */
  material?: Ref<MeshStandardMaterial>;
}

/** Matte: Three.js's standard material is fully rough and not a metal. */
function Surface({
  color,
  emissive = color,
  glow = 0,
  material,
}: SurfaceProps) {
  return (
    <meshStandardMaterial
      ref={material}
      color={color}
      emissive={emissive}
      // React sets a prop again only when its value changes, so this does not
      // undo what someone sets through `material`.
      emissiveIntensity={glow}
    />
  );
}

/** A box standing on `at`, the centre of its underside. */
function Block({
  at: [x, y, z],
  size,
  ...surface
}: { at: Vector; size: Vector } & SurfaceProps) {
  const [width, height, depth] = size;
  return (
    // Three.js centres a box on its position, hence half the height.
    <mesh position={[x, y + height / 2, z]}>
      <boxGeometry args={[width, height, depth]} />
      <Surface {...surface} />
    </mesh>
  );
}

/** An upright cylinder standing on `at`. */
function Drum({
  at: [x, y, z],
  radius,
  height,
  ...surface
}: {
  at: Vector;
  radius: number;
  height: number;
} & SurfaceProps) {
  return (
    <mesh position={[x, y + height / 2, z]}>
      {/* Radius at the top and at the bottom, height, and the number of flat
          sides that pass for round. */}
      <cylinderGeometry args={[radius, radius, height, 32]} />
      <Surface {...surface} />
    </mesh>
  );
}

function Base({ size }: ShapeProps) {
  return <Block at={[0, 0, 0]} size={size} color={PALETTE.floor} />;
}

/** A counter, with the tube that takes the capsules in. */
function Station({ size: [w, h, d], glow }: ShapeProps) {
  const counter = h * STATION.counterHeight;
  return (
    <>
      <Block
        at={[0, 0, 0]}
        size={[w, counter, d]}
        color={PALETTE.station}
        glow={glow}
      />
      <Drum
        at={[0, counter, 0]}
        radius={w * STATION.tubeRadius}
        height={h - counter}
        color={PALETTE.metal}
        glow={glow}
      />
    </>
  );
}

/** A wide body, with the wheel that sorts on top. */
function Sorter({ size: [w, h, d] }: ShapeProps) {
  const body = h * SORTER.bodyHeight;
  const wheel = h * 0.35;
  // Round, so the shorter side is what it has to fit.
  const across = Math.min(w, d);
  return (
    <>
      <Block at={[0, 0, 0]} size={[w, body, d]} color={PALETTE.sorter} />
      <Drum
        at={[0, body, 0]}
        radius={across * 0.42}
        height={wheel}
        color={PALETTE.metal}
      />
      <Drum
        at={[0, body + wheel, 0]}
        radius={across * 0.15}
        height={h - body - wheel}
        color={PALETTE.sorter}
      />
    </>
  );
}

/** A ring of glass tube, lying flat. */
function Loop({ size: [w, h], glow }: ShapeProps) {
  const tube = h / 2;
  return (
    // A torus is made standing up, facing z: a quarter turn lays it down.
    <mesh position={[0, tube, 0]} rotation={[Math.PI / 2, 0, 0]}>
      {/* Radius to the middle of the tube, the tube's own radius, then the
          number of sides around the tube and around the ring. */}
      <torusGeometry args={[w / 2 - tube, tube, 16, 64]} />
      <Glass glow={glow} />
    </mesh>
  );
}

/** Four walls and a floor, open at the top. */
function Bin({ size: [w, h, d], glow }: ShapeProps) {
  const { wall } = BIN;
  const x = (w - wall) / 2;
  const z = (d - wall) / 2;
  return (
    <>
      <Block
        at={[0, 0, 0]}
        size={[w - 2 * wall, wall, d - 2 * wall]}
        color={PALETTE.bin}
        glow={glow}
      />
      <Block
        at={[-x, 0, 0]}
        size={[wall, h, d]}
        color={PALETTE.bin}
        glow={glow}
      />
      <Block
        at={[x, 0, 0]}
        size={[wall, h, d]}
        color={PALETTE.bin}
        glow={glow}
      />
      <Block
        at={[0, 0, -z]}
        size={[w - 2 * wall, h, wall]}
        color={PALETTE.bin}
        glow={glow}
      />
      <Block
        at={[0, 0, z]}
        size={[w - 2 * wall, h, wall]}
        color={PALETTE.bin}
        glow={glow}
      />
    </>
  );
}

/**
 * The hatch: a dark opening with a shutter that rolls up. It stands ajar, opens
 * for a capsule that is accepted, and falls shut on one that is refused.
 */
function Shutter({
  id,
  at: [x, y, z],
  size: [width, height, depth],
}: {
  id: string;
  at: Vector;
  size: Vector;
}) {
  const controls: HatchSettings = useControls('Hatch', {
    ajar: { value: HATCH.ajar, min: 0, max: 1, step: 0.05 },
    // Not 0: it falls the whole way in this time.
    slam: { value: HATCH.slam, min: 0.01, max: 0.5, step: 0.01 },
    shut: { value: HATCH.shut, min: 0, max: 1.5, step: 0.05 },
    gulp: { value: HATCH.gulp, min: 0.02, max: 1, step: 0.02 },
    stiffness: { value: HATCH.stiffness, min: 10, max: 2_000, step: 10 },
    damping: { value: HATCH.damping, min: 0, max: 80, step: 1 },
    rebound: { value: HATCH.rebound, min: 0, max: 0.95, step: 0.05 },
  });
  const settings = useCalm() ? { ...controls, ...CALM.hatch } : controls;
  const hatches = useContext(HatchesContext);
  const clock = useContext(PlaybackContext);
  const shutter = useRef<Mesh>(null);

  useFrame(() => {
    const mesh = shutter.current;
    if (mesh === null) return;
    const open = hatches.of(id).at(clock.seconds, settings);
    // It rolls up at the top, so what is left of it hangs from there. A little
    // always is, and a mesh without any height could not be lit.
    const left = Math.max(0.06, 1 - open);
    mesh.scale.y = left;
    mesh.position.y = y + height * (1 - left / 2);
  });

  return (
    <>
      <Block
        at={[x, y, z + depth * 0.2]}
        size={[width, height, depth * 0.4]}
        color={PALETTE.hatch}
      />
      <mesh ref={shutter} position={[x, y + height / 2, z + depth / 2]}>
        <boxGeometry args={[width, height, depth]} />
        <Surface color={PALETTE.shutter} />
      </mesh>
    </>
  );
}

/** A house with its hatch and windows on the +z face, and a lamp on the roof. */
function Building({ id, size: [w, h, d], glow }: ShapeProps) {
  // Every building asks for the same control, so one slider sets them all.
  const { windowGlow } = useControls('Lights', {
    windowGlow: { value: WINDOWS.glow, min: 0, max: 5, step: 0.1 },
  });
  const calm = useCalm();
  const circuits = useContext(CircuitsContext);
  const playback = useContext(PlaybackContext);
  const leftWindow = useRef<MeshStandardMaterial>(null);
  const rightWindow = useRef<MeshStandardMaterial>(null);
  const lamp = useRef<MeshStandardMaterial>(null);

  // Runs before every frame, about 60 times a second. It changes the materials
  // themselves, so React has nothing to render.
  useFrame((_, seconds) => {
    // By the story's clock, so that a pause stops the blinking as well. It stops
    // lit: caught at its darkest, the lamp would seem to be off.
    const isSteady = calm || playback.isHeld;
    const light = circuitLight(circuits.at(id), playback.now, isSteady);
    const fade = (material: MeshStandardMaterial | null, glow: number) => {
      if (material === null) return;
      material.emissiveIntensity = MathUtils.damp(
        material.emissiveIntensity,
        glow,
        LIGHT_FADE,
        seconds,
      );
    };
    fade(leftWindow.current, windowGlow * light.windows);
    fade(rightWindow.current, windowGlow * light.windows);
    fade(lamp.current, light.glow);
    if (light.color !== undefined) lamp.current?.emissive.set(light.color);
  });

  const { bodyWidth, relief, hatchWidth, hatchBottom, hatchHeight } = BUILDING;
  const body = [w * bodyWidth, h * 0.72, d * bodyWidth] as const;
  const thin = d * relief;
  const front = body[2] / 2 + thin / 2;
  return (
    <>
      <Block at={[0, 0, 0]} size={body} color={PALETTE.building} glow={glow} />
      <Block
        at={[0, h * 0.72, 0]}
        size={[w, h * 0.08, d]}
        color={PALETTE.roof}
        glow={glow}
      />
      <Shutter
        id={id}
        at={[0, h * hatchBottom, body[2] / 2]}
        size={[w * hatchWidth, h * hatchHeight, thin]}
      />
      {[
        { x: -w * 0.2, material: leftWindow },
        { x: w * 0.2, material: rightWindow },
      ].map(({ x, material }) => (
        <Block
          key={x}
          at={[x, h * 0.46, front]}
          size={[w * 0.2, h * 0.16, thin]}
          color={PALETTE.windowGlass}
          emissive={PALETTE.windowLight}
          material={material}
        />
      ))}
      <Drum
        at={[0, h * 0.8, 0]}
        radius={w * 0.12}
        height={h * 0.2}
        color={PALETTE.lamp}
        material={lamp}
      />
    </>
  );
}

/** By role, so that a new role does not compile until it has a shape. */
export const SHAPES: Record<Role, ComponentType<ShapeProps>> = {
  base: Base,
  station: Station,
  sorter: Sorter,
  loop: Loop,
  bin: Bin,
  building: Building,
};
