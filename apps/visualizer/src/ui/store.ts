import { configureStore } from '@reduxjs/toolkit';
import { useSelector } from 'react-redux';
import { behavioursSlice } from './behaviours-slice.js';
import { captionSlice } from './caption-slice.js';
import { circuitsSlice } from './circuits-slice.js';
import { numbersSlice } from './numbers-slice.js';
import { selectionSlice } from './selection-slice.js';

/**
 * What the page around the scene shows and lets a visitor choose. Never a
 * single event or capsule: those change 60 times a second, and stay in the
 * scene.
 */
export function createStore() {
  return configureStore({
    reducer: {
      numbers: numbersSlice.reducer,
      behaviours: behavioursSlice.reducer,
      circuits: circuitsSlice.reducer,
      selection: selectionSlice.reducer,
      caption: captionSlice.reducer,
    },
  });
}

export type UiStore = ReturnType<typeof createStore>;
export type UiState = ReturnType<UiStore['getState']>;

export const useUiSelector = useSelector.withTypes<UiState>();
