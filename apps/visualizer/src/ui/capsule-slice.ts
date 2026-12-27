import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { CapsuleHistory } from '../playback/capsule-histories.js';

/** What the page shows of the chosen capsule. */
export interface CapsuleDetails {
  history: CapsuleHistory;
  /** How much longer it waits, in tenths of a second. */
  tenthsLeft: number;
}

/** The chosen capsule, as the scene shows it. Null if there is none. */
export const capsuleSlice = createSlice({
  name: 'capsule',
  initialState: null as CapsuleDetails | null,
  reducers: {
    capsuleRead: (_state, action: PayloadAction<CapsuleDetails | null>) =>
      action.payload,
  },
});

export const { capsuleRead } = capsuleSlice.actions;
