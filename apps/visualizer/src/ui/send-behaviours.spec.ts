import { describe, expect, it } from 'vitest';
import type { StoryCommand } from '../simulator/story-runner.js';
import type { OpenStory } from '../sources/event-source.js';
import {
  behaviourChosen,
  somethingBroken,
  allRepaired,
} from './behaviours-slice.js';
import { sendBehaviours } from './send-behaviours.js';
import { createStore } from './store.js';

/** A source that remembers what it was told, all its stories together. */
function setUp() {
  const sent: StoryCommand[] = [];
  const open: OpenStory = () => ({
    subscribe: () => () => {},
    followTime: () => () => {},
    send: (command) => sent.push(command),
    close: () => {},
  });
  const store = createStore();
  return {
    store,
    openStory: sendBehaviours(open, store),
    /** What was sent since the last time this was asked. */
    news: () =>
      sent
        .splice(0)
        .map((command) =>
          command.type === 'setEndpointBehaviour'
            ? `${command.endpointId} ${command.behaviour}`
            : command.type,
        ),
  };
}

const STORY = { seed: 1, timeScale: 1 };

describe('sendBehaviours', () => {
  it('tells the story what is broken and what is repaired, and only that', () => {
    const { store, openStory, news } = setUp();
    openStory(STORY);
    expect(news()).toEqual([]);

    store.dispatch(somethingBroken());
    expect(news()).toEqual(['bakery-accounts down']);

    store.dispatch(
      behaviourChosen({ endpointId: 'clinic-calendar', behaviour: 'slow' }),
    );
    expect(news()).toEqual(['clinic-calendar slow']);

    store.dispatch(allRepaired());
    expect(news().sort()).toEqual([
      'bakery-accounts healthy',
      'clinic-calendar healthy',
    ]);
  });

  it('breaks the same in the next story', () => {
    const { store, openStory, news } = setUp();
    openStory(STORY).close();
    store.dispatch(somethingBroken());
    expect(news()).toEqual([]);

    openStory({ ...STORY, seed: 2 });

    expect(news()).toEqual(['bakery-accounts down']);
  });

  it('leaves a story alone that is over', () => {
    const { store, openStory, news } = setUp();
    openStory(STORY).close();
    openStory(STORY);

    store.dispatch(somethingBroken());

    expect(news()).toHaveLength(1);
  });
});
