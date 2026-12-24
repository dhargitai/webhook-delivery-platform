import { useFrame } from '@react-three/fiber';
import { createContext, useContext } from 'react';
import { PlaybackClock } from '../playback/playback-clock.js';

/**
 * The time that everything in the tubes goes by. The object never changes, only
 * the time in it, so it renders nothing again. Without a provider it is 0.
 */
export const PlaybackContext = createContext(new PlaybackClock());

/** Moves the clock on with every frame. There must be one of these. */
export function PlaybackDriver() {
  const clock = useContext(PlaybackContext);
  // Frame callbacks run in the order of this number, and the usual one is 0. So
  // the clock is right before anything reads it, and all read the same time.
  useFrame((_, seconds) => clock.advance(seconds * 1_000), -1);
  return null;
}
