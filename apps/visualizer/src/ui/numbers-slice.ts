import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import { NO_NUMBERS, type Numbers } from '../playback/story-numbers.js';

/** The numbers as they were last read, for the page to show. */
export const numbersSlice = createSlice({
  name: 'numbers',
  initialState: NO_NUMBERS,
  reducers: {
    numbersRead: (_state, action: PayloadAction<Numbers>) => action.payload,
  },
});

export const { numbersRead } = numbersSlice.actions;
