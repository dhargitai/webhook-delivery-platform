import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { Attempt } from '../attempts/attempts-api.js';
import { signedOut } from '../auth/auth-slice.js';

export type LiveStatus =
  'connecting' | 'connected' | 'disconnected' | 'refused';

/** An attempt from the live feed, its time in epoch ms so state serializes. */
export type PendingAttempt = Omit<Attempt, 'ts'> & { ts: number };

/** Attempts kept waiting for the pill at most; the oldest go first. */
export const MAX_PENDING = 1000;

export interface LiveState {
  /** How the gateway connection stands; meaningful while signed in. */
  status: LiveStatus;
  /** Live attempts not yet shown in the log, in arrival order. */
  pending: PendingAttempt[];
  /** Whether more arrived than `MAX_PENDING` holds. */
  overflowed: boolean;
  /**
   * Whether the socket reconnected since the log was last caught up: what
   * the gateway sent while it was away is lost, so only the API has it.
   */
  gap: boolean;
}

const initialState: LiveState = {
  status: 'connecting',
  pending: [],
  overflowed: false,
  gap: false,
};

export const liveSlice = createSlice({
  name: 'live',
  initialState,
  reducers: {
    liveStatusChanged(state, action: PayloadAction<LiveStatus>) {
      state.status = action.payload;
    },
    attemptsArrived(state, action: PayloadAction<PendingAttempt[]>) {
      const known = new Set(state.pending.map((attempt) => attempt.id));
      for (const attempt of action.payload) {
        if (!known.has(attempt.id)) {
          known.add(attempt.id);
          state.pending.push(attempt);
        }
      }
      if (state.pending.length > MAX_PENDING) {
        // Batches arrive out of `ts` order, so the oldest is found by time.
        const newest = [...state.pending]
          .sort((a, b) => b.ts - a.ts)
          .slice(0, MAX_PENDING);
        const kept = new Set(newest.map((attempt) => attempt.id));
        state.pending = state.pending.filter((attempt) => kept.has(attempt.id));
        state.overflowed = true;
      }
    },
    liveGapOpened(state) {
      state.gap = true;
    },
    /** These attempts are in the log now; others stay for other filters. */
    pendingShown(state, action: PayloadAction<string[]>) {
      const shown = new Set(action.payload);
      state.pending = state.pending.filter((attempt) => !shown.has(attempt.id));
    },
    /** The log was reloaded from the API, which has everything pending. */
    liveCaughtUp(state) {
      state.pending = [];
      state.overflowed = false;
      state.gap = false;
    },
  },
  // Nothing one user's session received may show in the next one's.
  extraReducers: (builder) => {
    builder.addCase(signedOut, () => initialState);
  },
});

export const {
  liveStatusChanged,
  attemptsArrived,
  liveGapOpened,
  pendingShown,
  liveCaughtUp,
} = liveSlice.actions;
