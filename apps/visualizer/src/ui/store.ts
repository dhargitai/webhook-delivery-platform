import { configureStore } from '@reduxjs/toolkit';
import { useSelector } from 'react-redux';
import { behavioursSlice } from './behaviours-slice.js';
import { capsuleSlice } from './capsule-slice.js';
import { captionSlice } from './caption-slice.js';
import { circuitsSlice } from './circuits-slice.js';
import { FIRST_CARD, introSlice, NO_INTRO } from './intro-slice.js';
import { numbersSlice } from './numbers-slice.js';
import { pauseSlice } from './pause-slice.js';
import { selectionSlice } from './selection-slice.js';
import { type View, viewSlice } from './view-slice.js';

/**
 * What the page around the scene shows and lets a visitor choose. Never an event
 * or a capsule, but for the chosen one: those change 60 times a second, and stay
 * in the scene.
 */
export function createStore({
  intro = false,
  canDraw = true,
}: {
  /** Whether the page starts with the introduction. */
  intro?: boolean;
  /** Whether the browser can draw the scene at all. */
  canDraw?: boolean;
} = {}) {
  const view: View = canDraw ? 'loading' : 'cannotDraw';
  return configureStore({
    preloadedState: { intro: intro ? FIRST_CARD : NO_INTRO, view },
    reducer: {
      numbers: numbersSlice.reducer,
      behaviours: behavioursSlice.reducer,
      circuits: circuitsSlice.reducer,
      selection: selectionSlice.reducer,
      capsule: capsuleSlice.reducer,
      caption: captionSlice.reducer,
      intro: introSlice.reducer,
      view: viewSlice.reducer,
      isPaused: pauseSlice.reducer,
    },
  });
}

export type UiStore = ReturnType<typeof createStore>;
export type UiState = ReturnType<UiStore['getState']>;

export const useUiSelector = useSelector.withTypes<UiState>();
