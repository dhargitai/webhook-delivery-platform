import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import { NO_NUMBERS, type Numbers } from '../playback/story-numbers.js';
import { storyStarted } from './story-started.js';

interface NumbersState {
  /** Of all endpoints together. */
  all: Numbers;
  /** By endpoint id. One that no capsule has set off for yet is missing. */
  byEndpoint: Record<string, Numbers>;
}

const initialState: NumbersState = { all: NO_NUMBERS, byEndpoint: {} };

/** The numbers as they were last read, for the page to show. */
export const numbersSlice = createSlice({
  name: 'numbers',
  initialState,
  reducers: {
    numbersRead: (_state, action: PayloadAction<NumbersState>) =>
      action.payload,
  },
  extraReducers: (builder) => {
    // Without waiting for the next reading.
    builder.addCase(storyStarted, () => initialState);
  },
});

export const { numbersRead } = numbersSlice.actions;
