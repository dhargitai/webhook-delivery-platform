import { act, cleanup, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, describe, expect, it } from 'vitest';
import { introConfirmed, introPlayed, introSlowed } from './intro-slice.js';
import { pauseToggled } from './pause-slice.js';
import { SpeedSign } from './speed-sign.js';
import { createStore } from './store.js';

afterEach(cleanup);

describe('SpeedSign', () => {
  it('is there only while time runs faster', () => {
    const store = createStore({ intro: true });
    render(
      <Provider store={store}>
        <SpeedSign />
      </Provider>,
    );
    const sign = () => screen.queryByText('Fast forward');
    // Up to the card about the attempts that are not shown.
    act(() => {
      store.dispatch(introConfirmed());
      store.dispatch(introConfirmed());
      store.dispatch(introPlayed());
      store.dispatch(introConfirmed());
      store.dispatch(introPlayed());
    });
    expect(sign()).toBeNull();

    act(() => {
      store.dispatch(introConfirmed());
    });
    expect(sign()).not.toBeNull();

    act(() => {
      store.dispatch(introSlowed());
    });
    expect(sign()).toBeNull();
  });

  it('says that the story is paused, for as long as it is', () => {
    const store = createStore();
    render(
      <Provider store={store}>
        <SpeedSign />
      </Provider>,
    );
    const sign = () => screen.queryByText('Paused');
    expect(sign()).toBeNull();

    act(() => {
      store.dispatch(pauseToggled());
    });
    expect(sign()).not.toBeNull();

    act(() => {
      store.dispatch(pauseToggled());
    });
    expect(sign()).toBeNull();
  });
});
