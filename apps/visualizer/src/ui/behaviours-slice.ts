import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { EndpointBehaviour } from '../simulator/behaviour.js';
import { WORLD } from '../simulator/world.js';
import { CHAOS } from '../tuning/chaos.js';
import { introRestarted, introSkipped } from './intro-slice.js';

/** By endpoint id, all of them. */
export type Behaviours = Record<string, EndpointBehaviour>;

export const ALL_HEALTHY: Behaviours = Object.fromEntries(
  WORLD.tenants.flatMap(({ endpoints }) =>
    endpoints.map(({ id }) => [id, 'healthy'] as const),
  ),
);

/**
 * How the visitor wants each endpoint to behave. This is the only place that
 * knows: the buttons show it, and the story is told of it. It outlives a story,
 * so what is broken stays broken in the next one.
 */
export const behavioursSlice = createSlice({
  name: 'behaviours',
  initialState: ALL_HEALTHY,
  reducers: {
    behaviourChosen(
      behaviours,
      {
        payload: { endpointId, behaviour },
      }: PayloadAction<{ endpointId: string; behaviour: EndpointBehaviour }>,
    ) {
      behaviours[endpointId] = behaviour;
    },
    somethingBroken(behaviours) {
      behaviours[CHAOS.breaks] = 'down';
    },
    allRepaired: () => ALL_HEALTHY,
  },
  extraReducers: (builder) => {
    // Whatever the introduction broke.
    builder
      .addCase(introRestarted, () => ALL_HEALTHY)
      .addCase(introSkipped, () => ALL_HEALTHY);
  },
});

export const { behaviourChosen, somethingBroken, allRepaired } =
  behavioursSlice.actions;
