import { describe, expect, it } from 'vitest';
import {
  capsuleGone,
  capsuleSelected,
  elsewhereClicked,
  endpointSelected,
} from './selection-slice.js';
import { createStore } from './store.js';
import { storyStarted } from './story-started.js';

function setUp() {
  const store = createStore();
  return {
    dispatch: store.dispatch,
    chosen: () => store.getState().selection,
    isPaused: () => store.getState().isPaused,
  };
}

describe('the selection', () => {
  it('keeps a capsule when the story goes on, or nobody could follow it', () => {
    const { dispatch, chosen, isPaused } = setUp();
    dispatch(elsewhereClicked());
    expect(isPaused()).toBe(true);
    dispatch(capsuleSelected('a'));

    dispatch(elsewhereClicked());

    expect(isPaused()).toBe(false);
    expect(chosen()).toEqual({ kind: 'capsule', id: 'a' });
  });

  it('closes the details of an endpoint with a click elsewhere', () => {
    const { dispatch, chosen } = setUp();
    dispatch(endpointSelected('bakery-kitchen'));

    dispatch(elsewhereClicked());

    expect(chosen()).toBeNull();
  });

  it('is either a capsule or an endpoint', () => {
    const { dispatch, chosen } = setUp();
    dispatch(capsuleSelected('a'));
    dispatch(endpointSelected('bakery-kitchen'));

    expect(chosen()).toEqual({ kind: 'endpoint', id: 'bakery-kitchen' });
  });

  it('ends with its capsule, and not with another one', () => {
    const { dispatch, chosen } = setUp();
    dispatch(capsuleSelected('a'));

    dispatch(capsuleGone('b'));
    expect(chosen()).toEqual({ kind: 'capsule', id: 'a' });
    dispatch(capsuleGone('a'));
    expect(chosen()).toBeNull();
  });

  it('forgets a capsule of another story, which uses the same ids again', () => {
    const { dispatch, chosen } = setUp();
    dispatch(capsuleSelected('a'));

    dispatch(storyStarted());

    expect(chosen()).toBeNull();
  });
});
