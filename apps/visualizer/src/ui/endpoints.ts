import { labelsOf } from '../scene/labels.js';
import { WORLD } from '../simulator/world.js';
import { LAYOUT } from '../tuning/layout.js';

/** All endpoints, named as in the scene. */
export const ENDPOINTS = labelsOf(LAYOUT, WORLD)
  .filter(({ side }) => side === 'receiver')
  .map(({ id, tenant, name }) => ({ id, name: `${tenant} ${name}` }));
