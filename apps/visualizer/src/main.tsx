import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.js';
import { Scene } from './scene/scene.js';
import { openSimulatedSource } from './sources/simulated-source.js';

const container = document.getElementById('root');
if (container === null) {
  throw new Error('index.html has no #root element');
}

createRoot(container).render(
  <StrictMode>
    <Scene />
    <App openStory={openSimulatedSource} />
  </StrictMode>,
);
