import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { App } from './app.js';
import { Captions } from './playback/captions.js';
import { PlaybackClock } from './playback/playback-clock.js';
import { ShownCircuits } from './playback/shown-circuits.js';
import { StoryNumbers } from './playback/story-numbers.js';
import { newPile } from './scene/dead-letters.js';
import { Hatches } from './scene/hatches.js';
import { prefersReducedMotion } from './reduced-motion.js';
import { StoryCapsules } from './scene/story-capsules.js';
import { storyRoutes } from './scene/story-routes.js';
import { followStory } from './sources/follow-story.js';
import { openSimulatedSource } from './sources/simulated-source.js';
import { numberFromAddress } from './tuning/address.js';
import { CALM } from './tuning/calm.js';
import { CAPSULES } from './tuning/capsules.js';
import { CAPTIONS } from './tuning/captions.js';
import { NUMBERS } from './tuning/numbers.js';
import { TUBES } from './tuning/tubes.js';
import { CaptionLine } from './ui/caption-line.js';
import { feedCaptions } from './ui/captions-feed.js';
import { ChaosControls } from './ui/chaos-controls.js';
import { circuitShown } from './ui/circuits-slice.js';
import { feedNumbers } from './ui/numbers-feed.js';
import { SelectableScene } from './ui/selectable-scene.js';
import { sendBehaviours } from './ui/send-behaviours.js';
import { createStore } from './ui/store.js';
import { storyStarted } from './ui/story-started.js';
import { TopBar } from './ui/top-bar.js';

const container = document.getElementById('root');
if (container === null) {
  throw new Error('index.html has no #root element');
}

// Outside React, so both sides below hold the same one for good: the page
// chooses the story, and the scene follows it.
const store = createStore();
// The page hears of a circuit from its lamp, so the two cannot disagree.
const captions = new Captions(CAPTIONS.leastMs);
const circuits = new ShownCircuits((endpointId, state) => {
  store.dispatch(circuitShown({ endpointId, state }));
  captions.circuit(endpointId, state);
});
const playback = new PlaybackClock();
const hatches = new Hatches();
const pile = newPile();
const numbers = new StoryNumbers(NUMBERS.windowMs);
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
    hatch: (endpointId, hit, seconds) => hatches.hit(endpointId, hit, seconds),
    circuit: (endpointId, state) => circuits.show(endpointId, state),
    bin: (seconds) => pile.drop(seconds),
  },
  {
    begin: (key, leg) => {
      numbers.begin(key, leg);
      captions.begin(key, leg);
    },
    end: (key) => numbers.end(key),
  },
);
feedCaptions({ store, captions, everyMs: CAPTIONS.everyMs });
feedNumbers({
  store,
  numbers,
  playback,
  everyMs: NUMBERS.refreshMs,
});
const openStory = [
  circuits,
  playback,
  story,
  hatches,
  pile,
  numbers,
  captions,
  { reset: () => store.dispatch(storyStarted()) },
].reduce(followStory, sendBehaviours(openSimulatedSource, store));

createRoot(container).render(
  <StrictMode>
    <Provider store={store}>
      <TopBar />
      <SelectableScene
        circuits={circuits}
        playback={playback}
        story={story}
        hatches={hatches}
        pile={pile}
      />
      <CaptionLine />
      <ChaosControls />
      <App
        openStory={openStory}
        startSpeed={prefersReducedMotion() ? CALM.speed : 1}
      />
    </Provider>
  </StrictMode>,
);
