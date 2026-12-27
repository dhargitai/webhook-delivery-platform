import { labelsOf } from '../scene/labels.js';
import { WORLD } from '../simulator/world.js';
import { LAYOUT } from '../tuning/layout.js';

const LABELS = labelsOf(LAYOUT, WORLD);

/** All tenants, named as in the scene. */
export const SENDERS = LABELS.filter(({ side }) => side === 'sender').map(
  ({ id, name }) => ({ id, name }),
);

/** All endpoints, named as in the scene. */
export const ENDPOINTS = LABELS.filter(({ side }) => side === 'receiver').map(
  ({ id, tenant, name }) => ({ id, name: `${tenant} ${name}` }),
);
