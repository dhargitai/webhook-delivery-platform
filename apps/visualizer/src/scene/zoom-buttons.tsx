import { type CSSProperties, useSyncExternalStore } from 'react';
import { CAMERA } from '../tuning/camera.js';
import { PALETTE } from '../tuning/palette.js';
import type { VisitorView } from './visitor-view.js';

const BUTTON: CSSProperties = {
  minWidth: 40,
  height: 40,
  padding: '0 10px',
  border: `1px solid ${PALETTE.controlEdge}`,
  borderRadius: 8,
  background: PALETTE.lamp,
  color: PALETTE.label,
  font: '500 16px/1 system-ui, sans-serif',
  cursor: 'pointer',
  // Two quick taps would otherwise zoom the page on a phone.
  touchAction: 'manipulation',
};

/** For whoever has no wheel, no trackpad and no touch, or does not think of it. */
export function ZoomButtons({ view }: { view: VisitorView }) {
  const isZoomedIn = useSyncExternalStore(view.subscribe, view.isZoomedIn);
  return (
    <div
      role="group"
      aria-label="Zoom"
      className="zoom-buttons"
      style={{
        // Over the names, which are over the canvas.
        zIndex: 2,
        display: 'flex',
        gap: 6,
      }}
    >
      <button
        type="button"
        style={BUTTON}
        aria-label="Zoom out"
        onClick={() => view.zoomTo(view.zoom / CAMERA.zoomStep)}
      >
        −
      </button>
      <button
        type="button"
        style={BUTTON}
        aria-label="Zoom in"
        onClick={() => view.zoomTo(view.zoom * CAMERA.zoomStep)}
      >
        +
      </button>
      {isZoomedIn && (
        <button type="button" style={BUTTON} onClick={() => view.reset()}>
          Reset
        </button>
      )}
    </div>
  );
}
