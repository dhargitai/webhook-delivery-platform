import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.js';
import { PlaybackClock } from './playback/playback-clock.js';
import { ShownCircuits } from './playback/shown-circuits.js';
import { Scene } from './scene/scene.js';
import { followStory } from './sources/follow-story.js';
import { openSimulatedSource } from './sources/simulated-source.js';
import { LAMP } from './tuning/lights.js';

const container = document.getElementById('root');
if (container === null) {
  throw new Error('index.html has no #root element');
}

// Outside React, so both sides below hold the same one for good: the page
// chooses the story, and the scene follows it.
const circuits = new ShownCircuits(LAMP.testMs);
const playback = new PlaybackClock();
const openStory = followStory(
  followStory(openSimulatedSource, circuits),
  playback,
);

createRoot(container).render(
  <StrictMode>
    <Scene circuits={circuits} playback={playback} />
    <App openStory={openStory} />
  </StrictMode>,
);
