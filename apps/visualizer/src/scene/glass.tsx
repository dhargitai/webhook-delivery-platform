import { useControls } from 'leva';
import { PALETTE } from '../tuning/palette.js';
import { TUBES } from '../tuning/tubes.js';

/** What the tubes and the loop are made of. */
export function Glass({
  glow = 0,
}: {
  /** The light that it gives off, 0 to 1. */
  glow?: number;
}) {
  // Every piece asks for the same control, so one slider sets them all.
  const { opacity } = useControls('Tubes', {
    opacity: { value: TUBES.opacity, min: 0, max: 1, step: 0.05 },
  });
  return (
    <meshStandardMaterial
      color={PALETTE.tube}
      emissive={PALETTE.tube}
      emissiveIntensity={glow}
      roughness={0.3}
      transparent
      opacity={opacity}
      // The glass still goes behind what is in front of it, but does not count
      // as in front of anything: what is inside it stays visible.
      depthWrite={false}
    />
  );
}
