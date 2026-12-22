import { useControls } from 'leva';
import type { ComponentType } from 'react';
import type { LayoutItem, Role } from '../tuning/layout.js';
import { WINDOWS } from '../tuning/lights.js';
import { PALETTE } from '../tuning/palette.js';
import { BUILDING, SORTER, STATION } from '../tuning/proportions.js';
import type { Vector } from './vector.js';

/**
 * What each role looks like, built from boxes and cylinders until the Blender
 * models replace them. Every shape is drawn around its own origin, the centre
 * of its underside, and its parts are shares of the size it is given. So the
 * layout can move or resize an object without knowing what it is made of, as
 * long as every part stays within that size.
 */

type ShapeProps = Pick<LayoutItem, 'size'>;

interface SurfaceProps {
  color: string;
  /** Light of its own, which it shows whatever falls on it. None by default. */
  emissive?: string;
  /** How strong that light is: 0 is off. */
  glow?: number;
}

/** Matte: Three.js's standard material is fully rough and not a metal. */
function Surface({ color, emissive = '#000000', glow = 0 }: SurfaceProps) {
  return (
    <meshStandardMaterial
      color={color}
      emissive={emissive}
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
function Station({ size: [w, h, d] }: ShapeProps) {
  const counter = h * STATION.counterHeight;
  return (
    <>
      <Block at={[0, 0, 0]} size={[w, counter, d]} color={PALETTE.station} />
      <Drum
        at={[0, counter, 0]}
        radius={w * STATION.tubeRadius}
        height={h - counter}
        color={PALETTE.metal}
      />
    </>
  );
}

/** A wide body, with the wheel that sorts on top. */
function Sorter({ size: [w, h, d] }: ShapeProps) {
  const body = h * SORTER.bodyHeight;
  const wheel = h * 0.35;
  return (
    <>
      <Block at={[0, 0, 0]} size={[w, body, d]} color={PALETTE.sorter} />
      <Drum
        at={[0, body, 0]}
        radius={w * 0.42}
        height={wheel}
        color={PALETTE.metal}
      />
      <Drum
        at={[0, body + wheel, 0]}
        radius={w * 0.15}
        height={h - body - wheel}
        color={PALETTE.sorter}
      />
    </>
  );
}

/** A ring of tube, lying flat. */
function Loop({ size: [w, h] }: ShapeProps) {
  const tube = h / 2;
  return (
    // A torus is made standing up, facing z: a quarter turn lays it down.
    <mesh position={[0, tube, 0]} rotation={[Math.PI / 2, 0, 0]}>
      {/* Radius to the middle of the tube, the tube's own radius, then the
          number of sides around the tube and around the ring. */}
      <torusGeometry args={[w / 2 - tube, tube, 16, 64]} />
      <Surface color={PALETTE.metal} />
    </mesh>
  );
}

/** Four walls and a floor, open at the top. */
function Bin({ size: [w, h, d] }: ShapeProps) {
  const wall = 0.12;
  const x = (w - wall) / 2;
  const z = (d - wall) / 2;
  return (
    <>
      <Block
        at={[0, 0, 0]}
        size={[w - 2 * wall, wall, d - 2 * wall]}
        color={PALETTE.bin}
      />
      <Block at={[-x, 0, 0]} size={[wall, h, d]} color={PALETTE.bin} />
      <Block at={[x, 0, 0]} size={[wall, h, d]} color={PALETTE.bin} />
      <Block
        at={[0, 0, -z]}
        size={[w - 2 * wall, h, wall]}
        color={PALETTE.bin}
      />
      <Block
        at={[0, 0, z]}
        size={[w - 2 * wall, h, wall]}
        color={PALETTE.bin}
      />
    </>
  );
}

/** A house with its hatch and windows on the +z face, and a lamp on the roof. */
function Building({ size: [w, h, d] }: ShapeProps) {
  // Every building asks for the same control, so one slider sets them all.
  const { windowGlow } = useControls('Lights', {
    windowGlow: { value: WINDOWS.glow, min: 0, max: 5, step: 0.1 },
  });
  const { bodyWidth, relief, hatchBottom, hatchHeight } = BUILDING;
  const body = [w * bodyWidth, h * 0.72, d * bodyWidth] as const;
  const thin = d * relief;
  const front = body[2] / 2 + thin / 2;
  return (
    <>
      <Block at={[0, 0, 0]} size={body} color={PALETTE.building} />
      <Block
        at={[0, h * 0.72, 0]}
        size={[w, h * 0.08, d]}
        color={PALETTE.roof}
      />
      <Block
        at={[0, h * hatchBottom, front]}
        size={[w * 0.4, h * hatchHeight, thin]}
        color={PALETTE.hatch}
      />
      {[-w * 0.2, w * 0.2].map((x) => (
        <Block
          key={x}
          at={[x, h * 0.46, front]}
          size={[w * 0.2, h * 0.16, thin]}
          color={PALETTE.windowGlass}
          emissive={PALETTE.windowLight}
          glow={windowGlow}
        />
      ))}
      <Drum
        at={[0, h * 0.8, 0]}
        radius={w * 0.12}
        height={h * 0.2}
        color={PALETTE.lamp}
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
