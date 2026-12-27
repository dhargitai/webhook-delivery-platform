import type { ComponentProps } from 'react';
import { useDispatch } from 'react-redux';
import { Scene } from '../scene/scene.js';
import { CARDS } from './intro-card.js';
import { endpointSelected, selectionCleared } from './selection-slice.js';
import { useUiSelector } from './store.js';
import { sceneFailed, sceneReady } from './view-slice.js';

const NOTHING: readonly string[] = [];

/** The scene, with what the store knows of it, and the other way round. */
export function SelectableScene(
  scene: Omit<
    ComponentProps<typeof Scene>,
    'selected' | 'onSelect' | 'canSelect' | 'highlighted' | 'onReady' | 'onLost'
  >,
) {
  const dispatch = useDispatch();
  const selected = useUiSelector(({ selection }) => selection);
  const canSelect = useUiSelector(({ intro }) => intro.step === null);
  const highlighted = useUiSelector(({ intro: { step, mode } }) =>
    step === null || mode !== 'card' ? NOTHING : CARDS[step].about,
  );
  return (
    <Scene
      {...scene}
      selected={selected}
      canSelect={canSelect}
      highlighted={highlighted}
      onSelect={(id) =>
        dispatch(id === null ? selectionCleared() : endpointSelected(id))
      }
      onReady={() => dispatch(sceneReady())}
      onLost={() => dispatch(sceneFailed())}
    />
  );
}
