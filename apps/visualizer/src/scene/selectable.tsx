import { useThree } from '@react-three/fiber';
import { type ReactNode, useEffect, useState } from 'react';
import { SELECTION } from '../tuning/selection.js';
import { selectOnClick } from './select-on-click.js';

/**
 * Something in the scene that can be chosen. The canvas is one flat picture to
 * the browser, so Three.js sends a line from the camera through the pointer and
 * looks what it meets. It looks only at objects with handlers like these, so
 * the glass of a tube in front is not in the way.
 */
export function Selectable({
  id,
  chosen,
  isEnabled,
  onSelect,
  children,
}: {
  id: string;
  chosen: boolean;
  isEnabled: boolean;
  onSelect: (id: string) => void;
  /** Gets how much it has to glow. */
  children: (glow: number) => ReactNode;
}) {
  const [isUnder, setIsUnder] = useState(false);
  const hovered = isUnder && isEnabled;
  const canvas = useThree(({ gl }) => gl.domElement);
  useEffect(() => {
    if (!hovered) return;
    canvas.style.cursor = 'pointer';
    return () => {
      canvas.style.cursor = '';
    };
  }, [canvas, hovered]);

  return (
    <group
      onClick={isEnabled ? selectOnClick(id, onSelect) : undefined}
      onPointerOver={(event) => {
        event.stopPropagation();
        setIsUnder(true);
      }}
      onPointerOut={() => setIsUnder(false)}
    >
      {children(chosen ? SELECTION.chosen : hovered ? SELECTION.hovered : 0)}
    </group>
  );
}
