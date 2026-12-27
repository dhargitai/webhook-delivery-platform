import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, describe, expect, it } from 'vitest';
import { IntroCard } from './intro-card.js';
import { introPlayed } from './intro-slice.js';
import { createStore } from './store.js';

afterEach(cleanup);

function setUp({ intro = true } = {}) {
  const store = createStore({ intro });
  render(
    <Provider store={store}>
      <IntroCard />
    </Provider>,
  );
  return {
    store,
    press: (name: string) =>
      fireEvent.click(screen.getByRole('button', { name })),
    /** What the step had to show has been seen. */
    played: () =>
      act(() => {
        store.dispatch(introPlayed());
      }),
  };
}

const card = () => screen.queryByRole('dialog');

describe('IntroCard', () => {
  it('leads through all cards, and is gone while something is shown', () => {
    const { press, played } = setUp();
    expect(card()?.textContent).toContain('post office');
    expect(card()?.textContent).toContain('1 of 6');

    press('Next');
    expect(card()?.textContent).toContain('2 of 6');
    for (const [button, next] of [
      ['Send it', 'can’t take a message'],
      ['Show me', 'don’t show'],
      ['Fast forward', 'After 8 failed attempts'],
      ['Next', 'simulated traffic'],
    ] as const) {
      press(button);
      expect(card()).toBeNull();
      played();
      expect(card()?.textContent).toContain(next);
    }

    press('Start');
    expect(card()).toBeNull();
  });

  it('keeps its place at the side until the end, or the scene would jump', () => {
    // What the rule for a phone held sideways in page.css looks for.
    const place = () => document.querySelector('.beside-scene');
    const { press } = setUp();
    press('Next');
    press('Send it');
    expect(card()).toBeNull();
    expect(place()).not.toBeNull();

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(place()).toBeNull();
  });

  it('can be skipped, with its button or with Escape', () => {
    const first = setUp();
    first.press('Skip intro');
    expect(card()).toBeNull();
    expect(first.store.getState().intro.isSkipped).toBe(true);
    cleanup();

    const second = setUp();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(card()).toBeNull();
    expect(second.store.getState().intro.isSkipped).toBe(true);
  });

  it('can be left with Escape between two cards, too', () => {
    const { store, press } = setUp();
    press('Next');
    press('Send it');
    expect(card()).toBeNull();

    fireEvent.keyDown(document.body, { key: 'Escape' });

    expect(store.getState().intro.isSkipped).toBe(true);
  });

  it('leaves Escape alone once it is over', () => {
    const { store } = setUp({ intro: false });

    fireEvent.keyDown(document.body, { key: 'Escape' });

    expect(store.getState().intro.isSkipped).toBe(false);
  });

  it('takes the focus with each card, for whoever has no mouse', () => {
    const { press, played } = setUp();
    expect(document.activeElement).toBe(card());

    press('Next');
    press('Send it');
    played();

    expect(document.activeElement).toBe(card());
  });

  it('is not there without an introduction', () => {
    setUp({ intro: false });

    expect(card()).toBeNull();
  });
});
