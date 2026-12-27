import type { CapsuleEvent } from '../engine/capsule-moves.js';
import type { CapsuleLeg } from '../engine/journeys.js';
import type { Captions } from '../playback/captions.js';
import { Intro, type IntroStep } from '../playback/intro.js';
import type { PlaybackClock } from '../playback/playback-clock.js';
import type { StoryNumbers } from '../playback/story-numbers.js';
import type { StoryCommand } from '../simulator/story-runner.js';
import type { OpenStory } from '../sources/event-source.js';
import { INTRO } from '../tuning/intro.js';
import { allRepaired, behaviourChosen } from './behaviours-slice.js';
import { introPlayed, introRestarted, introSlowed } from './intro-slice.js';
import type { UiStore } from './store.js';

/**
 * Carries out the introduction: the scene stands still behind each card, and
 * runs until the next one. At the end the same story goes on with the usual
 * traffic, so nothing jumps and the dead letter stays in the bin.
 */
export function directIntro({
  store,
  captions,
  playback,
  numbers,
  fast,
  everyMs,
}: {
  store: UiStore;
  captions: Captions;
  playback: PlaybackClock;
  numbers: StoryNumbers;
  /** How much faster than usual time runs while the stripes add up. */
  fast: number;
  /** How often it looks whether a step is done, in ms. */
  everyMs: number;
}) {
  let send: (command: StoryCommand) => void = () => {};
  /** What the page asks for, which has to wait until the introduction is over. */
  let pageSpeed = 1;

  const stand = () => {
    playback.isHeld = true;
    send({ type: 'setSpeed', speed: 0 });
  };
  const run = (speed: number) => {
    playback.isHeld = false;
    send({ type: 'setSpeed', speed });
  };
  /** A page that is paused still has to get through the introduction. */
  const usual = () => pageSpeed || 1;

  const intro = new Intro({
    slowDown: () => {
      run(usual());
      store.dispatch(introSlowed());
    },
    done: () => {
      stand();
      store.dispatch(introPlayed());
      if (store.getState().intro.step === 'traffic') {
        // What was broken on purpose says nothing about the traffic to come.
        numbers.measureFrom(playback.now);
      }
    },
  });

  const play = (step: IntroStep) => {
    intro.play(step);
    if (step === 'send') {
      send({
        type: 'send',
        tenantId: INTRO.sender,
        eventType: INTRO.forBoth,
      });
    }
    if (step === 'problem') {
      // First, or the message would still get through.
      store.dispatch(
        behaviourChosen({ endpointId: INTRO.troubled, behaviour: 'down' }),
      );
      send({
        type: 'send',
        tenantId: INTRO.sender,
        eventType: INTRO.forTroubled,
      });
    }
    run(step === 'again' ? usual() * fast : usual());
  };

  const finish = () => {
    intro.stop();
    store.dispatch(allRepaired());
    // They have followed the introduction, which had words of its own.
    captions.reset();
    send({ type: 'startTraffic' });
    run(pageSpeed);
  };

  let before = store.getState().intro;
  store.subscribe(() => {
    const { intro: now } = store.getState();
    if (now === before) return;
    const was = before;
    before = now;
    if (now.isSkipped) intro.stop();
    else if (now.step === null && was.step !== null) finish();
    else if (now.step !== null && was.mode === 'card' && now.mode !== 'card') {
      play(now.step);
    }
  });
  setInterval(() => intro.advance(playback.now), everyMs);

  return {
    begin: (key: string, leg: CapsuleLeg) => intro.begin(key, leg),
    hides: (event: CapsuleEvent) => intro.hides(event),
    /** Opens stories as `open` does, with the introduction first if it is on. */
    open:
      (open: OpenStory): OpenStory =>
      (options) => {
        const isOn = store.getState().intro.step !== null;
        const source = open({ ...options, isQuiet: isOn });
        send = (command) => source.send(command);
        if (isOn) {
          intro.start();
          store.dispatch(introRestarted());
          stand();
        } else {
          intro.stop();
          playback.isHeld = false;
        }
        return {
          subscribe: (listener) => source.subscribe(listener),
          followTime: (listener) => source.followTime(listener),
          close: () => source.close(),
          send: (command) => {
            if (command.type === 'setSpeed') {
              pageSpeed = command.speed;
              if (store.getState().intro.step !== null) return;
            }
            source.send(command);
          },
        };
      },
  };
}
