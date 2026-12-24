import { useControls } from 'leva';
import { useEffect, useMemo } from 'react';
import { Vector3 } from 'three';
import {
  type CurveSamples,
  curveTexture,
  sampleCurves,
} from '../engine/curve-samples.js';
import { CURVES } from '../tuning/curves.js';
import { LAYOUT } from '../tuning/layout.js';
import { curveRows } from './curve-rows.js';
import { HANDLE_CONTROL } from './tube-list.js';

/**
 * A colour for a place: x is red, y (up) is green and z is blue, each from
 * dark at its lowest to bright at its highest. Both checks use it, so a stripe
 * of the panel has the colours of its path in the scene.
 */
const PLACE_COLOR = /* glsl */ `
  uniform vec3 uLowest;
  uniform vec3 uHighest;

  vec3 placeColor(vec3 place) {
    vec3 share = (place - uLowest) / (uHighest - uLowest);
    // Never quite dark, or a line would be lost against the glass.
    return mix(vec3(0.25), vec3(1.0), share);
  }
`;

const PANEL_VERTEX = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    // Straight onto the screen, which goes from -1 to 1 both ways, whatever
    // the camera does: from the lower left corner, as wide and high as this.
    gl_Position = vec4(vec2(-0.97, -0.72) + uv * vec2(0.42, 0.5), 0.0, 1.0);
  }
`;

const PANEL_FRAGMENT = /* glsl */ `
  uniform sampler2D uCurves;
  varying vec2 vUv;
  ${PLACE_COLOR}

  void main() {
    vec2 size = vec2(textureSize(uCurves, 0));
    // The first row at the top.
    vec2 pixel = vec2(vUv.x, 1.0 - vUv.y) * size;
    // The pixel itself, not a mix with its neighbours.
    vec3 place = texelFetch(uCurves, ivec2(pixel), 0).xyz;
    // A dark line between the rows.
    float stripe = step(0.12, fract(pixel.y));
    gl_FragColor = vec4(placeColor(place) * stripe, 1.0);
  }
`;

const PATHS_VERTEX = /* glsl */ `
  uniform sampler2D uCurves;
  varying vec3 vPlace;

  void main() {
    // The geometry holds no places, only which pixel to look one up in.
    vPlace = texelFetch(uCurves, ivec2(position.xy), 0).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(vPlace, 1.0);
  }
`;

const PATHS_FRAGMENT = /* glsl */ `
  varying vec3 vPlace;
  ${PLACE_COLOR}

  void main() {
    gl_FragColor = vec4(placeColor(vPlace), 1.0);
  }
`;

/** Drawn last, and over everything. */
const ON_TOP = { depthTest: false, depthWrite: false, transparent: true };

/**
 * Shows what is in the curve texture, before anything depends on it: as an
 * image, with a stripe per path, and as the paths that a shader reads from it.
 * If these are not in the tubes, the texture is wrong.
 */
export function CurveCheck() {
  const { handle } = useControls('Tubes', HANDLE_CONTROL);
  const { samples, panel, paths } = useControls('Curve texture', {
    samples: { value: CURVES.samples, min: 2, max: 256, step: 1 },
    panel: true,
    paths: true,
  });
  const { texture, uniforms, pixels } = useMemo(() => {
    const curves = curveRows(LAYOUT, handle).map(({ curve }) => curve);
    const sampled = sampleCurves(curves, samples);
    const made = curveTexture(sampled);
    const { lowest, highest } = boundsOf(sampled);
    return {
      texture: made,
      uniforms: {
        uCurves: { value: made },
        uLowest: { value: lowest },
        uHighest: { value: highest },
      },
      pixels: segmentsOf(sampled),
    };
  }, [handle, samples]);
  // Three.js does not know when a texture is no longer needed.
  useEffect(() => () => texture.dispose(), [texture]);

  return (
    <>
      {panel && (
        <mesh frustumCulled={false} renderOrder={2}>
          <planeGeometry />
          <shaderMaterial
            uniforms={uniforms}
            vertexShader={PANEL_VERTEX}
            fragmentShader={PANEL_FRAGMENT}
            {...ON_TOP}
          />
        </mesh>
      )}
      {paths && (
        // Three.js would look for these where their pixel numbers say.
        <lineSegments frustumCulled={false} renderOrder={1}>
          <bufferGeometry key={samples}>
            <bufferAttribute attach="attributes-position" args={[pixels, 3]} />
          </bufferGeometry>
          <shaderMaterial
            uniforms={uniforms}
            vertexShader={PATHS_VERTEX}
            fragmentShader={PATHS_FRAGMENT}
            {...ON_TOP}
          />
        </lineSegments>
      )}
    </>
  );
}

/** For each line from one sample to the next, the two pixels: column, row, 0. */
function segmentsOf({ perCurve, rows }: CurveSamples): Float32Array {
  const pixels: number[] = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < perCurve - 1; column++) {
      pixels.push(column, row, 0, column + 1, row, 0);
    }
  }
  return new Float32Array(pixels);
}

/** The corners of the box that all the samples are in. */
function boundsOf({ data }: CurveSamples): {
  lowest: Vector3;
  highest: Vector3;
} {
  const lowest = new Vector3().setScalar(Infinity);
  const highest = new Vector3().setScalar(-Infinity);
  const place = new Vector3();
  for (let start = 0; start < data.length; start += 4) {
    place.fromArray(data, start);
    lowest.min(place);
    highest.max(place);
  }
  return { lowest, highest };
}
