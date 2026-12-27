import type { ComponentProps } from 'react';
import { useDispatch } from 'react-redux';
import { Scene } from '../scene/scene.js';
import { EndpointPanel } from './endpoint-panel.js';
import { CARDS, IntroCard } from './intro-card.js';
import { endpointSelected, selectionCleared } from './selection-slice.js';
import { SpeedSign } from './speed-sign.js';
import { useUiSelector } from './store.js';

const NOTHING: readonly string[] = [];

/** The scene, with the chosen building from the store and its details on top. */
export function SelectableScene(
  scene: Omit<
    ComponentProps<typeof Scene>,
    'selected' | 'onSelect' | 'canSelect' | 'highlighted' | 'children'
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
    >
      <SpeedSign />
      <EndpointPanel />
      <IntroCard />
    </Scene>
  );
}
