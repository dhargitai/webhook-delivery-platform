import { type ComponentType, lazy, Suspense, useState } from 'react';
import { Provider } from 'react-redux';
import { PALETTE } from '../tuning/palette.js';
import { FADE_IN_MS, SCENE_HEIGHT } from '../tuning/page.js';
import { Boundary } from './boundary.js';
import { CaptionLine } from './caption-line.js';
import { ChaosControls } from './chaos-controls.js';
import { EndpointPanel } from './endpoint-panel.js';
import { IntroCard } from './intro-card.js';
import { LoadingNote } from './loading-note.js';
import { SpeedSign } from './speed-sign.js';
import { StillPage } from './still-page.js';
import { type UiStore, useUiSelector } from './store.js';
import { TopBar } from './top-bar.js';
import { sceneFailed } from './view-slice.js';

/** Everything that needs Three.js, which is most of the download. */
export interface Stage {
  Scene: ComponentType;
  /** What plays in it, with the log below the page. */
  Story: ComponentType;
}

interface PageProps {
  store: UiStore;
  /** Gives the same stage however often it is asked. */
  loadStage: () => Promise<Stage>;
  onRetry: () => void;
}

/**
 * The whole page. What is around the scene comes first, and is all there is to
 * see until the rest has arrived. Should the scene fail, now or later, a picture
 * and the explanations take the place of everything.
 */
export function Page({ store, loadStage, onRetry }: PageProps) {
  return (
    <Provider store={store}>
      <Content
        loadStage={loadStage}
        onRetry={onRetry}
        onError={() => store.dispatch(sceneFailed())}
      />
    </Provider>
  );
}

function Content({
  loadStage,
  onRetry,
  onError,
}: Omit<PageProps, 'store'> & { onError: () => void }) {
  const view = useUiSelector((state) => state.view);
  const isReady = view === 'ready';
  // React asks for them when they are first shown, so not at all without WebGL.
  const [{ Scene, Story }] = useState(() => ({
    Scene: lazy(async () => ({ default: (await loadStage()).Scene })),
    Story: lazy(async () => ({ default: (await loadStage()).Story })),
  }));
  if (!isReady && view !== 'loading') return <StillPage onRetry={onRetry} />;

  return (
    <Boundary onError={onError}>
      <TopBar />
      <div
        style={{
          position: 'relative',
          // Before it is there too, so that nothing moves when it comes.
          height: SCENE_HEIGHT,
          background: PALETTE.night,
        }}
      >
        <div
          style={{
            height: '100%',
            opacity: isReady ? 1 : 0,
            transition: `opacity ${FADE_IN_MS}ms`,
          }}
        >
          <Suspense fallback={null}>
            <Scene />
          </Suspense>
        </div>
        {isReady ? <OverScene /> : <LoadingNote />}
      </div>
      <CaptionLine />
      <ChaosControls />
      <Suspense fallback={null}>
        <Story />
      </Suspense>
    </Boundary>
  );
}

/** What lies over the scene, once there is something to see under it. */
function OverScene() {
  return (
    <>
      <SpeedSign />
      <EndpointPanel />
      <IntroCard />
    </>
  );
}
