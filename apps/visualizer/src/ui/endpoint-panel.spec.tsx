import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, describe, expect, it } from 'vitest';
import { NO_NUMBERS } from '../playback/story-numbers.js';
import { behaviourChosen } from './behaviours-slice.js';
import { ChaosControls } from './chaos-controls.js';
import { circuitShown } from './circuits-slice.js';
import { EndpointPanel } from './endpoint-panel.js';
import { numbersRead } from './numbers-slice.js';
import { endpointSelected, selectionCleared } from './selection-slice.js';
import { createStore, type UiStore } from './store.js';

afterEach(cleanup);

function setUp() {
  const store = createStore();
  render(
    <Provider store={store}>
      <EndpointPanel />
      <ChaosControls />
    </Provider>,
  );
  return {
    dispatch: (action: Parameters<UiStore['dispatch']>[0]) =>
      act(() => {
        store.dispatch(action);
      }),
  };
}

const panel = () => screen.queryByRole('complementary');
const inPanel = () => within(screen.getByRole('complementary'));

describe('EndpointPanel', () => {
  it('is not there until an endpoint is chosen, and then follows the choice', () => {
    const { dispatch } = setUp();
    expect(panel()).toBeNull();

    dispatch(endpointSelected('bakery-accounts'));
    expect(inPanel().getByRole('heading').textContent).toBe('Bakery Accounts');

    dispatch(endpointSelected('clinic-calendar'));
    expect(inPanel().getByRole('heading').textContent).toBe('Clinic Calendar');
  });

  it('shows the numbers of its own endpoint, not those of all', () => {
    const { dispatch } = setUp();
    dispatch(endpointSelected('bakery-accounts'));
    dispatch(
      numbersRead({
        all: { ...NO_NUMBERS, waiting: 50 },
        byEndpoint: {
          'bakery-accounts': {
            deliveredPerSecond: 0.5,
            successRate: 0.25,
            latencyMs: 5_900,
            waiting: 40,
            dead: 12,
          },
          'clinic-calendar': { ...NO_NUMBERS, waiting: 10 },
        },
      }),
    );

    const shown = Object.fromEntries(
      inPanel()
        .getAllByRole('term')
        .map((term) => [
          term.textContent,
          term.nextElementSibling?.textContent,
        ]),
    );
    expect(shown).toEqual({
      Waiting: '40',
      'Dead letters': '12',
      'Delivered per second': '0.5',
      'Finished deliveries that got through': '25%',
      'Response time (p95)': '5.9 s',
    });
  });

  it('says how the endpoint behaves and what its circuit does', () => {
    const { dispatch } = setUp();
    dispatch(endpointSelected('bakery-accounts'));
    expect(inPanel().getByText('healthy, circuit closed')).toBeDefined();

    dispatch(
      behaviourChosen({ endpointId: 'bakery-accounts', behaviour: 'down' }),
    );
    dispatch(circuitShown({ endpointId: 'bakery-accounts', state: 'open' }));

    expect(inPanel().getByText('down, circuit open')).toBeDefined();
  });

  it('closes with its button, with Escape, and when the choice is cleared', () => {
    const { dispatch } = setUp();
    const open = () => {
      dispatch(endpointSelected('bakery-accounts'));
      expect(panel()).not.toBeNull();
    };

    open();
    fireEvent.click(inPanel().getByRole('button', { name: 'Close' }));
    expect(panel()).toBeNull();

    open();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(panel()).toBeNull();

    // As a click on empty space in the scene does.
    open();
    dispatch(selectionCleared());
    expect(panel()).toBeNull();
  });

  it('opens from a row without a mouse, and gives the focus back', () => {
    setUp();
    const name = screen.getByRole('button', { name: 'Bakery Accounts' });
    name.focus();

    fireEvent.click(name);
    expect(document.activeElement).toBe(panel());

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(document.activeElement).toBe(name);
  });

  it('does not take the focus when a click in the scene opened it', () => {
    const { dispatch } = setUp();

    dispatch(endpointSelected('bakery-accounts'));

    // Taking it would draw a ring around the panel, for someone with a mouse.
    expect(panel()).not.toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it('leaves the focus alone when it has moved on since', () => {
    setUp();
    const name = screen.getByRole('button', { name: 'Bakery Accounts' });
    name.focus();
    fireEvent.click(name);
    const elsewhere = screen.getByRole('button', { name: 'Break something' });
    elsewhere.focus();

    fireEvent.keyDown(document.body, { key: 'Escape' });

    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
  });
});
