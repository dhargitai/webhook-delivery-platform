import { createSlice } from '@reduxjs/toolkit';
import { INTRO_STEPS, type IntroStep } from '../playback/intro.js';

export interface IntroState {
  /** Null once it is over, and on a page that starts without it. */
  step: IntroStep | null;
  /** A card stands there, or the scene shows what the card was about. */
  mode: 'card' | 'playing' | 'fast';
  isSkipped: boolean;
}

export const NO_INTRO: IntroState = {
  step: null,
  mode: 'card',
  isSkipped: false,
};
export const FIRST_CARD: IntroState = { ...NO_INTRO, step: 'welcome' };

const after = (step: IntroStep): IntroStep | null =>
  INTRO_STEPS[INTRO_STEPS.indexOf(step) + 1] ?? null;

/** Where the introduction is. */
export const introSlice = createSlice({
  name: 'intro',
  initialState: NO_INTRO,
  reducers: {
    /** The visitor pressed the button of the card. */
    introConfirmed(intro) {
      const { step, mode } = intro;
      if (step === null || mode !== 'card') return;
      // After the first and the last card there is nothing to show.
      if (step === 'welcome' || step === 'traffic') intro.step = after(step);
      else intro.mode = step === 'again' ? 'fast' : 'playing';
    },
    introSlowed(intro) {
      if (intro.mode === 'fast') intro.mode = 'playing';
    },
    /** What the card was about has been seen. */
    introPlayed(intro) {
      if (intro.step === null || intro.mode === 'card') return;
      intro.step = after(intro.step);
      intro.mode = 'card';
    },
    introSkipped: () => ({ ...NO_INTRO, isSkipped: true }),
    introRestarted: () => FIRST_CARD,
  },
});

export const {
  introConfirmed,
  introSlowed,
  introPlayed,
  introSkipped,
  introRestarted,
} = introSlice.actions;
