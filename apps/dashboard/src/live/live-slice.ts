import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

export type LiveStatus =
  'connecting' | 'connected' | 'disconnected' | 'refused';

export interface LiveState {
  /** How the gateway connection stands; meaningful while signed in. */
  status: LiveStatus;
}

const initialState: LiveState = { status: 'connecting' };

export const liveSlice = createSlice({
  name: 'live',
  initialState,
  reducers: {
    liveStatusChanged(state, action: PayloadAction<LiveStatus>) {
      state.status = action.payload;
    },
  },
});

export const { liveStatusChanged } = liveSlice.actions;
