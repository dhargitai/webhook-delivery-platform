import { Line, OrthographicCamera } from '@react-three/drei';
import { Canvas, useThree } from '@react-three/fiber';
import { Leva, useControls } from 'leva';
import { CAMERA } from '../tuning/camera.js';
import { LAYOUT, type LayoutItem } from '../tuning/layout.js';
import { MOON, SKY } from '../tuning/lights.js';
import { PALETTE } from '../tuning/palette.js';
import type { ShownCircuits } from '../playback/shown-circuits.js';
import { cameraPosition } from './camera-position.js';
import { CircuitsContext } from './circuits-context.js';
import { fitView } from './fit-view.js';
import { SHAPES } from './shapes.js';
import { socketsOf } from './sockets.js';

/** The fixed view of the scene, fitted to the canvas whatever its size. */
function SceneCamera() {
  const { zoom, margin, ...angles } = useControls('Camera', {
    zoom: { value: CAMERA.zoom, min: 0.5, max: 4, step: 0.05 },
    margin: { value: CAMERA.margin, min: 0, max: 0.4, step: 0.01 },
    azimuth: { value: CAMERA.azimuth, min: 0, max: 360, step: 1 },
    // Short of 90: straight above, "up" on the screen has no direction.
    elevation: { value: CAMERA.elevation, min: 0, max: 89, step: 0.01 },
    distance: { value: CAMERA.distance, min: 1, max: 100, step: 1 },
  });
  // In CSS pixels. A resize changes it, which renders this component again.
  const canvas = useThree((state) => state.size);
  const view = fitView(LAYOUT, angles, canvas, margin);

  return (
    <OrthographicCamera
      makeDefault
      position={cameraPosition(angles, view.target)}
      zoom={view.zoom * zoom}
      near={0.1}
      far={200}
      // Runs after every change of the props: moving a camera does not turn it.
      onUpdate={(camera) => camera.lookAt(...view.target)}
    />
  );
}

/** One soft light from everywhere, and one that comes from a direction. */
function Lights() {
  const { sky, moon, moonAzimuth, moonElevation } = useControls('Lights', {
    sky: { value: SKY.intensity, min: 0, max: 6, step: 0.1 },
    moon: { value: MOON.intensity, min: 0, max: 8, step: 0.1 },
    moonAzimuth: { value: MOON.azimuth, min: 0, max: 360, step: 1 },
    moonElevation: { value: MOON.elevation, min: 0, max: 90, step: 1 },
  });
  return (
    <>
      <hemisphereLight
        color={PALETTE.sky}
        groundColor={PALETTE.ground}
        intensity={sky}
      />
      <directionalLight
        color={PALETTE.moon}
        intensity={moon}
        // It shines from here towards the origin, with parallel rays. So only
        // the direction counts, and any distance gives the same picture.
        position={cameraPosition({
          azimuth: moonAzimuth,
          elevation: moonElevation,
          distance: 10,
        })}
      />
    </>
  );
}

/** One object of the layout: the shape of its role, moved to its place. */
function Item({ id, role, position, size }: LayoutItem) {
  const Shape = SHAPES[role];
  return (
    <group position={position}>
      <Shape id={id} size={size} />
    </group>
  );
}

/** The axes and a grid of 1 by 1 units, for reading positions off the floor. */
function Helpers() {
  const { helpers } = useControls('Layout', { helpers: true });
  return (
    // Just above the base: in the same plane the two would flicker.
    <group visible={helpers} position={[0, 0.02, 0]}>
      {/* x is red, y (up) is green, z is blue. */}
      <axesHelper args={[6]} />
      <gridHelper
        args={[12, 12, '#4a5068', '#4a5068']}
        position={[0, -0.01, 0]}
      />
    </group>
  );
}

const SOCKETS = socketsOf(LAYOUT);

/**
 * Where the tubes will connect: orange where capsules come out of an object,
 * crimson where they go in, with a line in the socket's direction.
 */
function Sockets() {
  const { sockets } = useControls('Layout', { sockets: true });
  return (
    <group visible={sockets}>
      {SOCKETS.map(({ id, flow, position: [x, y, z], direction }) => {
        const color = flow === 'out' ? '#ff8c00' : '#d0006f';
        const [dx, dy, dz] = direction;
        const length = 0.5;
        // Without the depth test they show through walls. Transparent objects
        // are drawn last, so nothing is painted over them afterwards.
        const onTop = { depthTest: false, transparent: true };
        // The renderer would soften the colour, as it does for lit surfaces.
        const exact = { color, toneMapped: false };
        return (
          <group key={id} position={[x, y, z]}>
            <mesh>
              <sphereGeometry args={[0.1, 16, 16]} />
              <meshBasicMaterial {...exact} {...onTop} />
            </mesh>
            <Line
              points={[
                [0, 0, 0],
                [dx * length, dy * length, dz * length],
              ]}
              lineWidth={2}
              {...exact}
              {...onTop}
            />
          </group>
        );
      })}
    </group>
  );
}

/** Open, the tweak panel would cover a phone's canvas: there it starts folded. */
const PANEL_FOLDED = window.innerWidth < 600;

/** The post office, drawn from the layout, with lights that follow `circuits`. */
export function Scene({ circuits }: { circuits: ShownCircuits }) {
  return (
    <div style={{ height: '70vh', background: PALETTE.night }}>
      <Leva collapsed={PANEL_FOLDED} />
      <Canvas>
        <SceneCamera />
        <Lights />
        <Helpers />
        <CircuitsContext value={circuits}>
          {LAYOUT.map((item) => (
            <Item key={item.id} {...item} />
          ))}
        </CircuitsContext>
        <Sockets />
      </Canvas>
    </div>
  );
}
