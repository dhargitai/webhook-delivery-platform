import { useFrame, useThree } from '@react-three/fiber';
import { MAX_ATTEMPTS } from '@wdp/core/retry-policy';
import { useContext, useEffect, useMemo, useRef } from 'react';
import {
  CapsuleGeometry,
  DataTexture,
  Float32BufferAttribute,
  type InstancedMesh,
  Matrix4,
  Vector3,
} from 'three';
import { inkAt } from '../engine/bands.js';
import { Pile, restingPlaces } from '../engine/pile.js';
import { BIN } from '../tuning/bin.js';
import { CALM } from '../tuning/calm.js';
import { CAPSULES } from '../tuning/capsules.js';
import { LABELS } from '../tuning/labels.js';
import { LAYOUT } from '../tuning/layout.js';
import { PALETTE } from '../tuning/palette.js';
import { hasSmallNames } from './labels.js';
import { PlaybackContext } from './playback.js';
import { SceneText } from './scene-text.js';
import { useCalm } from './use-calm.js';
import type { Vector } from './vector.js';

const LENGTH = CAPSULES.size * CAPSULES.length;

function findBin() {
  const bin = LAYOUT.find(({ role }) => role === 'bin');
  if (bin === undefined) throw new Error('the layout has no bin');
  return bin;
}
const THE_BIN = findBin();
const PLACES = restingPlaces(
  {
    inner: THE_BIN.size[0] / 2 - BIN.wall,
    floor: BIN.wall,
    rim: THE_BIN.size[1],
    heap: BIN.heap,
    radius: CAPSULES.size / 2,
    length: LENGTH,
  },
  { most: BIN.places, seed: BIN.seed },
);

const FALL = {
  mouth: THE_BIN.size[1] + BIN.mouth,
  seconds: BIN.fall,
  hop: BIN.hop,
};

/** An empty pile for the bin of the layout. */
export function newPile(): Pile {
  return new Pile(PLACES, FALL);
}

/** A capsule with all its bands, as every dead letter has. */
function deadCapsule(): { shape: CapsuleGeometry; bands: DataTexture } {
  const shape = new CapsuleGeometry(
    CAPSULES.size / 2,
    LENGTH - CAPSULES.size,
    6,
    12,
  );
  // The texture is read by the place along the capsule, from end to end.
  const along: number[] = [];
  const { count } = shape.getAttribute('position');
  for (let i = 0; i < count; i++) {
    along.push(0.5 - shape.getAttribute('position').getY(i) / LENGTH, 0.5);
  }
  shape.setAttribute('uv', new Float32BufferAttribute(along, 2));

  const width = 128;
  const pixels = Array.from({ length: width }, (_, i) => {
    const grey = Math.round(255 * inkAt((i + 0.5) / width, MAX_ATTEMPTS));
    return [grey, grey, grey, 255];
  });
  const bands = new DataTexture(new Uint8Array(pixels.flat()), width, 1);
  bands.needsUpdate = true;
  return { shape, bands };
}

const nameOf = (count: number) =>
  count === 1 ? 'dead letter' : 'dead letters';

const FULL_SIZE = new Vector3(1, 1, 1);

/**
 * The pile in the bin, in one draw call, and how many dead letters there are.
 * Only while one is falling are the places worked out again.
 */
export function DeadLetters({ pile }: { pile: Pile }) {
  const clock = useContext(PlaybackContext);
  const narrow = useThree(({ size }) => hasSmallNames(size));
  const calm = useCalm();
  useEffect(() => {
    pile.fall = calm ? { ...FALL, ...CALM.pile } : FALL;
  }, [pile, calm]);
  const mesh = useRef<InstancedMesh>(null);
  const number = useRef<HTMLSpanElement>(null);
  const word = useRef<HTMLSpanElement>(null);
  const drawn = useRef({ count: -1, moving: false });
  const { shape, bands } = useMemo(deadCapsule, []);
  const matrix = useMemo(() => new Matrix4(), []);
  useEffect(
    () => () => {
      shape.dispose();
      bands.dispose();
    },
    [shape, bands],
  );

  useFrame(() => {
    if (mesh.current === null) return;
    const now = clock.seconds;
    const count = pile.count(now);
    const moving = pile.isMoving(now);
    const last = drawn.current;
    // Once more after the last fall, for where it came to rest.
    if (count === last.count && !moving && !last.moving) return;
    drawn.current = { count, moving };

    const shown = pile.shown(now);
    for (let place = 0; place < shown; place++) {
      const { position, turn } = pile.at(place, now);
      mesh.current.setMatrixAt(
        place,
        matrix.compose(position, turn, FULL_SIZE),
      );
    }
    mesh.current.count = shown;
    mesh.current.instanceMatrix.needsUpdate = true;
    // Straight into the page: a number needs no render of React.
    if (number.current !== null) number.current.textContent = String(count);
    if (word.current !== null) word.current.textContent = nameOf(count);
  });

  const [width, , depth] = THE_BIN.size;
  // The corner that is lowest on the screen.
  const corner: Vector = [width / 2, 0, depth / 2];
  return (
    <group position={THE_BIN.position}>
      <instancedMesh
        ref={mesh}
        args={[shape, undefined, PLACES.length]}
        // Three.js works out only once where they all are.
        frustumCulled={false}
      >
        <meshStandardMaterial color={PALETTE.capsuleDead} map={bands} />
      </instancedMesh>
      <SceneText
        position={corner}
        zIndexRange={[1, 0]}
        style={{
          transform: `translate(-50%, ${LABELS.gap}px)`,
          color: PALETTE.label,
          font: `500 ${narrow ? LABELS.narrowSize : LABELS.size}px/1.2 system-ui, sans-serif`,
          whiteSpace: 'nowrap',
          pointerEvents: 'none',
        }}
      >
        <span ref={number}>0</span>{' '}
        <span ref={word} style={{ color: PALETTE.labelMuted }}>
          {nameOf(0)}
        </span>
      </SceneText>
    </group>
  );
}
