import { type StoryCommand, StoryRunner } from './story-runner.js';

/** What the page sends: `start` once, first, then any commands. */
export type WorkerMessage =
  { type: 'start'; seed: number; timeScale: number } | StoryCommand;

/** How often a batch of events goes to the page, in ms. */
const TICK_MS = 100;

let runner: StoryRunner | undefined;

function start(seed: number, timeScale: number): StoryRunner {
  const story = new StoryRunner({
    seed,
    timeScale,
    startedAt: performance.now(),
  });
  setInterval(() => {
    const batch = story.tick(performance.now());
    if (batch.length > 0) self.postMessage(batch);
  }, TICK_MS);
  return story;
}

self.addEventListener('message', ({ data }: MessageEvent<WorkerMessage>) => {
  if (data.type === 'start') runner = start(data.seed, data.timeScale);
  else runner?.handle(data);
});
