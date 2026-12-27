import { type ComponentType, lazy, Suspense, useState } from 'react';
import { Provider } from 'react-redux';
import '../page.css';
import { PALETTE } from '../tuning/palette.js';
import { FADE_IN_MS } from '../tuning/page.js';
import { Boundary } from './boundary.js';
import { CapsulePanel } from './capsule-panel.js';
import { CaptionLine } from './caption-line.js';
import { ChaosControls } from './chaos-controls.js';
import { EndpointPanel } from './endpoint-panel.js';
import { IntroCard } from './intro-card.js';
import { LoadingNote } from './loading-note.js';
import { PageFooter } from './page-footer.js';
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
      <div style={{ position: 'relative', background: PALETTE.night }}>
        {/* Before the scene is there too, so that nothing moves when it comes. */}
        <div className="scene-box">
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
          {!isReady && <LoadingNote />}
        </div>
        {isReady && <WithScene />}
      </div>
      <CaptionLine />
      <ChaosControls />
      <PageFooter />
      <Suspense fallback={null}>
        <Story />
      </Suspense>
    </Boundary>
  );
}

/** What belongs to the scene, once there is something to see in it. */
function WithScene() {
  return (
    <>
      <SpeedSign />
      <EndpointPanel />
      <CapsulePanel />
      <IntroCard />
    </>
  );
}
