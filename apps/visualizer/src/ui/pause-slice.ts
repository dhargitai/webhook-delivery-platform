import { createSlice } from '@reduxjs/toolkit';
import { storyStarted } from './story-started.js';

/** Whether the visitor stopped the story. */
export const pauseSlice = createSlice({
  name: 'isPaused',
  initialState: false,
  reducers: {
    pauseToggled: (isPaused) => !isPaused,
  },
  extraReducers: (builder) => {
    // Another story would stand still at its start, for no visible reason.
    builder.addCase(storyStarted, () => false);
  },
});

export const { pauseToggled } = pauseSlice.actions;
