import type { ComponentProps } from 'react';
import { useDispatch } from 'react-redux';
import { Scene } from '../scene/scene.js';
import { EndpointPanel } from './endpoint-panel.js';
import { endpointSelected, selectionCleared } from './selection-slice.js';
import { useUiSelector } from './store.js';

/** The scene, with the chosen building from the store and its details on top. */
export function SelectableScene(
  scene: Omit<
    ComponentProps<typeof Scene>,
    'selected' | 'onSelect' | 'children'
  >,
) {
  const dispatch = useDispatch();
  const selected = useUiSelector(({ selection }) => selection);
  return (
    <Scene
      {...scene}
      selected={selected}
      onSelect={(id) =>
        dispatch(id === null ? selectionCleared() : endpointSelected(id))
      }
    >
      <EndpointPanel />
    </Scene>
  );
}
