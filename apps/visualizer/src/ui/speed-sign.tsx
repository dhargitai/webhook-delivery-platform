import { PALETTE } from '../tuning/palette.js';
import { useUiSelector } from './store.js';

/** Over the scene, for as long as the introduction hurries. */
export function SpeedSign() {
  const isFast = useUiSelector(({ intro }) => intro.mode === 'fast');
  if (!isFast) return null;
  return (
    <div
      style={{
        position: 'absolute',
        top: 12,
        // The only corner without buttons or names.
        right: 12,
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
      Fast forward
    </div>
  );
}
