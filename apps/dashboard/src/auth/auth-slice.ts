import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

/** A signed-in dashboard user: the API's access token and when it expires. */
export interface Session {
  token: string;
  /** Epoch milliseconds. */
  expiresAt: number;
  /** A public demo guest, signed in from an invite link: it gets the Demo page. */
  guest?: boolean;
}

export interface AuthState {
  session: Session | null;
}

const initialState: AuthState = { session: null };

export const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    signedIn(state, action: PayloadAction<Session>) {
      state.session = action.payload;
    },
    signedOut(state) {
      state.session = null;
    },
  },
});

export const { signedIn, signedOut } = authSlice.actions;
