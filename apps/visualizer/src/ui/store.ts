import { configureStore } from '@reduxjs/toolkit';
import { useSelector } from 'react-redux';
import { behavioursSlice } from './behaviours-slice.js';
import { captionSlice } from './caption-slice.js';
import { circuitsSlice } from './circuits-slice.js';
import { FIRST_CARD, introSlice, NO_INTRO } from './intro-slice.js';
import { numbersSlice } from './numbers-slice.js';
import { selectionSlice } from './selection-slice.js';

/**
 * What the page around the scene shows and lets a visitor choose. Never a
 * single event or capsule: those change 60 times a second, and stay in the
 * scene.
 */
export function createStore({
  intro = false,
}: {
  /** Whether the page starts with the introduction. */
  intro?: boolean;
} = {}) {
  return configureStore({
    preloadedState: { intro: intro ? FIRST_CARD : NO_INTRO },
    reducer: {
      numbers: numbersSlice.reducer,
      behaviours: behavioursSlice.reducer,
      circuits: circuitsSlice.reducer,
      selection: selectionSlice.reducer,
      caption: captionSlice.reducer,
      intro: introSlice.reducer,
    },
  });
}

export type UiStore = ReturnType<typeof createStore>;
export type UiState = ReturnType<UiStore['getState']>;

export const useUiSelector = useSelector.withTypes<UiState>();
