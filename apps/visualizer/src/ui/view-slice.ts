import { createSlice } from '@reduxjs/toolkit';

/**
 * - `loading`: the scene is on its way.
 * - `ready`: it has been drawn.
 * - `cannotDraw`: the browser has no WebGL.
 * - `failed`: it could not be loaded, it crashed, or the browser took WebGL away.
 */
export type View = 'loading' | 'ready' | 'cannotDraw' | 'failed';

/** Whether there is a scene to look at. */
export const viewSlice = createSlice({
  name: 'view',
  initialState: 'loading' as View,
  reducers: {
    // Too late if it has failed in the meantime.
    sceneReady: (view) => (view === 'loading' ? 'ready' : view),
    sceneFailed: () => 'failed' as const,
  },
});

export const { sceneReady, sceneFailed } = viewSlice.actions;
