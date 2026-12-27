import type { ComponentProps } from 'react';
import { useDispatch } from 'react-redux';
import { Scene } from '../scene/scene.js';
import { CARDS } from './intro-card.js';
import { pauseToggled } from './pause-slice.js';
import { endpointSelected, selectionCleared } from './selection-slice.js';
import { useUiSelector } from './store.js';
import { sceneFailed, sceneReady } from './view-slice.js';

const NOTHING: readonly string[] = [];

/** The scene, with what the store knows of it, and the other way round. */
export function SelectableScene(
  scene: Omit<
    ComponentProps<typeof Scene>,
    | 'selected'
    | 'onSelect'
    | 'onElsewhere'
    | 'canSelect'
    | 'highlighted'
    | 'onReady'
    | 'onLost'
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
      onSelect={(id) => dispatch(endpointSelected(id))}
      onElsewhere={() => {
        dispatch(selectionCleared());
        // Capsules are too quick to be hit, so they have to stand still first.
        dispatch(pauseToggled());
      }}
      onReady={() => dispatch(sceneReady())}
      onLost={() => dispatch(sceneFailed())}
    />
  );
}
