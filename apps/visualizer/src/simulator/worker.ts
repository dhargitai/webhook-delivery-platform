import type { VizEvent } from '../contract/viz-event.js';
import type { StoryTime } from '../sources/event-source.js';
import { type StoryCommand, StoryRunner } from './story-runner.js';

/** What the page sends: `start` once, first, then any commands. */
export type WorkerMessage =
  { type: 'start'; seed: number; timeScale: number } | StoryCommand;

/** What the page gets with every tick, also when nothing happened. */
export interface StoryMessage {
  events: VizEvent[];
  time: StoryTime;
}

/** How often the page gets one, in ms. */
const TICK_MS = 100;

let runner: StoryRunner | undefined;

function start(seed: number, timeScale: number): StoryRunner {
  const story = new StoryRunner({
    seed,
    timeScale,
    startedAt: performance.now(),
  });
  setInterval(() => {
    const events = story.tick(performance.now());
    const message: StoryMessage = { events, time: story.time };
    self.postMessage(message);
  }, TICK_MS);
  return story;
}

self.addEventListener('message', ({ data }: MessageEvent<WorkerMessage>) => {
  if (data.type === 'start') runner = start(data.seed, data.timeScale);
  else runner?.handle(data);
});
