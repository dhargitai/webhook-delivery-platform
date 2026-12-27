import { act, cleanup, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, describe, expect, it } from 'vitest';
import type { Caption } from '../playback/captions.js';
import { CaptionLine } from './caption-line.js';
import { captionChanged } from './caption-slice.js';
import { createStore } from './store.js';

afterEach(cleanup);

describe('CaptionLine', () => {
  it('says it with the name of the endpoint, and tells screen readers', () => {
    const store = createStore();
    render(
      <Provider store={store}>
        <CaptionLine />
      </Provider>,
    );
    // Waits for what is being read, unlike an alert.
    const line = screen.getByRole('status');
    const say = (caption: Caption) => {
      act(() => {
        store.dispatch(captionChanged(caption));
      });
      return line.textContent;
    };

    expect(line.textContent).toContain('Each capsule is a webhook');
    expect(say({ kind: 'opened', endpointId: 'bakery-accounts' })).toBe(
      'Circuit open: we stopped calling Bakery Accounts so it can recover.',
    );
    expect(say({ kind: 'dead' })).toBe(
      'After 8 failed attempts, a delivery goes to the dead letters.',
    );
  });

  it('leaves the word to the cards of the introduction', () => {
    render(
      <Provider store={createStore({ intro: true })}>
        <CaptionLine />
      </Provider>,
    );

    expect(screen.getByRole('status').textContent).toBe('');
  });
});
