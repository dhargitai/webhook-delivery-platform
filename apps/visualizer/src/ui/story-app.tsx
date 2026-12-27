import { useEffect } from 'react';
import { App } from '../app.js';
import { DEFAULT_TIME_SCALE } from '../simulator/retry-schedule.js';
import type { OpenStory } from '../sources/event-source.js';
import { useUiSelector } from './store.js';

/** Every visitor sees the same story, until they change something in it. */
const SEED = 1;

interface StoryProps {
  openStory: OpenStory;
  /** How fast the story starts, where 1 is normal. */
  startSpeed: number;
}

/**
 * The page's story, for a builder with the log and its controls. Another key is
 * another component, so skipping the introduction starts a story anew.
 */
export function StoryApp({ isDev, ...story }: StoryProps & { isDev: boolean }) {
  const isSkipped = useUiSelector(({ intro }) => intro.isSkipped);
  const key = isSkipped ? 'after a skip' : 'first';
  return isDev ? <App key={key} {...story} /> : <Plays key={key} {...story} />;
}

/** Only plays it: what there is to see is in the scene. */
function Plays({ openStory, startSpeed }: StoryProps) {
  useEffect(() => {
    const source = openStory({ seed: SEED, timeScale: DEFAULT_TIME_SCALE });
    source.send({ type: 'setSpeed', speed: startSpeed });
    return () => source.close();
  }, [openStory, startSpeed]);
  return null;
}
