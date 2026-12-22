import { OrthographicCamera } from '@react-three/drei';
import { Canvas } from '@react-three/fiber';
import { useControls } from 'leva';
import { CAMERA } from '../tuning/camera.js';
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

/** The post office. For now only what is needed to judge the camera. */
export function Scene() {
  return (
    <div style={{ height: '70vh', background: '#11131a' }}>
      <Canvas>
        <SceneCamera />
        {/* x is red, y (up) is green, z is blue. */}
        <axesHelper args={[5]} />
        {/* A floor of 10 by 10 units, in squares of 1. Just below 0, or its
            middle lines would hide the axes, which lie in the same plane. */}
        <gridHelper
          args={[10, 10, '#4a5068', '#2a2e3d']}
          position={[0, -0.02, 0]}
        />
        {/* Same size, near and far: orthographic keeps them equal on screen. */}
        <mesh position={[3, 0.5, 3]}>
          <boxGeometry />
          <meshNormalMaterial />
        </mesh>
        <mesh position={[-3, 0.5, -3]}>
          <boxGeometry />
          <meshNormalMaterial />
        </mesh>
      </Canvas>
    </div>
  );
}
