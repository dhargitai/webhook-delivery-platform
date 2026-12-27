import { numberFromAddress } from './address.js';

/**
 * Whether to show what helps to build the scene: the tweak panel, the grid and
 * the markers, the frame rate, and the log with its controls. `?dev=1` does.
 */
export const IS_DEV = numberFromAddress('dev', { fallback: 0, max: 1 }) > 0;
