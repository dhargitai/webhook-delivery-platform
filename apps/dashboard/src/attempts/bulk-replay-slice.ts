import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import { signedOut } from '../auth/auth-slice.js';

/**
 * Replays one bulk run sends at most. A replay is not idempotent and spends
 * the tenant's ingest budget, so one click must not flood the receivers.
 */
export const MAX_BULK_REPLAYS = 500;

/** What a bulk replay takes from the log: every status, so a delivery's latest attempt is seen. */
export interface BulkReplayScope {
  endpointId?: string | undefined;
  eventId?: string | undefined;
}

export type BulkReplayPhase =
  'idle' | 'running' | 'done' | 'cancelled' | 'failed';

export interface BulkReplayState {
  phase: BulkReplayPhase;
  /** Replays the API accepted in this run. */
  replayed: number;
  /** Whether the run stopped at `MAX_BULK_REPLAYS` with the log not yet walked to its end. */
  capped: boolean;
  /** Why a failed run stopped. */
  error: string | null;
}

const initialState: BulkReplayState = {
  phase: 'idle',
  replayed: 0,
  capped: false,
  error: null,
};

export const bulkReplaySlice = createSlice({
  name: 'bulkReplay',
  initialState,
  reducers: {
    // A request while a run goes on is the saga's to ignore; the state stays.
    bulkReplayRequested(state, _action: PayloadAction<BulkReplayScope>) {
      if (state.phase !== 'running') {
        return { ...initialState, phase: 'running' };
      }
      return state;
    },
    bulkReplayProgressed(state) {
      state.replayed += 1;
    },
    bulkReplayFinished(state, action: PayloadAction<{ capped: boolean }>) {
      state.phase = 'done';
      state.capped = action.payload.capped;
    },
    bulkReplayCancelled(state) {
      if (state.phase === 'running') state.phase = 'cancelled';
    },
    bulkReplayFailed(state, action: PayloadAction<string>) {
      state.phase = 'failed';
      state.error = action.payload;
    },
    /** The user has read how the run ended. */
    bulkReplayDismissed() {
      return initialState;
    },
  },
  extraReducers: (builder) => {
    builder.addCase(signedOut, () => initialState);
  },
});

export const {
  bulkReplayRequested,
  bulkReplayProgressed,
  bulkReplayFinished,
  bulkReplayCancelled,
  bulkReplayFailed,
  bulkReplayDismissed,
} = bulkReplaySlice.actions;
