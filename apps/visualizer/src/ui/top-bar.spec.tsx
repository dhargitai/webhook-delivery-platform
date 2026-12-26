import { act, cleanup, render, screen } from '@testing-library/react';
import { Profiler } from 'react';
import { Provider } from 'react-redux';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NO_NUMBERS, type Numbers } from '../playback/story-numbers.js';
import { numbersRead } from './numbers-slice.js';
import { createStore } from './store.js';
import { TopBar } from './top-bar.js';

afterEach(cleanup);

const OUTAGE: Numbers = {
  deliveredPerSecond: 2.41,
  successRate: 0.61,
  latencyMs: 491,
  waiting: 40,
  dead: 49,
};

function setUp() {
  const store = createStore();
  const onRender = vi.fn();
  render(
    <Provider store={store}>
      <Profiler id="bar" onRender={onRender}>
        <TopBar />
      </Profiler>
    </Provider>,
  );
  onRender.mockClear();
  return {
    onRender,
    show: (numbers: Numbers) =>
      act(() => {
        store.dispatch(numbersRead({ all: numbers, byEndpoint: {} }));
      }),
  };
}

/** Each name with its value, as a screen reader pairs them. */
const shown = () =>
  Object.fromEntries(
    screen
      .getAllByRole('term')
      .map((term) => [term.textContent, term.nextElementSibling?.textContent]),
  );

describe('TopBar', () => {
  it('says that the traffic is simulated', () => {
    setUp();

    expect(screen.getByText('Simulated')).toBeDefined();
  });

  it('names every number, and says what the success rate is about', () => {
    const { show } = setUp();

    show(OUTAGE);

    expect(shown()).toEqual({
      Waiting: '40',
      'Dead letters': '49',
      'Delivered per second': '2.4',
      'Finished deliveries that got through': '61%',
      'Response time, all endpoints (p95)': '491 ms',
    });
  });

  it('starts with dashes for what cannot be known yet', () => {
    setUp();

    expect(shown()).toMatchObject({
      Waiting: '0',
      'Finished deliveries that got through': '–',
      'Response time, all endpoints (p95)': '–',
    });
  });

  it('renders again only for a change that can be seen', () => {
    const { show, onRender } = setUp();
    show(OUTAGE);
    expect(onRender).toHaveBeenCalled();
    onRender.mockClear();

    show({ ...OUTAGE, deliveredPerSecond: 2.42, latencyMs: 491.2 });
    expect(onRender).not.toHaveBeenCalled();

    show({ ...NO_NUMBERS });
    expect(onRender).toHaveBeenCalled();
  });
});
