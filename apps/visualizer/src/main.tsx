import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { numberFromAddress } from './tuning/address.js';
import { canDraw } from './ui/can-draw.js';
import { Page, type Stage } from './ui/page.js';
import { createStore } from './ui/store.js';

const container = document.getElementById('root');
if (container === null) {
  throw new Error('index.html has no #root element');
}

const store = createStore({
  // `?intro=0` leaves it out, for measurements.
  intro: numberFromAddress('intro', { fallback: 1, max: 1 }) > 0,
  canDraw: canDraw(),
});

let stage: Promise<Stage> | undefined;
const loadStage = () =>
  (stage ??= import('./stage.js').then(({ createStage }) =>
    createStage(store),
  ));

createRoot(container).render(
  <StrictMode>
    <Page
      store={store}
      loadStage={loadStage}
      // Afresh from the start: also what could not be loaded, or was lost.
      onRetry={() => window.location.reload()}
    />
  </StrictMode>,
);
