import { createContext } from 'react';
import { ShownCircuits } from '../playback/shown-circuits.js';
import { LAMP } from '../tuning/lights.js';

/**
 * Lets a building find its circuit without passing it through every shape.
 * The object never changes, only what is in it, so it renders nothing again.
 * Without a provider every circuit is closed.
 */
export const CircuitsContext = createContext(new ShownCircuits(LAMP.testMs));
