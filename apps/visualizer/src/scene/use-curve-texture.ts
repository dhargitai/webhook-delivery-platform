import { useControls } from 'leva';
import { useEffect, useMemo } from 'react';
import type { DataTexture } from 'three';
import {
  type CurveSamples,
  curveTexture,
  sampleCurves,
} from '../engine/curve-samples.js';
import { CURVES } from '../tuning/curves.js';
import { LAYOUT } from '../tuning/layout.js';
import { curveRows } from './curve-rows.js';
import { HANDLE_CONTROL } from './tube-list.js';

export interface CurveTexture {
  /** Where the paths go. */
  points: DataTexture;
  /** Which way they go there. */
  directions: DataTexture;
  samples: CurveSamples;
  /** The row of a tube, by its id, or of the loop. */
  rowOf: (id: string) => number;
}

/** The paths of the layout as textures, made again when a control bends them. */
export function useCurveTexture(): CurveTexture {
  const { handle } = useControls('Tubes', HANDLE_CONTROL);
  const { samples: perCurve } = useControls('Curve texture', {
    samples: { value: CURVES.samples, min: 2, max: 256, step: 1 },
  });
  const curves = useMemo((): CurveTexture => {
    const rows = curveRows(LAYOUT, handle);
    const rowById = new Map(rows.map(({ id }, row) => [id, row]));
    const samples = sampleCurves(
      rows.map(({ curve }) => curve),
      perCurve,
    );
    return {
      samples,
      points: curveTexture(samples.data, samples),
      directions: curveTexture(samples.directions, samples),
      rowOf(id) {
        const row = rowById.get(id);
        if (row === undefined) throw new Error(`no curve ${id}`);
        return row;
      },
    };
  }, [handle, perCurve]);
  // Three.js does not know when a texture is no longer needed.
  useEffect(
    () => () => {
      curves.points.dispose();
      curves.directions.dispose();
    },
    [curves],
  );
  return curves;
}
