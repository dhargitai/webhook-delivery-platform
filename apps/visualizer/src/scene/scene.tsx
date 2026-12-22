import { Edges, OrthographicCamera } from '@react-three/drei';
import { Canvas } from '@react-three/fiber';
import { useControls } from 'leva';
import { CAMERA } from '../tuning/camera.js';
import { LAYOUT, type LayoutItem } from '../tuning/layout.js';
import { cameraPosition } from './camera-position.js';

/** The fixed view of the scene, with its numbers in the tweak panel. */
function SceneCamera() {
  const { zoom, ...angles } = useControls('Camera', {
    zoom: { value: CAMERA.zoom, min: 10, max: 200, step: 1 },
    azimuth: { value: CAMERA.azimuth, min: 0, max: 360, step: 1 },
    // Short of 90: straight above, "up" on the screen has no direction.
    elevation: { value: CAMERA.elevation, min: 0, max: 89, step: 0.01 },
    distance: { value: CAMERA.distance, min: 1, max: 100, step: 1 },
  });

  return (
    <OrthographicCamera
      makeDefault
      position={cameraPosition(angles)}
      zoom={zoom}
      near={0.1}
      far={200}
      // Runs after every change of the props: moving a camera does not turn it.
      onUpdate={(camera) => camera.lookAt(0, 0, 0)}
    />
  );
}

/** One object of the layout, as a plain box for now. */
function Item({ position: [x, y, z], size }: LayoutItem) {
  const [width, height, depth] = size;
  return (
    // A box is centred on its position, and the layout gives the underside.
    <mesh position={[x, y + height / 2, z]}>
      <boxGeometry args={[width, height, depth]} />
      <meshNormalMaterial />
      {/* This material colours by direction, so all tops look alike. */}
      <Edges color="#11131a" />
    </mesh>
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

/** The post office, drawn from the layout. */
export function Scene() {
  return (
    <div style={{ height: '70vh', background: '#11131a' }}>
      <Canvas>
        <SceneCamera />
        <Helpers />
        {LAYOUT.map((item) => (
          <Item key={item.id} {...item} />
        ))}
      </Canvas>
    </div>
  );
}
