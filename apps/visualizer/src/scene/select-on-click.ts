import type { ThreeEvent } from '@react-three/fiber';
import { SELECTION } from '../tuning/selection.js';

/**
 * The click handler of a building. The scene is also moved by dragging, and
 * the browser reports a click after a drag too, however long it was.
 */
export function selectOnClick(id: string, onSelect: (id: string) => void) {
  return (
    event: Pick<ThreeEvent<MouseEvent>, 'delta' | 'stopPropagation'>,
  ): void => {
    if (event.delta > SELECTION.slack) return;
    // Else a building behind this one would get the click as well.
    event.stopPropagation();
    onSelect(id);
  };
}
