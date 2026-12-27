import { CapsuleHistories } from './playback/capsule-histories.js';
import { Captions } from './playback/captions.js';
import { PlaybackClock } from './playback/playback-clock.js';
import { ShownCircuits } from './playback/shown-circuits.js';
import { StoryNumbers } from './playback/story-numbers.js';
import { prefersReducedMotion } from './reduced-motion.js';
import { newPile } from './scene/dead-letters.js';
import { Hatches } from './scene/hatches.js';
import { StoryCapsules } from './scene/story-capsules.js';
import { storyRoutes } from './scene/story-routes.js';
import { followStory } from './sources/follow-story.js';
import { openSimulatedSource } from './sources/simulated-source.js';
import { numberFromAddress } from './tuning/address.js';
import { CALM } from './tuning/calm.js';
import { CAPSULES } from './tuning/capsules.js';
import { CAPTIONS } from './tuning/captions.js';
import { IS_DEV } from './tuning/dev.js';
import { INTRO } from './tuning/intro.js';
import { NUMBERS } from './tuning/numbers.js';
import { SELECTION } from './tuning/selection.js';
import { TUBES } from './tuning/tubes.js';
import { feedCapsule } from './ui/capsule-feed.js';
import { feedCaptions } from './ui/captions-feed.js';
import { circuitShown } from './ui/circuits-slice.js';
import { directIntro } from './ui/direct-intro.js';
import { feedNumbers } from './ui/numbers-feed.js';
import type { Stage } from './ui/page.js';
import { pauseStory } from './ui/pause-story.js';
import { SelectableScene } from './ui/selectable-scene.js';
import { chosenId } from './ui/selection-slice.js';
import { sendBehaviours } from './ui/send-behaviours.js';
import type { UiStore } from './ui/store.js';
import { StoryApp } from './ui/story-app.js';
import { storyStarted } from './ui/story-started.js';

/**
 * Puts together the scene and the story that plays in it. This file and what it
 * imports are loaded after the page, because of the size of Three.js.
 *
 * Everything is made outside React, once, so that both sides hold the same ones
 * for good: the page chooses the story, and the scene follows it.
 */
export function createStage(store: UiStore): Stage {
  const captions = new Captions(CAPTIONS.leastMs);
  // The page hears of a circuit from its lamp, so the two cannot disagree.
  const circuits = new ShownCircuits((endpointId, state) => {
    store.dispatch(circuitShown({ endpointId, state }));
    captions.circuit(endpointId, state);
  });
  const playback = new PlaybackClock();
  const hatches = new Hatches();
  const pile = newPile();
  const numbers = new StoryNumbers(NUMBERS.windowMs);
  const histories = new CapsuleHistories();
  const intro = directIntro({
    store,
    captions,
    playback,
    numbers,
    fast: INTRO.fast,
    everyMs: INTRO.everyMs,
  });
  const story = new StoryCapsules(
    Math.round(
      numberFromAddress('places', {
        fallback: CAPSULES.places,
        max: CAPSULES.places,
      }),
    ),
    storyRoutes({
      handle: TUBES.handle,
      speed: CAPSULES.speed,
      pull: CAPSULES.suction,
      kick: CAPSULES.kick,
      lineGap: CAPSULES.lineGap,
    }),
    {
      hatch: (endpointId, hit, seconds) =>
        hatches.hit(endpointId, hit, seconds),
      circuit: (endpointId, state) => circuits.show(endpointId, state),
      bin: (seconds) => pile.drop(seconds),
    },
    {
      begin: (key, leg) => {
        numbers.begin(key, leg);
        captions.begin(key, leg);
        intro.begin(key, leg);
      },
      reached: (key, event) => histories.reached(key, event),
      end: (key) => {
        numbers.end(key);
        histories.end(key);
      },
    },
  );
  story.hide(intro.hides);
  store.subscribe(() => {
    story.chosen = chosenId(store.getState().selection, 'capsule');
  });
  feedCaptions({ store, captions, everyMs: CAPTIONS.everyMs });
  feedNumbers({
    store,
    numbers,
    playback,
    everyMs: NUMBERS.refreshMs,
  });
  feedCapsule({ store, histories, playback, everyMs: SELECTION.refreshMs });
  const openStory = [
    circuits,
    playback,
    story,
    hatches,
    pile,
    numbers,
    captions,
    histories,
    { reset: () => store.dispatch(storyStarted()) },
  ].reduce(
    followStory,
    sendBehaviours(
      pauseStory(intro.open(openSimulatedSource), { store, playback }),
      store,
    ),
  );

  const startSpeed = prefersReducedMotion() ? CALM.speed : 1;
  return {
    Scene: () => (
      <SelectableScene
        circuits={circuits}
        playback={playback}
        story={story}
        hatches={hatches}
        pile={pile}
      />
    ),
    Story: () => (
      <StoryApp openStory={openStory} startSpeed={startSpeed} isDev={IS_DEV} />
    ),
  };
}
