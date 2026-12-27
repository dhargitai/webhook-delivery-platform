import { PALETTE } from '../tuning/palette.js';

/** In the middle of the scene, until that is there. */
export function LoadingNote() {
  return (
    <p
      style={{
        position: 'absolute',
        inset: 0,
        display: 'grid',
        placeItems: 'center',
        margin: 0,
        color: PALETTE.labelMuted,
        font: '400 15px/1.4 system-ui, sans-serif',
        pointerEvents: 'none',
      }}
    >
      Loading the scene
    </p>
  );
}
