import type { OpenStory } from '../sources/event-source.js';
import { ALL_HEALTHY, type Behaviours } from './behaviours-slice.js';
import type { UiStore } from './store.js';

/**
 * Opens stories as `open` does, and keeps each one up to date with what the
 * visitor broke or repaired, from its start until it is closed.
 */
export function sendBehaviours(
  open: OpenStory,
  store: Pick<UiStore, 'getState' | 'subscribe'>,
): OpenStory {
  return (options) => {
    const source = open(options);
    // As every story starts.
    let told: Behaviours = ALL_HEALTHY;
    const tell = () => {
      const { behaviours } = store.getState();
      // The store calls for any change in it, and most are not about this.
      if (behaviours === told) return;
      for (const [endpointId, behaviour] of Object.entries(behaviours)) {
        if (behaviour === told[endpointId]) continue;
        source.send({ type: 'setEndpointBehaviour', endpointId, behaviour });
      }
      told = behaviours;
    };
    tell();
    const stop = store.subscribe(tell);
    return {
      subscribe: (listener) => source.subscribe(listener),
      followTime: (listener) => source.followTime(listener),
      send: (command) => source.send(command),
      close: () => {
        stop();
        source.close();
      },
    };
  };
}
