import { type ComponentProps, useEffect } from 'react';
import { useDispatch } from 'react-redux';
import { Scene } from '../scene/scene.js';
import { CARDS } from './intro-card.js';
import {
  capsuleSelected,
  chosenId,
  elsewhereClicked,
  endpointSelected,
  selectionCleared,
} from './selection-slice.js';
import { useUiSelector } from './store.js';
import { sceneFailed, sceneReady } from './view-slice.js';

const NOTHING: readonly string[] = [];

/** The scene, with what the store knows of it, and the other way round. */
export function SelectableScene(
  scene: Omit<
    ComponentProps<typeof Scene>,
    | 'selected'
    | 'onSelect'
    | 'onSelectCapsule'
    | 'isPaused'
    | 'onElsewhere'
    | 'canSelect'
    | 'highlighted'
    | 'onReady'
    | 'onLost'
  >,
) {
  const dispatch = useDispatch();
  const selected = useUiSelector(({ selection }) =>
    chosenId(selection, 'endpoint'),
  );
  const hasCapsule = useUiSelector(
    ({ selection }) => selection?.kind === 'capsule',
  );
  const isPaused = useUiSelector((state) => state.isPaused);
  const canSelect = useUiSelector(({ intro }) => intro.step === null);
  const highlighted = useUiSelector(({ intro: { step, mode } }) =>
    step === null || mode !== 'card' ? NOTHING : CARDS[step].about,
  );
  useEffect(() => {
    if (!hasCapsule) return;
    const onKey = ({ key }: KeyboardEvent) => {
      if (key === 'Escape') dispatch(selectionCleared());
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dispatch, hasCapsule]);

  return (
    <Scene
      {...scene}
      selected={selected}
      canSelect={canSelect}
      isPaused={isPaused}
      highlighted={highlighted}
      onSelect={(id) => dispatch(endpointSelected(id))}
      onSelectCapsule={(key) => dispatch(capsuleSelected(key))}
      onElsewhere={() => dispatch(elsewhereClicked())}
      onReady={() => dispatch(sceneReady())}
      onLost={() => dispatch(sceneFailed())}
    />
  );
}
