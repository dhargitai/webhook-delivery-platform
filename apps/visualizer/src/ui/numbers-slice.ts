import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import { NO_NUMBERS, type Numbers } from '../playback/story-numbers.js';
import { storyStarted } from './story-started.js';

/** The numbers as they were last read, for the page to show. */
export const numbersSlice = createSlice({
  name: 'numbers',
  initialState: NO_NUMBERS,
  reducers: {
    numbersRead: (_state, action: PayloadAction<Numbers>) => action.payload,
  },
  extraReducers: (builder) => {
    // Without waiting for the next reading.
    builder.addCase(storyStarted, () => NO_NUMBERS);
  },
});

export const { numbersRead } = numbersSlice.actions;
