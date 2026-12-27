import { createSlice } from '@reduxjs/toolkit';
import { elsewhereClicked } from './selection-slice.js';
import { storyStarted } from './story-started.js';

/** Whether the visitor stopped the story. */
export const pauseSlice = createSlice({
  name: 'isPaused',
  initialState: false,
  reducers: {
    pauseToggled: (isPaused) => !isPaused,
  },
  extraReducers: (builder) => {
    // Capsules are too quick to be hit, so they have to stand still first.
    builder.addCase(elsewhereClicked, (isPaused) => !isPaused);
    // Another story would stand still at its start, for no visible reason.
    builder.addCase(storyStarted, () => false);
  },
});

export const { pauseToggled } = pauseSlice.actions;
