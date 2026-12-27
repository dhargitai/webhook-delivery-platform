import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Page, type Stage } from './page.js';
import { createStore } from './store.js';
import { sceneFailed, sceneReady } from './view-slice.js';

afterEach(cleanup);

const STAGE: Stage = {
  Scene: () => <p>the scene</p>,
  Story: () => <p>the story</p>,
};

async function setUp({
  canDraw = true,
  loadStage = () => Promise.resolve(STAGE),
}: { canDraw?: boolean; loadStage?: () => Promise<Stage> } = {}) {
  const store = createStore({ intro: true, canDraw });
  const onRetry = vi.fn();
  const load = vi.fn(loadStage);
  // Lets what is loaded arrive.
  await act(async () => {
    render(<Page store={store} loadStage={load} onRetry={onRetry} />);
    await Promise.resolve();
  });
  const dispatch = (action: Parameters<typeof store.dispatch>[0]) =>
    act(() => {
      store.dispatch(action);
    });
  return { store, load, onRetry, dispatch };
}

const card = () => screen.queryByRole('dialog');
const picture = () => screen.queryByRole('img');

/** Who made it, and where the code is, whether or not there is a scene. */
function expectFooter() {
  expect(screen.getByText(/Built by David Hargitai/)).toBeDefined();
  const link = screen.getByRole('link', { name: 'Code on GitHub' });
  expect(link.getAttribute('href')).toBe(
    'https://github.com/dhargitai/webhook-delivery-platform',
  );
}

/** What stands in for the scene: all there is to know, without a single click. */
function expectStillPage() {
  expect(picture()).not.toBeNull();
  expect(screen.getByText(/like a post office/)).toBeDefined();
  expect(screen.getByText(/After 8 failed attempts/)).toBeDefined();
  expectFooter();
  expect(card()).toBeNull();
  // Nothing that has nothing to show or to do.
  expect(screen.queryByText('Waiting')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Break something' })).toBeNull();
}

describe('Page', () => {
  it('shows the page around the scene while that is still loading', async () => {
    await setUp({ loadStage: () => new Promise<Stage>(() => {}) });

    expect(
      screen.getByRole('heading', { name: 'Webhook Visualizer' }),
    ).toBeDefined();
    expect(screen.getByText('Simulated')).toBeDefined();
    // Nobody should take these for the platform's real waits.
    expect(screen.getByText(/time is compressed/)).toBeDefined();
    expect(
      screen.getByRole('button', { name: 'Break something' }),
    ).toBeDefined();
    expect(screen.getByText('Loading the scene')).toBeDefined();
    expectFooter();
    expect(card()).toBeNull();
  });

  it('begins the introduction when there is something to see', async () => {
    const { dispatch } = await setUp();
    expect(screen.getByText('the scene')).toBeDefined();
    expect(screen.getByText('the story')).toBeDefined();
    expect(card()).toBeNull();

    dispatch(sceneReady());

    expect(card()).not.toBeNull();
    expect(screen.queryByText('Loading the scene')).toBeNull();
    expect(picture()).toBeNull();
  });

  it('explains it with a picture where nothing can be drawn, and loads no scene', async () => {
    const { load } = await setUp({ canDraw: false });

    expectStillPage();
    expect(screen.getByText(/needs WebGL/)).toBeDefined();
    expect(load).not.toHaveBeenCalled();
  });

  describe('when something breaks', () => {
    // React reports what a boundary catches, which is what these are about.
    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
    });
    afterEach(() => vi.restoreAllMocks());

    it('survives a scene that throws', async () => {
      await setUp({
        loadStage: () =>
          Promise.resolve({
            ...STAGE,
            Scene: () => {
              throw new Error('no context');
            },
          }),
      });

      expectStillPage();
    });

    it('survives a scene that cannot be loaded', async () => {
      await setUp({
        loadStage: () => Promise.reject(new Error('offline')),
      });

      expectStillPage();
    });

    it('shows the picture when the scene is lost later, and can try again', async () => {
      const { dispatch, onRetry } = await setUp();
      dispatch(sceneReady());

      dispatch(sceneFailed());

      expectStillPage();
      expect(screen.queryByText('the story')).toBeNull();
      expect(onRetry).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(onRetry).toHaveBeenCalledOnce();
    });
  });
});
