import type { VizEvent } from '../contract/viz-event.js';
import type { WorkerMessage } from '../simulator/worker.js';
import type { OpenStory } from './event-source.js';

/**
 * Plays a simulated story in a worker, off the thread that draws. Each story
 * has a worker of its own, so nothing of an old one can reach a new one.
 */
export const openSimulatedSource: OpenStory = ({ seed, timeScale }) => {
  // Vite bundles the worker only if it finds the URL written out right here.
  const worker = new Worker(
    new URL('../simulator/worker.ts', import.meta.url),
    { type: 'module' },
  );
  const post = (message: WorkerMessage) => worker.postMessage(message);
  post({ type: 'start', seed, timeScale });

  return {
    subscribe(listener) {
      const onMessage = ({ data }: MessageEvent<VizEvent[]>) => listener(data);
      worker.addEventListener('message', onMessage);
      return () => worker.removeEventListener('message', onMessage);
    },
    send: post,
    close: () => worker.terminate(),
  };
};
