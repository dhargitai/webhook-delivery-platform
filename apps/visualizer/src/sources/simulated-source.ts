import type { StoryMessage, WorkerMessage } from '../simulator/worker.js';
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

  const onEach = (use: (message: StoryMessage) => void) => {
    const listener = ({ data }: MessageEvent<StoryMessage>) => use(data);
    worker.addEventListener('message', listener);
    return () => worker.removeEventListener('message', listener);
  };

  return {
    subscribe: (listener) =>
      onEach(({ events }) => {
        if (events.length > 0) listener(events);
      }),
    followTime: (listener) => onEach(({ time }) => listener(time)),
    send: post,
    close: () => worker.terminate(),
  };
};
