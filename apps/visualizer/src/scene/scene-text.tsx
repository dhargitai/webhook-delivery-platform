import { Html } from '@react-three/drei';
import {
  type ComponentProps,
  createContext,
  type RefObject,
  useContext,
} from 'react';

/** The element over the canvas that the texts go into. */
export const TextLayerContext = createContext<
  RefObject<HTMLElement | null> | undefined
>(undefined);

/**
 * Text at a point of the scene, as HTML. Use this and not Drei's `Html` itself.
 *
 * Left alone, `Html` moves to another element just after the first render. It
 * then makes a second React root in the same container, and when the end of the
 * first one comes late, that wipes what the second has written: the text is gone
 * for good. With an element of its own it has no reason to move.
 */
export function SceneText(props: Omit<ComponentProps<typeof Html>, 'portal'>) {
  const layer = useContext(TextLayerContext);
  // Drei's type leaves out that a ref can be empty, and Drei copes with it.
  return <Html {...props} portal={layer as RefObject<HTMLElement>} />;
}
