import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import { storyStarted } from './story-started.js';

/** An endpoint by its id, or a capsule by its `capsuleKey`. */
export type Selection = { kind: 'endpoint' | 'capsule'; id: string } | null;

/** What the visitor chose in the scene. */
export const selectionSlice = createSlice({
  name: 'selection',
  initialState: null as Selection,
  reducers: {
    endpointSelected: (_state, { payload: id }: PayloadAction<string>) => ({
      kind: 'endpoint' as const,
      id,
    }),
    capsuleSelected: (_state, { payload: id }: PayloadAction<string>) => ({
      kind: 'capsule' as const,
      id,
    }),
    selectionCleared: () => null,
    /**
     * A click in the scene that hit nothing. It also pauses the story or lets it
     * go on, so a capsule stays chosen: nobody could follow it otherwise.
     */
    elsewhereClicked: (state) => (state?.kind === 'endpoint' ? null : state),
    /** It was delivered, or is in the bin. */
    capsuleGone: (state, { payload: id }: PayloadAction<string>) =>
      state?.kind === 'capsule' && state.id === id ? null : state,
  },
  extraReducers: (builder) => {
    // Every story uses the same ids again.
    builder.addCase(storyStarted, (state) =>
      state?.kind === 'capsule' ? null : state,
    );
  },
});

export const {
  endpointSelected,
  capsuleSelected,
  selectionCleared,
  elsewhereClicked,
  capsuleGone,
} = selectionSlice.actions;

/** The id of what is chosen, if it is of this kind. */
export function chosenId(
  selection: Selection,
  kind: NonNullable<Selection>['kind'],
): string | null {
  return selection?.kind === kind ? selection.id : null;
}
