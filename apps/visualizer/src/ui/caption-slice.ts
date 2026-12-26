import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import { type Caption, FIRST_CAPTION } from '../playback/captions.js';
import { storyStarted } from './story-started.js';

/** The caption that is shown. */
export const captionSlice = createSlice({
  name: 'caption',
  initialState: FIRST_CAPTION,
  reducers: {
    captionChanged: (_state, action: PayloadAction<Caption>) => action.payload,
  },
  extraReducers: (builder) => {
    builder.addCase(storyStarted, () => FIRST_CAPTION);
  },
});

export const { captionChanged } = captionSlice.actions;
