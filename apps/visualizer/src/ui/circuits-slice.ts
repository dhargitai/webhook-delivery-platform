import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { CircuitState } from '../contract/viz-event.js';
import { storyStarted } from './story-started.js';

/** By endpoint id. One that never changed is missing, and closed. */
type Circuits = Record<string, CircuitState>;

const initialState: Circuits = {};

/** The circuits as the lamps show them, which is later than their events. */
export const circuitsSlice = createSlice({
  name: 'circuits',
  initialState,
  reducers: {
    circuitShown(
      circuits,
      {
        payload: { endpointId, state },
      }: PayloadAction<{ endpointId: string; state: CircuitState }>,
    ) {
      circuits[endpointId] = state;
    },
  },
  extraReducers: (builder) => {
    builder.addCase(storyStarted, () => initialState);
  },
});

export const { circuitShown } = circuitsSlice.actions;
