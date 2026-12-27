import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

/** The endpoint whose details are shown, by id. */
export const selectionSlice = createSlice({
  name: 'selection',
  initialState: null as string | null,
  reducers: {
    endpointSelected: (_state, action: PayloadAction<string>) => action.payload,
    selectionCleared: () => null,
  },
});

export const { endpointSelected, selectionCleared } = selectionSlice.actions;
