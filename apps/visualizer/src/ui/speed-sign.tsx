import { PALETTE } from '../tuning/palette.js';
import { useUiSelector } from './store.js';

/** Over the scene, for as long as time does not run as usual in it. */
export function SpeedSign() {
  const text = useUiSelector(({ intro, isPaused }) => {
    if (intro.mode === 'fast') return 'Fast forward';
    return isPaused ? 'Paused' : null;
  });
  if (text === null) return null;
  return (
    <div
      className="scene-sign"
      style={{
        // Over the names, which are over the canvas.
        zIndex: 2,
        padding: '6px 14px',
        border: `1px solid ${PALETTE.labelMuted}`,
        borderRadius: 999,
        background: PALETTE.night,
        color: PALETTE.label,
        font: '600 14px/1.2 system-ui, sans-serif',
        pointerEvents: 'none',
      }}
    >
      {text}
    </div>
  );
}
