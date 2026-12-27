import { useFrame } from '@react-three/fiber';
import { useControls } from 'leva';
import { useContext, useMemo, useRef } from 'react';
import {
  type Group,
  MathUtils,
  Matrix4,
  type MeshStandardMaterial,
  Quaternion,
  Vector3,
} from 'three';
import { BARRIER } from '../tuning/barrier.js';
import { CALM } from '../tuning/calm.js';
import { PALETTE } from '../tuning/palette.js';
import { TUBES } from '../tuning/tubes.js';
import { CircuitsContext } from './circuits-context.js';
import { isGateShut } from './gate.js';
import { PlaybackContext } from './playback.js';
import type { StoryCapsules } from './story-capsules.js';
import { tubeCurve } from './tube-curve.js';
import { HANDLE_CONTROL, TUBE_LIST } from './tube-list.js';
import type { Tube } from './tubes.js';
import { useCalm } from './use-calm.js';

const UP = new Vector3(0, 1, 0);

/** A barrier in every tube that leads to a building. */
export function Barriers({ story }: { story: StoryCapsules }) {
  return TUBE_LIST.filter(({ lanes }) => lanes === 2).map((tube) => (
    <Barrier key={tube.id} tube={tube} story={story} />
  ));
}

/**
 * A gate across the lane that leads to the building, hinged at the right hand
 * wall. The other lane stays free for capsules that come back. Open, it lies
 * along the wall.
 */
function Barrier({ tube, story }: { tube: Tube; story: StoryCapsules }) {
  const { from, to } = tube;
  // The socket at the building: `bakery-kitchen:hatch`.
  const endpointId = to.id.replace(/:hatch$/, '');
  const { handle } = useControls('Tubes', HANDLE_CONTROL);
  const controls = useControls('Barrier', {
    swing: { value: BARRIER.swing, min: 1, max: 60, step: 1 },
  });
  const { swing } = useCalm() ? CALM.barrier : controls;
  const circuits = useContext(CircuitsContext);
  const clock = useContext(PlaybackContext);
  const gate = useRef<Group>(null);
  const material = useRef<MeshStandardMaterial>(null);

  // Its own axes: x to the right of the way, y above it, and z back along it.
  const { position, turn } = useMemo(() => {
    const curve = tubeCurve(from, to, handle);
    const way = curve.getTangentAt(BARRIER.at);
    const right = new Vector3().crossVectors(way, UP).normalize();
    const above = new Vector3().crossVectors(right, way);
    const axes = new Matrix4().makeBasis(right, above, way.negate());
    return {
      position: curve.getPointAt(BARRIER.at),
      turn: new Quaternion().setFromRotationMatrix(axes),
    };
  }, [from, to, handle]);

  useFrame((_, seconds) => {
    if (gate.current === null || material.current === null) return;
    const circuit = circuits.at(endpointId);
    const shut = isGateShut(circuit, story.traffic(endpointId, clock.seconds));
    // A quarter turn, towards the building.
    const angle = shut ? 0 : -Math.PI / 2;
    const { rotation } = gate.current;
    rotation.y = MathUtils.damp(rotation.y, angle, swing, seconds);
    // It lights up as it shuts.
    const share = 1 + rotation.y / (Math.PI / 2);
    material.current.emissiveIntensity = BARRIER.glow * share;
  });

  const wall = TUBES.radius[2];
  return (
    <group position={position} quaternion={turn}>
      <mesh position={[wall + 0.02, 0, 0]}>
        <cylinderGeometry args={[0.035, 0.035, 2 * wall, 12]} />
        <meshStandardMaterial color={PALETTE.metal} />
      </mesh>
      <group
        ref={gate}
        position={[wall + 0.02, 0, 0]}
        rotation={[0, -Math.PI / 2, 0]}
      >
        <mesh position={[-wall / 2, 0, 0]}>
          <boxGeometry args={[wall, 1.5 * wall, 0.03]} />
          <meshStandardMaterial
            ref={material}
            color={PALETTE.barrier}
            emissive={PALETTE.circuitOpen}
            emissiveIntensity={0}
          />
        </mesh>
      </group>
    </group>
  );
}
