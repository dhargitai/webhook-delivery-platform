import { LAYOUT } from '../tuning/layout.js';
import { TUBES } from '../tuning/tubes.js';
import { tubesOf } from './tubes.js';

/** The tubes of our layout. */
export const TUBE_LIST = tubesOf(LAYOUT);

/** One control for the tubes and the capsules, which follow the same path. */
export const HANDLE_CONTROL = {
  handle: { value: TUBES.handle, min: 0, max: 1.5, step: 0.05 },
};
