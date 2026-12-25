import { useControls } from 'leva';
import { useReducedMotion } from '../reduced-motion.js';

/**
 * Whether to move calmly. As the visitor's system says, unless the tweak panel
 * says otherwise, so that both can be seen without changing the system.
 */
export function useCalm(): boolean {
  const reduced = useReducedMotion();
  const { motion } = useControls('Motion', {
    motion: { value: 'system', options: ['system', 'calm', 'full'] },
  });
  return motion === 'system' ? reduced : motion === 'calm';
}
