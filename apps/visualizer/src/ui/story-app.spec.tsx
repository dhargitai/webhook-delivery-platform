import { act, cleanup, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, describe, expect, it } from 'vitest';
import type { StoryCommand } from '../simulator/story-runner.js';
import type { OpenStory, StoryOptions } from '../sources/event-source.js';
import { introSkipped } from './intro-slice.js';
import { createStore } from './store.js';
import { StoryApp } from './story-app.js';

afterEach(cleanup);

function setUp({ isDev }: { isDev: boolean }) {
  const opened: StoryOptions[] = [];
  const sent: StoryCommand[] = [];
  let open = 0;
  const openStory: OpenStory = (options) => {
    opened.push(options);
    open++;
    return {
      subscribe: () => () => {},
      followTime: () => () => {},
      send: (command) => sent.push(command),
      close: () => open--,
    };
  };
  const store = createStore({ intro: true });
  const page = render(
    <Provider store={store}>
      <StoryApp openStory={openStory} startSpeed={0.5} isDev={isDev} />
    </Provider>,
  );
  return { store, page, opened, sent, stillOpen: () => open };
}

describe('StoryApp', () => {
  it('plays the story for a visitor, and shows nothing of how it is made', () => {
    const { page, opened, sent, stillOpen } = setUp({ isDev: false });

    expect(opened).toHaveLength(1);
    expect(sent).toEqual([{ type: 'setSpeed', speed: 0.5 }]);
    expect(page.container.textContent).toBe('');

    page.unmount();
    expect(stillOpen()).toBe(0);
  });

  it('shows the log and its controls to whoever builds it', () => {
    const { opened } = setUp({ isDev: true });

    expect(opened).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Live log' })).toBeDefined();
    expect(screen.getByRole('spinbutton', { name: /seed/i })).toBeDefined();
  });

  it.each([true, false])(
    'starts another story when the introduction is skipped (isDev: %s)',
    (isDev) => {
      const { store, opened, stillOpen } = setUp({ isDev });

      act(() => {
        store.dispatch(introSkipped());
      });

      expect(opened).toHaveLength(2);
      expect(stillOpen()).toBe(1);
    },
  );
});
